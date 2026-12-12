import { toSourceDTO } from './addons/streams.js';
import { prisma, Prisma } from '@nexus/database';
import type { CatalogQuery, EpisodeDTO, MediaDetail, MediaSummary, PlaybackSourceDTO, SeasonDTO, UserMediaState } from '@nexus/shared';
import { notFound } from '../lib/errors.js';
import { iso, mediaSummaryInclude, toMediaSummary, toUserSummary, userSummarySelect } from '../lib/mappers.js';
import { hiddenUserIds, visibleToViewerWhere } from './privacy.js';

const SEARCH_CANDIDATE_LIMIT = 500;

export function buildCatalogWhere(q: CatalogQuery): Prisma.MediaWhereInput {
  const where: Prisma.MediaWhereInput = {};
  if (q.type?.length) where.type = { in: q.type };
  if (q.genre?.length) where.genres = { some: { genre: { slug: { in: q.genre } } } };
  if (q.yearFrom || q.yearTo) where.releaseYear = { ...(q.yearFrom ? { gte: q.yearFrom } : {}), ...(q.yearTo ? { lte: q.yearTo } : {}) };
  if (q.minRating !== undefined) where.communityRating = { gte: q.minRating };
  if (q.language) where.originalLanguage = q.language;
  if (q.status) where.status = q.status;
  if (q.playable) where.sources = { some: { isEnabled: true } };
  return where;
}

function orderFor(sort: CatalogQuery['sort']): Prisma.MediaOrderByWithRelationInput[] {
  switch (sort) {
    case 'recent':
      return [{ releaseDate: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }];
    case 'rating':
      return [{ communityRating: 'desc' }, { ratingCount: 'desc' }, { id: 'asc' }];
    case 'title':
      return [{ title: 'asc' }, { id: 'asc' }];
    default:
      return [{ popularity: 'desc' }, { id: 'asc' }];
  }
}

/** Fuzzy title search via pg_trgm across title, original and alternative titles. Returns ids by relevance. */
export async function fuzzyCandidates(text: string): Promise<Map<string, number>> {
  const q = text.trim().toLowerCase();
  if (!q) return new Map();
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await prisma.$queryRaw<Array<{ id: string; score: number }>>`
    SELECT id,
      GREATEST(similarity("searchText", ${q}), word_similarity(${q}, "searchText"),
               CASE WHEN "searchText" ILIKE ${like} THEN 0.9 ELSE 0 END,
               CASE WHEN lower(title) = ${q} THEN 2 WHEN lower(title) LIKE ${q.replace(/[\\%_]/g, (c) => `\\${c}`) + '%'} THEN 1.2 ELSE 0 END
      )::float AS score
    FROM "Media"
    WHERE "searchText" ILIKE ${like} OR "searchText" % ${q} OR ${q} <% "searchText"
    ORDER BY score DESC, popularity DESC
    LIMIT ${SEARCH_CANDIDATE_LIMIT}`;
  return new Map(rows.map((r) => [r.id, Number(r.score)]));
}

export async function queryCatalog(q: CatalogQuery): Promise<{ items: MediaSummary[]; total: number }> {
  const where = buildCatalogWhere(q);
  const skip = (q.page - 1) * q.pageSize;
  if (q.q && q.q.trim()) {
    const scores = await fuzzyCandidates(q.q);
    if (!scores.size) return { items: [], total: 0 };
    const matching = await prisma.media.findMany({ where: { ...where, id: { in: [...scores.keys()] } }, select: { id: true, popularity: true, releaseDate: true, communityRating: true, title: true } });
    const sort = q.sort ?? 'relevance';
    matching.sort((a, b) => {
      if (sort === 'popularity') return b.popularity - a.popularity;
      if (sort === 'recent') return (b.releaseDate?.getTime() ?? 0) - (a.releaseDate?.getTime() ?? 0);
      if (sort === 'rating') return b.communityRating - a.communityRating;
      if (sort === 'title') return a.title.localeCompare(b.title);
      return (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) || b.popularity - a.popularity;
    });
    const pageIds = matching.slice(skip, skip + q.pageSize).map((m) => m.id);
    const rows = await prisma.media.findMany({ where: { id: { in: pageIds } }, include: mediaSummaryInclude });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return { items: pageIds.map((id) => byId.get(id)!).filter(Boolean).map(toMediaSummary), total: matching.length };
  }
  const [rows, total] = await Promise.all([
    prisma.media.findMany({ where, include: mediaSummaryInclude, orderBy: orderFor(q.sort), skip, take: q.pageSize }),
    prisma.media.count({ where }),
  ]);
  return { items: rows.map(toMediaSummary), total };
}

/** Sanitized view of a server-configured source (add-on sources are listed through /media/:id/sources). */
export function toPlaybackSource(s: Prisma.MediaSourceGetPayload<{ select: typeof sourcePublicSelect }>): PlaybackSourceDTO {
  return toSourceDTO(s, null);
}

