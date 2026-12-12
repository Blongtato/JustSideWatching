import { prisma, type MediaType, type Prisma } from '@nexus/database';
import type { HomeFeed, MediaSummary } from '@nexus/shared';
import { mediaSummaryInclude, toMediaSummary } from '../lib/mappers.js';
import { continueWatching } from './library.js';
import { hiddenUserIds, visibleToViewerWhere } from './privacy.js';

const ROW_SIZE = 18;

async function fetchOrdered(ids: string[]): Promise<MediaSummary[]> {
  if (!ids.length) return [];
  const rows = await prisma.media.findMany({ where: { id: { in: ids } }, include: mediaSummaryInclude });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => !!r).map(toMediaSummary);
}

/** Trending = catalog popularity blended with Nexus engagement over the past week. */
async function trending(types: MediaType[], limit = ROW_SIZE): Promise<MediaSummary[]> {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT m.id FROM "Media" m
    LEFT JOIN (
      SELECT "mediaId", COUNT(*) AS c FROM (
        SELECT "mediaId" FROM "WatchHistory" WHERE "watchedAt" >= ${since}
        UNION ALL SELECT "mediaId" FROM "Activity" WHERE "createdAt" >= ${since} AND "mediaId" IS NOT NULL
      ) e GROUP BY "mediaId"
    ) eng ON eng."mediaId" = m.id
    WHERE m.type::text = ANY(${types}::text[]) AND m.status <> 'UPCOMING'
    ORDER BY (m.popularity + COALESCE(eng.c, 0) * 25) DESC, m.id
    LIMIT ${limit}`;
  return fetchOrdered(rows.map((r) => r.id));
}

async function popularThisWeek(): Promise<MediaSummary[]> {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "mediaId" AS id, COUNT(DISTINCT "userId") AS c FROM (
      SELECT "mediaId", "userId" FROM "WatchHistory" WHERE "watchedAt" >= ${since}
      UNION ALL SELECT "mediaId", "userId" FROM "Activity" WHERE "createdAt" >= ${since} AND "mediaId" IS NOT NULL
    ) e GROUP BY "mediaId" ORDER BY c DESC LIMIT ${ROW_SIZE}`;
  const ids = rows.map((r) => r.id);
  if (ids.length < ROW_SIZE) {
    const fill = await prisma.media.findMany({ where: { id: { notIn: ids }, status: { not: 'UPCOMING' } }, orderBy: { popularity: 'desc' }, take: ROW_SIZE - ids.length, select: { id: true } });
    ids.push(...fill.map((f) => f.id));
  }
  return fetchOrdered(ids);
}

async function newEpisodes(): Promise<{ items: MediaSummary[] }> {
  const now = new Date();
  const eps = await prisma.episode.findMany({
    where: { airDate: { lte: now, gte: new Date(now.getTime() - 45 * 24 * 3600 * 1000) } },
    orderBy: { airDate: 'desc' }, take: 100, select: { mediaId: true },
  });
  const ids = [...new Set(eps.map((e) => e.mediaId))].slice(0, ROW_SIZE);
  return { items: await fetchOrdered(ids) };
}

/**
 * Deterministic recommendations. Score = genre affinity (from history, library, favorites,
 * ratings and declared preferences) + community rating + friends' engagement.
 * Titles the user already completed, is watching, or dropped are excluded.
 */
export async function recommendFor(userId: string, limit = ROW_SIZE): Promise<MediaSummary[]> {
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { preferredGenres: true } });
  const affinityRows = await prisma.$queryRaw<Array<{ genreId: number; w: number }>>`
    SELECT mg."genreId", SUM(src.w)::float AS w FROM "MediaGenre" mg JOIN (
      SELECT "mediaId", 1.0 AS w FROM "WatchHistory" WHERE "userId" = ${userId}
      UNION ALL SELECT "mediaId", CASE WHEN status = 'COMPLETED' THEN 2.0 WHEN status = 'DROPPED' THEN -2.0 ELSE 1.0 END FROM "LibraryEntry" WHERE "userId" = ${userId}
      UNION ALL SELECT "mediaId", 3.0 FROM "Favorite" WHERE "userId" = ${userId}
      UNION ALL SELECT "mediaId", (score - 5.5) / 1.5 FROM "Rating" WHERE "userId" = ${userId}
    ) src ON src."mediaId" = mg."mediaId" GROUP BY mg."genreId"`;
  const affinity = new Map(affinityRows.map((r) => [r.genreId, Number(r.w)]));
  if (profile?.preferredGenres.length) {
    const prefs = await prisma.genre.findMany({ where: { slug: { in: profile.preferredGenres } } });
    for (const g of prefs) affinity.set(g.id, (affinity.get(g.id) ?? 0) + 4);
  }
  const excluded = (await prisma.libraryEntry.findMany({ where: { userId, status: { in: ['COMPLETED', 'WATCHING', 'DROPPED'] } }, select: { mediaId: true } })).map((e) => e.mediaId);
  const friendRows = await prisma.$queryRaw<Array<{ mediaId: string; c: bigint }>>`
    SELECT a."mediaId", COUNT(*) AS c FROM "Activity" a
    JOIN "Follow" f ON f."followingId" = a."userId" AND f."followerId" = ${userId}
    WHERE a."mediaId" IS NOT NULL AND a.type IN ('COMPLETED', 'RATED', 'REVIEWED', 'STARTED_WATCHING')
    GROUP BY a."mediaId"`;
  const friends = new Map(friendRows.map((r) => [r.mediaId, Number(r.c)]));

  const candidates = await prisma.media.findMany({
    where: { id: { notIn: excluded }, status: { not: 'UPCOMING' } },
    orderBy: { popularity: 'desc' },
    take: 400,
    select: { id: true, communityRating: true, popularity: true, genres: { select: { genreId: true } } },
  });
  const maxPop = Math.max(1, ...candidates.map((c) => c.popularity));
  const hasSignal = affinity.size > 0 || friends.size > 0;
  const scored = candidates.map((c) => {
    const genreScore = c.genres.reduce((s, g) => s + (affinity.get(g.genreId) ?? 0), 0) / Math.max(1, Math.sqrt(c.genres.length));
    const score = (hasSignal ? genreScore * 2 : 0) + c.communityRating * 0.6 + (c.popularity / maxPop) * 2 + (friends.get(c.id) ?? 0) * 1.5;
    return { id: c.id, score };
  });
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return fetchOrdered(scored.slice(0, limit).map((s) => s.id));
}

