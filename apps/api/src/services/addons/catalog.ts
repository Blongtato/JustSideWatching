/**
 * Catalog discovery through add-on providers. Metadata is fetched on demand and cached; a title
 * is only written to the local catalog when someone opens it (import), so the catalog can be as
 * large as the providers' catalogs without importing everything up front.
 */
import { prisma, type AddonProvider, type MediaType, type ReleaseStatus } from '@nexus/database';
import type { AddonCatalogDTO, AddonMetaPreviewDTO } from '@nexus/shared';
import { AppError, badRequest, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { upsertNormalized } from '../metadata/sync.js';
import type { NormalizedMedia } from '../metadata/types.js';
import { AddonRequestError } from './client.js';
import { externalRefsFor, findLocalMedia, parseStremioId } from './ids.js';
import { catalogExtras, manifestCatalogSchema, metaPreviewSchema, metaSchema, parseItems, supportsResource, videoSchema, type AddonMeta } from './protocol.js';
import { enabledProviders, getProvider, manifestOf, permissionsOf, safeImageUrl, settingsOf } from './registry.js';
import { getResource } from './resources.js';
import type { z } from 'zod';

type ManifestCatalog = z.infer<typeof manifestCatalogSchema>;

const SUPPORTED_TYPES = new Set(['movie', 'series', 'anime']);

function enabledCatalogs(p: AddonProvider): ManifestCatalog[] {
  const disabled = new Set(settingsOf(p).disabledCatalogs);
  try {
    return manifestOf(p).catalogs.filter((c) => SUPPORTED_TYPES.has(c.type) && !disabled.has(`${c.type}/${c.id}`));
  } catch {
    return [];
  }
}

export async function listCatalogs(): Promise<AddonCatalogDTO[]> {
  const providers = await enabledProviders('catalog');
  return providers.flatMap((p) =>
    enabledCatalogs(p).map((c) => {
      const ex = catalogExtras(c);
      // Search-only catalogs are listed so search can use them, but can't be browsed directly.
      return { providerId: p.id, providerName: p.name, type: c.type, id: c.id, name: c.name || c.id, searchable: ex.searchable, requiresExtra: ex.requiredNames.some((n) => n !== 'genre') || (ex.requiredNames.includes('genre') && !ex.genres.length), genreRequired: ex.requiredNames.includes('genre'), genres: ex.genres.slice(0, 200) };
    }),
  );
}

async function localIds(providerId: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const id of ids) {
    const local = await findLocalMedia(providerId, id);
    if (local) out.set(id, local);
  }
  return out;
}

function toPreview(p: AddonProvider, m: z.infer<typeof metaPreviewSchema>, localId: string | null): AddonMetaPreviewDTO {
  return {
    providerId: p.id, providerName: p.name, stremioId: m.id, type: m.type, name: m.name, poster: safeImageUrl(m.poster), releaseInfo: m.releaseInfo ?? null,
    description: m.description ? m.description.slice(0, 400) : null, genres: m.genres ?? [], localId,
  };
}

export async function browseCatalog(providerId: string, q: { type: string; catalogId: string; search?: string; genre?: string; skip: number }): Promise<{ items: AddonMetaPreviewDTO[]; hasMore: boolean }> {
  const p = await getProvider(providerId);
  if (!p.enabled || !permissionsOf(p).catalog) throw notFound('Catalog');
  const catalog = enabledCatalogs(p).find((c) => c.type === q.type && c.id === q.catalogId);
  if (!catalog) throw notFound('Catalog');
  const ex = catalogExtras(catalog);
  if (q.search && !ex.searchable) throw badRequest('This catalog does not support search');
  if (q.genre && !ex.supports('genre')) throw badRequest('This catalog does not support genre filtering');
  if (q.skip && !ex.supports('skip')) return { items: [], hasMore: false };
  for (const name of ex.requiredNames) {
    if ((name === 'search' && !q.search) || (name === 'genre' && !q.genre) || (name !== 'search' && name !== 'genre')) {
      throw badRequest(`This catalog requires the “${name}” option`);
    }
  }
  const extra = { ...(q.search ? { search: q.search } : {}), ...(q.genre ? { genre: q.genre } : {}), ...(q.skip ? { skip: q.skip } : {}) };
  let data: Record<string, unknown>;
  try {
    data = await getResource(p, { resource: 'catalog', type: q.type, id: q.catalogId, extra });
  } catch (err) {
    throw new AppError(502, 'PROVIDER_ERROR', `${p.name}: ${err instanceof AddonRequestError ? err.message : 'request failed'}`);
  }
  const { items } = parseItems(metaPreviewSchema, data.metas, 500);
  const local = await localIds(p.id, items.map((i) => i.id));
  return { items: items.map((m) => toPreview(p, m, local.get(m.id) ?? null)), hasMore: ex.supports('skip') && items.length > 0 };
}