export const sourcePublicSelect = {
  id: true, provider: true, label: true, quality: true, license: true, episodeId: true, subtitles: true,
  resolution: true, audioLanguages: true, subtitleLanguages: true, sizeBytes: true, characteristics: true, addonProviderId: true,
} satisfies Prisma.MediaSourceSelect;

export async function getUserMediaState(userId: string, mediaId: string): Promise<UserMediaState> {
  const [entry, fav, rating, progress, review] = await Promise.all([
    prisma.libraryEntry.findUnique({ where: { userId_mediaId: { userId, mediaId } } }),
    prisma.favorite.findUnique({ where: { userId_mediaId: { userId, mediaId } } }),
    prisma.rating.findUnique({ where: { userId_mediaId: { userId, mediaId } } }),
    prisma.watchProgress.findFirst({ where: { userId, mediaId }, orderBy: { updatedAt: 'desc' } }),
    prisma.review.findUnique({ where: { userId_mediaId: { userId, mediaId } }, select: { id: true } }),
  ]);
  return {
    libraryStatus: entry?.status ?? null,
    onWatchlist: entry?.onWatchlist ?? false,
    isFavorite: !!fav,
    rating: rating?.score ?? null,
    rewatchCount: entry?.rewatchCount ?? 0,
    progress: progress ? { episodeId: progress.episodeId, positionSeconds: progress.positionSeconds, durationSeconds: progress.durationSeconds, completed: progress.completed } : null,
    hasReviewed: !!review,
  };
}

export async function getMediaDetail(id: string, viewerId?: string): Promise<MediaDetail> {
  const m = await prisma.media.findUnique({
    where: { id },
    include: {
      ...mediaSummaryInclude,
      externalIds: { select: { provider: true, externalId: true } },
      seasons: { orderBy: { number: 'asc' } },
      sources: { where: { isEnabled: true, episodeId: null, addonProviderId: null }, select: sourcePublicSelect, orderBy: { createdAt: 'asc' } },
    },
  });
  if (!m) throw notFound('Title');
  const agg = await prisma.rating.aggregate({ where: { mediaId: id }, _avg: { score: true }, _count: true });
  const streamProviders = await prisma.addonProvider.count({ where: { enabled: true, resources: { has: 'stream' } } });
  return {
    ...toMediaSummary(m),
    originalTitle: m.originalTitle,
    alternativeTitles: m.alternativeTitles,
    trailerUrl: m.trailerUrl,
    releaseDate: iso(m.releaseDate),
    contentRating: m.contentRating,
    originalLanguage: m.originalLanguage,
    studios: m.studios,
    cast: Array.isArray(m.cast) ? (m.cast as unknown as MediaDetail['cast']) : [],
    genreList: m.genres.map((g) => g.genre),
    externalIds: m.externalIds,
    seasons: m.seasons.map(toSeasonDTO),
    sources: m.sources.map(toPlaybackSource),
    canCheckProviders: streamProviders > 0 && m.status !== 'UPCOMING',
    memberRating: { average: agg._avg.score ? Math.round(agg._avg.score * 10) / 10 : null, count: agg._count },
    userState: viewerId ? await getUserMediaState(viewerId, id) : null,
  };
}

export function toSeasonDTO(s: { id: string; number: number; title: string; synopsis: string; posterUrl: string | null; airDate: Date | null; episodeCount: number }): SeasonDTO {
  return { id: s.id, number: s.number, title: s.title, synopsis: s.synopsis, posterUrl: s.posterUrl, airDate: iso(s.airDate), episodeCount: s.episodeCount };
}

export async function getSeasonEpisodes(seasonId: string, viewerId?: string): Promise<{ season: SeasonDTO; episodes: EpisodeDTO[] }> {
  const season = await prisma.season.findUnique({
    where: { id: seasonId },
    include: { episodes: { orderBy: { number: 'asc' }, include: { _count: { select: { sources: { where: { isEnabled: true } } } } } } },
  });
  if (!season) throw notFound('Season');
  const progress = viewerId
    ? await prisma.watchProgress.findMany({ where: { userId: viewerId, episodeId: { in: season.episodes.map((e) => e.id) } } })
    : [];
  const byEp = new Map(progress.map((p) => [p.episodeId, p]));
  const streamProviders = await prisma.addonProvider.count({ where: { enabled: true, resources: { has: 'stream' } } });
  const now = Date.now();
  return {
    season: toSeasonDTO(season),
    episodes: season.episodes.map((e) => {
      const p = byEp.get(e.id);
      return {
        id: e.id, seasonNumber: season.number, number: e.number, title: e.title, synopsis: e.synopsis, thumbnailUrl: e.thumbnailUrl,
        runtimeMinutes: e.runtimeMinutes, airDate: iso(e.airDate), isSpecial: e.isSpecial, isPlayable: e._count.sources > 0,
        canCheckProviders: e._count.sources === 0 && streamProviders > 0 && (!e.airDate || e.airDate.getTime() <= now),
        progress: p ? { positionSeconds: p.positionSeconds, durationSeconds: p.durationSeconds, completed: p.completed } : null,
      };
    }),
  };
}

