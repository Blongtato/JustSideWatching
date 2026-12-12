import { prisma, type MediaType, type Prisma } from '@nexus/database';
import { normalizeTitle, type SyncRequest } from '@nexus/shared';
import { config } from '../../lib/config.js';
import { logger } from '../../lib/logger.js';
import { notify } from '../notifications.js';
import { anilistById, anilistConfigured, anilistSearch, anilistTrending } from './anilist.js';
import { purgeExpiredCache } from './cache.js';
import { tmdbConfigured, tmdbDetails, tmdbSearch, tmdbTrending } from './tmdb.js';
import type { NormalizedMedia } from './types.js';

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const buildSearchText = (titles: Array<string | null | undefined>) =>
  [...new Set(titles.filter(Boolean).map((t) => t!.toLowerCase()))].join(' | ');

function compatibleTypes(t: MediaType): MediaType[] {
  if (t === 'ANIME_SERIES' || t === 'TV') return ['ANIME_SERIES', 'TV'];
  return ['ANIME_FILM', 'MOVIE'];
}

/**
 * Finds an existing catalog entry for a normalized record:
 * 1) same provider id, 2) a shared cross-reference id (IMDB/MAL), 3) matching normalized title
 * (any title/alternative title) with release year within ±1 and a compatible type.
 */
function primaryAndOtherIds(n: NormalizedMedia) {
  return [...(n.provider && n.externalId ? [{ provider: n.provider, externalId: n.externalId }] : []), ...(n.otherIds ?? [])];
}

export async function findDuplicate(n: NormalizedMedia): Promise<string | null> {
  const ids = primaryAndOtherIds(n);
  const byId = ids.length ? await prisma.externalMediaId.findFirst({ where: { OR: ids.map((i) => ({ provider: i.provider, externalId: i.externalId })) } }) : null;
  if (byId) return byId.mediaId;
  const year = n.releaseDate?.getUTCFullYear();
  const names = new Set([n.title, n.originalTitle, ...n.alternativeTitles].filter(Boolean).map((t) => normalizeTitle(t!)).filter(Boolean));
  const candidates = await prisma.media.findMany({
    where: { type: { in: compatibleTypes(n.type) }, ...(year ? { releaseYear: { gte: year - 1, lte: year + 1 } } : {}) },
    select: { id: true, title: true, originalTitle: true, alternativeTitles: true },
    take: 2000,
  });
  for (const c of candidates) {
    const cn = [c.title, c.originalTitle, ...c.alternativeTitles].filter(Boolean).map((t) => normalizeTitle(t!));
    if (cn.some((t) => names.has(t))) return c.id;
  }
  return null;
}