/** Searches every enabled, searchable catalog in parallel (each bounded by its provider timeout). */
export async function searchProviders(query: string, limit = 40): Promise<AddonMetaPreviewDTO[]> {
  const q = query.trim();
  // One character is enough for CJK and other non-Latin scripts.
  if (!q || (q.length < 2 && /^[ -~]+$/.test(q))) return [];
  const providers = await enabledProviders('catalog');
  const tasks = providers.flatMap((p) =>
    enabledCatalogs(p)
      .filter((c) => catalogExtras(c).searchable && catalogExtras(c).requiredNames.every((n) => n === 'search'))
      .slice(0, 6)
      .map(async (c) => {
        try {
          const data = await getResource(p, { resource: 'catalog', type: c.type, id: c.id, extra: { search: q } });
          return parseItems(metaPreviewSchema, data.metas, 100).items.map((m) => ({ p, m }));
        } catch (err) {
          logger.debug({ providerId: p.id, err: (err as Error).message }, 'Provider search failed');
          return [];
        }
      }),
  );
  const results = (await Promise.all(tasks)).flat();
  const seen = new Set<string>();
  const unique = results.filter(({ m }) => !seen.has(`${m.type}:${m.id}`) && seen.add(`${m.type}:${m.id}`)).slice(0, limit);
  const out: AddonMetaPreviewDTO[] = [];
  for (const { p, m } of unique) out.push(toPreview(p, m, await findLocalMedia(p.id, m.id)));
  return out;
}

// ─────────────── Import (meta → local catalog) ───────────────

const LANG_NAMES: Record<string, string> = {
  english: 'en', japanese: 'ja', spanish: 'es', korean: 'ko', french: 'fr', german: 'de', italian: 'it', chinese: 'zh', mandarin: 'zh', cantonese: 'zh',
  portuguese: 'pt', hindi: 'hi', russian: 'ru', swedish: 'sv', danish: 'da', norwegian: 'no', finnish: 'fi', dutch: 'nl', polish: 'pl', turkish: 'tr', thai: 'th', arabic: 'ar',
};
function languageCode(lang?: string): string | null {
  if (!lang) return null;
  const first = lang.split(/[,/]/)[0].trim().toLowerCase();
  if (/^[a-z]{2}$/.test(first)) return first;
  return LANG_NAMES[first] ?? null;
}

function parseDate(s?: string): Date | null {
  if (!s) return null;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d;
  const y = /^(\d{4})/.exec(s);
  return y ? new Date(Date.UTC(Number(y[1]), 0, 1)) : null;
}

function mediaTypeFor(type: string, meta: AddonMeta, videos: unknown[]): MediaType {
  const anime = type === 'anime' || (meta.genres ?? []).some((g) => g.toLowerCase() === 'anime') || meta.id.startsWith('kitsu:') || meta.id.startsWith('anilist:') || meta.id.startsWith('mal:');
  if (type === 'movie') return anime ? 'ANIME_FILM' : 'MOVIE';
  if (type === 'anime' && videos.length === 0) return 'ANIME_FILM';
  return anime ? 'ANIME_SERIES' : 'TV';
}