/** Ordered list of all episodes in a series: regular seasons first, specials (season 0) last. */
export async function orderedEpisodes(mediaId: string) {
  const eps = await prisma.episode.findMany({ where: { mediaId }, include: { season: { select: { number: true } } } });
  return eps.sort((a, b) => {
    const sa = a.season.number === 0 ? 9999 : a.season.number;
    const sb = b.season.number === 0 ? 9999 : b.season.number;
    return sa - sb || a.number - b.number;
  });
}

export async function getEpisodeContext(episodeId: string) {
  const ep = await prisma.episode.findUnique({
    where: { id: episodeId },
    include: { season: true, sources: { where: { isEnabled: true, addonProviderId: null }, select: sourcePublicSelect } },
  });
  if (!ep) throw notFound('Episode');
  const all = await orderedEpisodes(ep.mediaId);
  const idx = all.findIndex((e) => e.id === ep.id);
  const brief = (e?: (typeof all)[number]) => (e ? { id: e.id, seasonNumber: e.season.number, number: e.number, title: e.title } : null);
  return {
    episode: {
      id: ep.id, mediaId: ep.mediaId, seasonNumber: ep.season.number, number: ep.number, title: ep.title, synopsis: ep.synopsis,
      thumbnailUrl: ep.thumbnailUrl, runtimeMinutes: ep.runtimeMinutes, airDate: iso(ep.airDate), isSpecial: ep.isSpecial,
    },
    sources: ep.sources.map(toPlaybackSource),
    previous: brief(all[idx - 1]),
    next: brief(all[idx + 1]),
  };
}

export async function similarTitles(mediaId: string, limit = 12): Promise<MediaSummary[]> {
  const base = await prisma.media.findUnique({ where: { id: mediaId }, select: { type: true } });
  if (!base) throw notFound('Title');
  const overlap = await prisma.$queryRaw<Array<{ mediaId: string; c: bigint }>>`
    SELECT mg2."mediaId", COUNT(*) AS c
    FROM "MediaGenre" mg1
    JOIN "MediaGenre" mg2 ON mg1."genreId" = mg2."genreId" AND mg2."mediaId" <> mg1."mediaId"
    WHERE mg1."mediaId" = ${mediaId}
    GROUP BY mg2."mediaId" ORDER BY c DESC LIMIT 60`;
  const counts = new Map(overlap.map((o) => [o.mediaId, Number(o.c)]));
  const rows = await prisma.media.findMany({ where: { id: { in: [...counts.keys()] } }, include: mediaSummaryInclude });
  const family = (t: string) => (t.startsWith('ANIME') ? 'anime' : 'live');
  return rows
    .map((r) => ({ r, s: (counts.get(r.id) ?? 0) * 2 + (family(r.type) === family(base.type) ? 1.5 : 0) + r.communityRating / 10 }))
    .sort((a, b) => b.s - a.s || b.r.popularity - a.r.popularity)
    .slice(0, limit)
    .map((x) => toMediaSummary(x.r));
}

/** People the viewer follows who have watched or are watching a title, respecting library privacy. */
export async function friendsWhoWatched(mediaId: string, viewerId: string) {
  const hidden = await hiddenUserIds(viewerId);
  const entries = await prisma.libraryEntry.findMany({
    where: {
      mediaId,
      status: { in: ['WATCHING', 'COMPLETED'] },
      user: { AND: [{ followers: { some: { followerId: viewerId } } }, visibleToViewerWhere(viewerId, 'libraryVisibility'), { id: { notIn: hidden } }, { status: 'ACTIVE' }] },
    },
    include: { user: { select: userSummarySelect } },
    orderBy: { updatedAt: 'desc' },
    take: 20,
  });
  const ratings = await prisma.rating.findMany({ where: { mediaId, userId: { in: entries.map((e) => e.userId) } } });
  const rmap = new Map(ratings.map((r) => [r.userId, r.score]));
  return entries.map((e) => ({ user: toUserSummary(e.user), status: e.status, rating: rmap.get(e.userId) ?? null, updatedAt: e.updatedAt.toISOString() }));
}

export async function listGenres() {
  return prisma.genre.findMany({ orderBy: { name: 'asc' } });
}

export async function listLanguages() {
  const rows = await prisma.media.groupBy({ by: ['originalLanguage'], _count: true, where: { originalLanguage: { not: null } }, orderBy: { _count: { originalLanguage: 'desc' } } });
  return rows.map((r) => ({ code: r.originalLanguage!, count: r._count }));
}