async function popularAmongFriends(userId: string): Promise<MediaSummary[]> {
  const hidden = await hiddenUserIds(userId);
  const entries = await prisma.libraryEntry.groupBy({
    by: ['mediaId'],
    where: {
      status: { in: ['WATCHING', 'COMPLETED'] },
      user: { AND: [{ followers: { some: { followerId: userId } } }, visibleToViewerWhere(userId, 'libraryVisibility'), { id: { notIn: hidden } }] },
    },
    _count: { mediaId: true },
    orderBy: { _count: { mediaId: 'desc' } },
    take: ROW_SIZE,
  });
  return fetchOrdered(entries.map((e) => e.mediaId));
}

async function watchlist(userId: string): Promise<MediaSummary[]> {
  const rows = await prisma.libraryEntry.findMany({ where: { userId, onWatchlist: true }, orderBy: { watchlistAddedAt: 'desc' }, take: ROW_SIZE, include: { media: { include: mediaSummaryInclude } } });
  return rows.map((r) => toMediaSummary(r.media));
}

export async function buildHome(userId?: string): Promise<HomeFeed> {
  const heroWhere: Prisma.MediaWhereInput = { backdropUrl: { not: null }, status: { not: 'UPCOMING' } };
  const [heroPlayable, trendingMovies, trendingTv, trendingAnime, popular, recentlyAdded, episodes] = await Promise.all([
    prisma.media.findMany({ where: { ...heroWhere, sources: { some: { isEnabled: true } } }, orderBy: { popularity: 'desc' }, take: 5, include: mediaSummaryInclude }),
    trending(['MOVIE']),
    trending(['TV']),
    trending(['ANIME_SERIES', 'ANIME_FILM']),
    popularThisWeek(),
    prisma.media.findMany({ orderBy: [{ createdAt: 'desc' }, { popularity: 'desc' }], take: ROW_SIZE, include: mediaSummaryInclude }),
    newEpisodes(),
  ]);
  let hero = heroPlayable.map(toMediaSummary);
  if (hero.length < 5) {
    const more = await prisma.media.findMany({ where: { ...heroWhere, id: { notIn: hero.map((h) => h.id) } }, orderBy: { popularity: 'desc' }, take: 5 - hero.length, include: mediaSummaryInclude });
    hero = hero.concat(more.map(toMediaSummary));
  }
  const rows: HomeFeed['rows'] = [];
  let cw: HomeFeed['continueWatching'] = [];
  if (userId) {
    const [c, recs, friends, wl] = await Promise.all([continueWatching(userId), recommendFor(userId), popularAmongFriends(userId), watchlist(userId)]);
    cw = c;
    if (recs.length) rows.push({ key: 'recommended', title: 'Recommended For You', items: recs, reason: 'Based on your history, ratings and favorite genres' });
    if (wl.length) rows.push({ key: 'watchlist', title: 'My Watchlist', items: wl });
    if (friends.length) rows.push({ key: 'friends', title: 'Popular Among Friends', items: friends });
  }
  rows.push(
    { key: 'trending-movies', title: 'Trending Movies', items: trendingMovies },
    { key: 'trending-tv', title: 'Trending TV Shows', items: trendingTv },
    { key: 'trending-anime', title: 'Trending Anime', items: trendingAnime },
    { key: 'popular-week', title: 'Popular This Week', items: popular },
    { key: 'new-episodes', title: 'New Episodes', items: episodes.items },
    { key: 'recently-added', title: 'Recently Added', items: recentlyAdded.map(toMediaSummary) },
  );
  return { hero, continueWatching: cw, rows: rows.filter((r) => r.items.length > 0) };
}