function statusFor(meta: AddonMeta, release: Date | null, isSeries: boolean): ReleaseStatus {
  const s = meta.status?.toLowerCase() ?? '';
  if (release && release.getTime() > Date.now()) return 'UPCOMING';
  if (/cancel/.test(s)) return 'CANCELED';
  if (/ended|finished|complete/.test(s)) return 'ENDED';
  if (/continuing|airing|returning|current/.test(s)) return 'AIRING';
  if (isSeries && meta.releaseInfo && /\d{4}[–-]\s*$/.test(meta.releaseInfo)) return 'AIRING';
  return isSeries && meta.releaseInfo && /\d{4}[–-]\d{4}/.test(meta.releaseInfo) ? 'ENDED' : 'RELEASED';
}

/** Converts a validated meta object into the provider-agnostic shape used by the metadata pipeline. */
export function normalizeMeta(type: string, meta: AddonMeta): { normalized: NormalizedMedia; videos: Array<{ id: string; season: number; episode: number }> } {
  const { items: videos } = parseItems(videoSchema, meta.videos, 5000);
  const mediaType = mediaTypeFor(type, meta, videos);
  const isSeries = mediaType === 'TV' || mediaType === 'ANIME_SERIES';
  const release = parseDate(meta.released) ?? parseDate(meta.releaseInfo);
  const refs = externalRefsFor(meta.id, !isSeries, { imdb: meta.imdb_id, tmdb: meta.moviedb_id, kitsu: meta.kitsu_id });
  const runtime = meta.runtime ? Number(/(\d+)/.exec(meta.runtime)?.[1] ?? NaN) : NaN;
  const trailer = meta.trailers?.find((t) => /^[\w-]{6,20}$/.test(t.source));

  const seasons = new Map<number, NonNullable<NormalizedMedia['seasons']>[number]>();
  const videoRefs: Array<{ id: string; season: number; episode: number }> = [];
  if (isSeries) {
    const counters = new Map<number, number>();
    for (const v of videos) {
      const season = v.season ?? 1;
      const episode = v.episode ?? (counters.get(season) ?? 0) + 1;
      counters.set(season, Math.max(counters.get(season) ?? 0, episode));
      if (!seasons.has(season)) seasons.set(season, { number: season, title: season === 0 ? 'Specials' : `Season ${season}`, episodes: [] });
      const s = seasons.get(season)!;
      if (s.episodes.some((e) => e.number === episode)) continue;
      s.episodes.push({
        number: episode, title: (v.title ?? v.name ?? `Episode ${episode}`).slice(0, 300), synopsis: v.overview ?? v.description ?? '',
        thumbnailUrl: safeImageUrl(v.thumbnail), airDate: parseDate(v.released),
      });
      videoRefs.push({ id: v.id, season, episode });
    }
  }
  const aliases = [...new Set((meta.aliases ?? []).filter((a) => a && a !== meta.name))].slice(0, 20);
  return {
    normalized: {
      provider: refs[0]?.provider ?? null, externalId: refs[0]?.externalId ?? null, otherIds: refs.slice(1), type: mediaType,
      title: meta.name, originalTitle: meta.originalName && meta.originalName !== meta.name ? meta.originalName : null, alternativeTitles: aliases,
      synopsis: meta.description ?? '', posterUrl: safeImageUrl(meta.poster), backdropUrl: safeImageUrl(meta.background),
      trailerUrl: trailer ? `https://www.youtube.com/watch?v=${trailer.source}` : null, releaseDate: release,
      runtimeMinutes: Number.isFinite(runtime) && runtime > 0 && runtime < 1000 ? runtime : null, contentRating: null,
      communityRating: meta.imdbRating && Number.isFinite(Number(meta.imdbRating)) ? Number(meta.imdbRating) : null, ratingCount: null, popularity: null,
      originalLanguage: languageCode(meta.language), studios: [], cast: (meta.cast ?? []).slice(0, 20).map((name) => ({ name })),
      genres: (meta.genres ?? []).filter((g) => g.toLowerCase() !== 'anime' || mediaType.startsWith('ANIME')).slice(0, 10),
      status: statusFor(meta, release, isSeries),
      seasons: [...seasons.values()].sort((a, b) => a.number - b.number),
    },
    videos: videoRefs,
  };
}