export async function upsertNormalized(n: NormalizedMedia, opts: { existingId?: string | null } = {}): Promise<{ id: string; created: boolean; newEpisodes: number }> {
  const dupId = opts.existingId ?? (await findDuplicate(n));
  const genreIds: number[] = [];
  for (const name of n.genres) {
    const slug = slugify(name);
    if (!slug) continue;
    const g = await prisma.genre.upsert({ where: { slug }, create: { slug, name }, update: {} });
    genreIds.push(g.id);
  }
  const year = n.releaseDate?.getUTCFullYear() ?? null;
  let mediaId: string;
  let created = false;
  if (dupId) {
    const existing = await prisma.media.findUniqueOrThrow({ where: { id: dupId } });
    const sameProvider = n.provider ? await prisma.externalMediaId.findFirst({ where: { mediaId: dupId, provider: n.provider } }) : null;
    const alt = [...new Set([...existing.alternativeTitles, ...n.alternativeTitles, ...(n.title !== existing.title ? [n.title] : [])])].filter((t) => t !== existing.title).slice(0, 30);
    // Fill gaps from the new provider; refresh volatile fields only from the provider that owns the record.
    const data: Prisma.MediaUpdateInput = {
      alternativeTitles: alt,
      synopsis: existing.synopsis || n.synopsis,
      posterUrl: existing.posterUrl ?? n.posterUrl,
      backdropUrl: existing.backdropUrl ?? n.backdropUrl,
      trailerUrl: existing.trailerUrl ?? n.trailerUrl,
      runtimeMinutes: existing.runtimeMinutes ?? n.runtimeMinutes,
      contentRating: existing.contentRating ?? n.contentRating,
      originalTitle: existing.originalTitle ?? n.originalTitle,
      studios: existing.studios.length ? existing.studios : n.studios,
      cast: (existing.cast as unknown[]).length ? (existing.cast as Prisma.InputJsonValue) : (n.cast as Prisma.InputJsonValue),
      searchText: buildSearchText([existing.title, existing.originalTitle, n.originalTitle, ...alt]),
      metadataSyncedAt: new Date(),
      ...(sameProvider ? { communityRating: n.communityRating ?? existing.communityRating, ratingCount: n.ratingCount ?? existing.ratingCount, popularity: n.popularity ?? existing.popularity, status: n.status } : {}),
    };
    await prisma.media.update({ where: { id: dupId }, data });
    mediaId = dupId;
  } else {
    const m = await prisma.media.create({
      data: {
        type: n.type, title: n.title, originalTitle: n.originalTitle, alternativeTitles: n.alternativeTitles, synopsis: n.synopsis,
        posterUrl: n.posterUrl, backdropUrl: n.backdropUrl, trailerUrl: n.trailerUrl, releaseDate: n.releaseDate, releaseYear: year,
        runtimeMinutes: n.runtimeMinutes, contentRating: n.contentRating, communityRating: n.communityRating ?? 0, ratingCount: n.ratingCount ?? 0,
        popularity: n.popularity ?? 0, originalLanguage: n.originalLanguage, studios: n.studios, cast: n.cast as Prisma.InputJsonValue, status: n.status,
        searchText: buildSearchText([n.title, n.originalTitle, ...n.alternativeTitles]), metadataSyncedAt: new Date(),
      },
    });
    mediaId = m.id;
    created = true;
  }
  for (const ref of primaryAndOtherIds(n)) {
    await prisma.externalMediaId.upsert({ where: { provider_externalId: ref }, create: { ...ref, mediaId }, update: {} });
  }
  if (genreIds.length) await prisma.mediaGenre.createMany({ data: genreIds.map((genreId) => ({ mediaId, genreId })), skipDuplicates: true });

  let newEpisodes = 0;
  for (const s of n.seasons ?? []) {
    const season = await prisma.season.upsert({
      where: { mediaId_number: { mediaId, number: s.number } },
      create: { mediaId, number: s.number, title: s.title, synopsis: s.synopsis ?? '', posterUrl: s.posterUrl ?? null, airDate: s.airDate ?? null, episodeCount: s.episodes.length },
      update: { title: s.title, episodeCount: s.episodes.length, posterUrl: s.posterUrl ?? undefined, airDate: s.airDate ?? undefined },
    });
    for (const e of s.episodes) {
      const existing = await prisma.episode.findUnique({ where: { seasonId_number: { seasonId: season.id, number: e.number } } });
      if (existing) {
        await prisma.episode.update({ where: { id: existing.id }, data: { title: e.title, synopsis: e.synopsis ?? existing.synopsis, thumbnailUrl: e.thumbnailUrl ?? existing.thumbnailUrl, runtimeMinutes: e.runtimeMinutes ?? existing.runtimeMinutes, airDate: e.airDate ?? existing.airDate } });
      } else {
        const ep = await prisma.episode.create({ data: { mediaId, seasonId: season.id, number: e.number, title: e.title, synopsis: e.synopsis ?? '', thumbnailUrl: e.thumbnailUrl ?? null, runtimeMinutes: e.runtimeMinutes ?? null, airDate: e.airDate ?? null, isSpecial: s.number === 0 } });
        if (!created) {
          newEpisodes++;
          await notifyNewEpisode(mediaId, ep.id, s.number, e.number, e.title);
        }
      }
    }
  }
  return { id: mediaId, created, newEpisodes };
}

