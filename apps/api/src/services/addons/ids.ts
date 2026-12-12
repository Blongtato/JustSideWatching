/**
 * Cross-provider ID mapping between the local catalog and add-on IDs.
 *
 * Supported add-on ID schemes:
 *   tt1234567            IMDb (series episodes: tt1234567:<season>:<episode>)
 *   tmdb:123             TMDB (episodes: tmdb:123:<season>:<episode>)
 *   kitsu:123            Kitsu (episodes: kitsu:123:<episode>, absolute numbering)
 *   anilist:123, mal:123 AniList / MyAnimeList (episodes: <id>:<episode>)
 *   jsw:<uuid>           Just Side Watching internal IDs (episodes: jsw:<uuid>:<season>:<episode>)
 *   anything else        Add-on specific IDs, mapped through AddonMediaLink rows created on import.
 */
import { prisma, type ExternalProvider, type MediaType } from '@nexus/database';

export interface ParsedId {
  scheme: 'imdb' | 'tmdb' | 'kitsu' | 'anilist' | 'mal' | 'jsw' | 'other';
  base: string;
  season?: number;
  episode?: number;
}

const SCHEME_PROVIDER: Partial<Record<ParsedId['scheme'], ExternalProvider>> = { imdb: 'IMDB', tmdb: 'TMDB', kitsu: 'KITSU', anilist: 'ANILIST', mal: 'MAL' };

export function parseStremioId(id: string): ParsedId {
  const parts = id.split(':');
  const num = (s?: string) => (s !== undefined && /^\d+$/.test(s) ? Number(s) : undefined);
  if (/^tt\d+$/.test(parts[0])) return { scheme: 'imdb', base: parts[0], season: num(parts[1]), episode: num(parts[2]) };
  if (parts[0] === 'tmdb' && parts[1]) return { scheme: 'tmdb', base: parts[1], season: num(parts[2]), episode: num(parts[3]) };
  if ((parts[0] === 'kitsu' || parts[0] === 'anilist' || parts[0] === 'mal') && parts[1]) {
    return { scheme: parts[0] as 'kitsu', base: parts[1], episode: num(parts[2]) };
  }
  if (parts[0] === 'jsw' && parts[1]) return { scheme: 'jsw', base: parts[1], season: num(parts[2]), episode: num(parts[3]) };
  return { scheme: 'other', base: id };
}

/** External-ID rows implied by an add-on meta ID plus any cross references it carried. */
export function externalRefsFor(id: string, isMovie: boolean, refs: { imdb?: string; tmdb?: string; kitsu?: string }) {
  const out: Array<{ provider: ExternalProvider; externalId: string }> = [];
  // TMDB IDs are stored as "movie:<id>" / "tv:<id>", matching the TMDB metadata adapter.
  const tmdbKey = (n: string) => `${isMovie ? 'movie' : 'tv'}:${n}`;
  const p = parseStremioId(id);
  const prov = SCHEME_PROVIDER[p.scheme];
  if (prov && p.season === undefined && p.episode === undefined) out.push({ provider: prov, externalId: prov === 'TMDB' ? tmdbKey(p.base) : p.base });
  if (refs.imdb && /^tt\d+$/.test(refs.imdb)) out.push({ provider: 'IMDB', externalId: refs.imdb });
  if (refs.tmdb && /^\d+$/.test(refs.tmdb)) out.push({ provider: 'TMDB', externalId: tmdbKey(refs.tmdb) });
  if (refs.kitsu && /^\d+$/.test(refs.kitsu)) out.push({ provider: 'KITSU', externalId: refs.kitsu });
  const seen = new Set<string>();
  return out.filter((r) => !seen.has(`${r.provider}:${r.externalId}`) && seen.add(`${r.provider}:${r.externalId}`));
}

/** Finds the local media for an add-on ID (title-level). */
export async function findLocalMedia(providerId: string, stremioId: string): Promise<string | null> {
  const link = await prisma.addonMediaLink.findUnique({ where: { addonProviderId_stremioId: { addonProviderId: providerId, stremioId } } });
  if (link) return link.mediaId;
  const p = parseStremioId(stremioId);
  if (p.scheme === 'jsw') return (await prisma.media.findUnique({ where: { id: p.base }, select: { id: true } }))?.id ?? null;
  const prov = SCHEME_PROVIDER[p.scheme];
  if (prov) {
    const keys = prov === 'TMDB' ? [`movie:${p.base}`, `tv:${p.base}`] : [p.base];
    const hit = await prisma.externalMediaId.findFirst({ where: { provider: prov, externalId: { in: keys } } });
    if (hit) return hit.mediaId;
  }
  // Any provider's link for the same ID counts too (IDs such as "kitsu:1" are shared across add-ons).
  return (await prisma.addonMediaLink.findFirst({ where: { stremioId, episodeId: null } }))?.mediaId ?? null;
}

export const stremioTypeFor = (t: MediaType): string[] =>
  t === 'MOVIE' ? ['movie'] : t === 'TV' ? ['series'] : t === 'ANIME_FILM' ? ['movie', 'anime'] : ['series', 'anime'];

export interface VideoTarget {
  mediaType: MediaType;
  /** Candidate (type, id) pairs, best first. */
  candidates: Array<{ type: string; id: string; providerId?: string }>;
}

/**
 * Builds the add-on IDs under which a title (or one episode of it) can be requested,
 * from every external ID and add-on link known for it.
 */
export async function candidateIds(mediaId: string, episodeId?: string | null): Promise<VideoTarget> {
  const media = await prisma.media.findUniqueOrThrow({
    where: { id: mediaId },
    select: { type: true, externalIds: true, addonLinks: { where: { episodeId: episodeId ?? null } } },
  });
  const ep = episodeId
    ? await prisma.episode.findUniqueOrThrow({ where: { id: episodeId }, select: { number: true, absoluteNumber: true, season: { select: { number: true } } } })
    : null;
  const types = stremioTypeFor(media.type);
  const out: VideoTarget['candidates'] = [];
  const add = (id: string, providerId?: string) => { for (const type of types) out.push({ type, id, providerId }); };

  for (const link of media.addonLinks) out.push({ type: link.stremioType, id: link.stremioId, providerId: link.addonProviderId });
  for (const ext of media.externalIds) {
    if (ext.provider === 'IMDB') add(ep ? `${ext.externalId}:${ep.season.number}:${ep.number}` : ext.externalId);
    if (ext.provider === 'TMDB') {
      const n = ext.externalId.replace(/^(movie|tv):/, '');
      add(ep ? `tmdb:${n}:${ep.season.number}:${ep.number}` : `tmdb:${n}`);
    }
    if (ext.provider === 'KITSU') add(ep ? `kitsu:${ext.externalId}:${ep.absoluteNumber ?? ep.number}` : `kitsu:${ext.externalId}`);
    if (ext.provider === 'ANILIST') add(ep ? `anilist:${ext.externalId}:${ep.absoluteNumber ?? ep.number}` : `anilist:${ext.externalId}`);
    if (ext.provider === 'MAL') add(ep ? `mal:${ext.externalId}:${ep.absoluteNumber ?? ep.number}` : `mal:${ext.externalId}`);
  }
  add(ep ? `jsw:${mediaId}:${ep.season.number}:${ep.number}` : `jsw:${mediaId}`);
  const seen = new Set<string>();
  return { mediaType: media.type, candidates: out.filter((c) => !seen.has(`${c.providerId ?? ''}|${c.type}|${c.id}`) && seen.add(`${c.providerId ?? ''}|${c.type}|${c.id}`)) };
}