async function fetchMeta(p: AddonProvider, type: string, id: string): Promise<AddonMeta | null> {
  const data = await getResource(p, { resource: 'meta', type, id });
  const parsed = metaSchema.safeParse(data.meta);
  return parsed.success ? parsed.data : null;
}

/**
 * Imports one title from a provider into the local catalog (or links it to an existing entry)
 * and records the provider's IDs for the title and its episodes. Idempotent.
 */
export async function importMeta(providerId: string, type: string, stremioId: string): Promise<{ mediaId: string; created: boolean }> {
  if (!SUPPORTED_TYPES.has(type)) throw badRequest(`Content type “${type}” is not supported`);
  const p = await getProvider(providerId);
  if (!p.enabled || !permissionsOf(p).catalog) throw notFound('Provider');
  // Prefer the provider itself for metadata; fall back to any other enabled meta provider that supports the ID.
  const metaProviders = [p, ...(await enabledProviders('meta')).filter((x) => x.id !== p.id)]
    .filter((x) => permissionsOf(x).meta && supportsResource(manifestOf(x), 'meta', type, stremioId));
  let meta: AddonMeta | null = null;
  let lastError = 'No enabled provider offers metadata for this title';
  for (const mp of metaProviders) {
    try {
      meta = await fetchMeta(mp, type, stremioId);
      if (meta) break;
      lastError = `${mp.name} returned invalid metadata`;
    } catch (err) {
      lastError = `${mp.name}: ${err instanceof AddonRequestError ? err.message : 'request failed'}`;
    }
  }
  if (!meta) {
    const existing = await findLocalMedia(p.id, stremioId);
    if (existing) return { mediaId: existing, created: false };
    throw new AppError(502, 'PROVIDER_ERROR', lastError);
  }
  const { normalized, videos } = normalizeMeta(type, { ...meta, id: meta.id || stremioId });
  // A title already linked (by ID) is updated in place; otherwise cross-provider de-duplication applies.
  const known = await findLocalMedia(p.id, stremioId);
  const { id: mediaId, created } = await upsertNormalized(normalized, { existingId: known });
  await linkIds(p.id, type, stremioId, meta.id, mediaId, videos);
  logger.info({ providerId: p.id, stremioId, mediaId, created }, 'Imported title from provider');
  return { mediaId, created };
}

async function linkIds(providerId: string, type: string, requestedId: string, metaId: string, mediaId: string, videos: Array<{ id: string; season: number; episode: number }>) {
  for (const id of new Set([requestedId, metaId])) {
    // Only add-on specific IDs need a link; well-known schemes are resolved through ExternalMediaId.
    await prisma.addonMediaLink.upsert({
      where: { addonProviderId_stremioId: { addonProviderId: providerId, stremioId: id } },
      create: { addonProviderId: providerId, stremioId: id, stremioType: type, mediaId },
      update: { mediaId, stremioType: type, episodeId: null },
    });
  }
  if (!videos.length) return;
  const episodes = await prisma.episode.findMany({ where: { mediaId }, select: { id: true, number: true, season: { select: { number: true } } } });
  const byKey = new Map(episodes.map((e) => [`${e.season.number}:${e.number}`, e.id]));
  for (const v of videos) {
    const episodeId = byKey.get(`${v.season}:${v.episode}`);
    if (!episodeId) continue;
    await prisma.addonMediaLink.upsert({
      where: { addonProviderId_stremioId: { addonProviderId: providerId, stremioId: v.id } },
      create: { addonProviderId: providerId, stremioId: v.id, stremioType: type, mediaId, episodeId },
      update: { mediaId, episodeId, stremioType: type },
    });
  }
}

export const isWellKnownId = (id: string) => parseStremioId(id).scheme !== 'other';