/** Notifies users who are watching or have watch-listed a series when a new episode appears. */
export async function notifyNewEpisode(mediaId: string, episodeId: string, season: number, episode: number, episodeTitle: string) {
  const media = await prisma.media.findUnique({ where: { id: mediaId }, select: { title: true } });
  const watchers = await prisma.libraryEntry.findMany({ where: { mediaId, OR: [{ status: 'WATCHING' }, { onWatchlist: true }] }, select: { userId: true } });
  for (const w of watchers) {
    await notify({ userId: w.userId, type: 'NEW_EPISODE', mediaId, data: { mediaTitle: media?.title ?? '', season, episode, episodeTitle, episodeId } });
  }
}

async function execute(req: SyncRequest): Promise<{ processed: number; created: number; updated: number; newEpisodes: number }> {
  const stats = { processed: 0, created: 0, updated: 0, newEpisodes: 0 };
  const apply = async (n: NormalizedMedia) => {
    const r = await upsertNormalized(n);
    stats.processed++;
    if (r.created) stats.created++; else stats.updated++;
    stats.newEpisodes += r.newEpisodes;
  };
  if (req.provider === 'TMDB') {
    let refs: Array<{ kind: 'movie' | 'tv'; id: number | string }> = [];
    if (req.kind === 'trending') refs = [...(await tmdbTrending('movie')), ...(await tmdbTrending('tv'))];
    else if (req.kind === 'search') refs = (await tmdbSearch(req.query ?? '')).slice(0, 10);
    else refs = [{ kind: req.mediaType ?? 'movie', id: req.externalId ?? '' }];
    for (const ref of refs) await apply(await tmdbDetails(ref.kind, ref.id, req.kind !== 'trending' || ref.kind === 'tv'));
  } else {
    const list = req.kind === 'trending' ? await anilistTrending() : req.kind === 'search' ? await anilistSearch(req.query ?? '') : [await anilistById(Number(req.externalId))];
    for (const n of list) await apply(n);
  }
  return stats;
}

// A tiny in-process queue with concurrency 1 keeps external API usage polite and predictable.
let running = false;
const queue: string[] = [];

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      const job = await prisma.syncJob.update({ where: { id }, data: { status: 'RUNNING', startedAt: new Date() } });
      try {
        const result = await execute(job.params as unknown as SyncRequest);
        await prisma.syncJob.update({ where: { id }, data: { status: 'SUCCEEDED', result, finishedAt: new Date() } });
        logger.info({ jobId: id, ...result }, 'Metadata sync finished');
      } catch (err) {
        await prisma.syncJob.update({ where: { id }, data: { status: 'FAILED', error: (err as Error).message.slice(0, 500), finishedAt: new Date() } });
        logger.warn({ jobId: id, err: (err as Error).message }, 'Metadata sync failed');
      }
    }
  } finally {
    running = false;
  }
}

export function providerStatus() {
  return { TMDB: tmdbConfigured(), ANILIST: anilistConfigured() };
}

export async function enqueueSync(req: SyncRequest) {
  const job = await prisma.syncJob.create({ data: { kind: `${req.provider}:${req.kind}`, params: req as unknown as Prisma.InputJsonValue } });
  queue.push(job.id);
  void drain();
  return job;
}

/** Periodic background sync of trending titles only — never the whole external catalog. */
export function startMetadataScheduler(): () => void {
  const minutes = config.METADATA_SYNC_INTERVAL_MINUTES;
  if (!minutes || (!tmdbConfigured() && !anilistConfigured())) {
    logger.info('Metadata scheduler idle (no provider credentials configured)');
    return () => {};
  }
  const tick = async () => {
    await purgeExpiredCache().catch(() => {});
    if (tmdbConfigured()) await enqueueSync({ provider: 'TMDB', kind: 'trending' });
    if (anilistConfigured()) await enqueueSync({ provider: 'ANILIST', kind: 'trending' });
  };
  const first = setTimeout(() => void tick(), 30_000);
  const timer = setInterval(() => void tick(), minutes * 60 * 1000);
  timer.unref();
  first.unref();
  return () => { clearInterval(timer); clearTimeout(first); };
}
