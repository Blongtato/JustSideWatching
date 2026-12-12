import { prisma, type LibraryStatus, type Prisma } from '@nexus/database';
import { COMPLETION_THRESHOLD, isSeriesType, type ContinueWatchingItem, type HistoryItem, type LibraryEntryDTO, type LibraryUpsertInput, type ProgressUpdateInput, type UserStats } from '@nexus/shared';
import { badRequest, notFound } from '../lib/errors.js';
import { iso, mediaSummaryInclude, toMediaSummary } from '../lib/mappers.js';
import { recordActivity } from './activity.js';
import { orderedEpisodes } from './media.js';

async function ensureMedia(mediaId: string) {
  const m = await prisma.media.findUnique({ where: { id: mediaId }, select: { id: true, type: true, title: true } });
  if (!m) throw notFound('Title');
  return m;
}

/** Applies a status transition to a library entry and emits the matching social activity. */
async function applyStatus(userId: string, mediaId: string, status: LibraryStatus, extra: Prisma.LibraryEntryUpdateInput = {}) {
  const existing = await prisma.libraryEntry.findUnique({ where: { userId_mediaId: { userId, mediaId } } });
  const now = new Date();
  const data: Prisma.LibraryEntryUpdateInput = { status, ...extra };
  if (status === 'WATCHING' && !existing?.startedAt) data.startedAt = now;
  if (status === 'COMPLETED') {
    data.completedAt = now;
    if (!existing?.startedAt) data.startedAt = now;
  }
  const entry = await prisma.libraryEntry.upsert({
    where: { userId_mediaId: { userId, mediaId } },
    create: { userId, mediaId, status, startedAt: (data.startedAt as Date) ?? null, completedAt: (data.completedAt as Date) ?? null },
    update: data,
  });
  if (existing?.status !== status) {
    if (status === 'WATCHING') await recordActivity({ userId, type: 'STARTED_WATCHING', mediaId });
    if (status === 'COMPLETED') await recordActivity({ userId, type: 'COMPLETED', mediaId, data: { rewatch: entry.rewatchCount > 0 } });
  }
  return entry;
}

export async function upsertLibraryEntry(userId: string, mediaId: string, input: LibraryUpsertInput) {
  await ensureMedia(mediaId);
  const existing = await prisma.libraryEntry.findUnique({ where: { userId_mediaId: { userId, mediaId } } });
  const base: Prisma.LibraryEntryUpdateInput = {};
  if (input.onWatchlist !== undefined) {
    base.onWatchlist = input.onWatchlist;
    base.watchlistAddedAt = input.onWatchlist ? (existing?.watchlistAddedAt ?? new Date()) : null;
  }
  if (input.notes !== undefined) base.notes = input.notes;
  if (input.startedAt !== undefined) base.startedAt = input.startedAt;
  if (input.completedAt !== undefined) base.completedAt = input.completedAt;
  if (input.rewatch) {
    if (existing?.status !== 'COMPLETED') throw badRequest('Only completed titles can be rewatched');
    base.rewatchCount = { increment: 1 };
    base.completedAt = null;
    await prisma.watchProgress.updateMany({ where: { userId, mediaId }, data: { completed: false, positionSeconds: 0 } });
    return applyStatus(userId, mediaId, 'WATCHING', base);
  }
  if (input.status) return applyStatus(userId, mediaId, input.status, base);
  return prisma.libraryEntry.upsert({
    where: { userId_mediaId: { userId, mediaId } },
    create: {
      userId, mediaId, status: input.status ?? null, onWatchlist: input.onWatchlist ?? false,
      watchlistAddedAt: input.onWatchlist ? new Date() : null, notes: input.notes ?? '',
    },
    update: { ...base, ...(input.status === null ? { status: null } : {}) },
  });
}

export async function removeLibraryEntry(userId: string, mediaId: string) {
  await prisma.libraryEntry.deleteMany({ where: { userId, mediaId } });
}

export async function setFavorite(userId: string, mediaId: string, on: boolean) {
  await ensureMedia(mediaId);
  if (on) {
    await prisma.favorite.upsert({ where: { userId_mediaId: { userId, mediaId } }, create: { userId, mediaId }, update: {} });
    // Every favorite has a library row so library filters and sorting work uniformly.
    await prisma.libraryEntry.upsert({ where: { userId_mediaId: { userId, mediaId } }, create: { userId, mediaId }, update: {} });
  }
  else await prisma.favorite.deleteMany({ where: { userId, mediaId } });
}

export async function setRating(userId: string, mediaId: string, score: number | null) {
  const media = await ensureMedia(mediaId);
  if (score === null) {
    await prisma.rating.deleteMany({ where: { userId, mediaId } });
    return null;
  }
  const r = await prisma.rating.upsert({ where: { userId_mediaId: { userId, mediaId } }, create: { userId, mediaId, score }, update: { score } });
  await recordActivity({ userId, type: 'RATED', mediaId, data: { score, title: media.title } });
  return r;
}

export type LibraryQuery = { page: number; pageSize: number; status?: LibraryStatus; type?: string; watchlist?: boolean; favorites?: boolean; sort: 'updated' | 'title' | 'rating' | 'added' | 'release' };

export async function listLibrary(ownerId: string, q: LibraryQuery): Promise<{ items: LibraryEntryDTO[]; total: number }> {
  const favIds = q.favorites ? (await prisma.favorite.findMany({ where: { userId: ownerId }, select: { mediaId: true } })).map((f) => f.mediaId) : undefined;
  const where: Prisma.LibraryEntryWhereInput = {
    userId: ownerId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.watchlist ? { onWatchlist: true } : {}),
    ...(q.type ? { media: { type: q.type as never } } : {}),
    ...(favIds ? { mediaId: { in: favIds } } : {}),
    ...(!q.status && !q.watchlist && !favIds ? { OR: [{ status: { not: null } }, { onWatchlist: true }] } : {}),
  };
  const orderBy: Prisma.LibraryEntryOrderByWithRelationInput[] =
    q.sort === 'title' ? [{ media: { title: 'asc' } }]
      : q.sort === 'rating' ? [{ media: { communityRating: 'desc' } }]
        : q.sort === 'added' ? [{ createdAt: 'desc' }]
          : q.sort === 'release' ? [{ media: { releaseDate: { sort: 'desc', nulls: 'last' } } }]
            : [{ updatedAt: 'desc' }];
  const [rows, total] = await Promise.all([
    prisma.libraryEntry.findMany({ where, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { media: { include: mediaSummaryInclude } } }),
    prisma.libraryEntry.count({ where }),
  ]);
  const mediaIds = rows.map((r) => r.mediaId);
  const [favs, ratings] = await Promise.all([
    prisma.favorite.findMany({ where: { userId: ownerId, mediaId: { in: mediaIds } } }),
    prisma.rating.findMany({ where: { userId: ownerId, mediaId: { in: mediaIds } } }),
  ]);
  const favSet = new Set(favs.map((f) => f.mediaId));
  const rmap = new Map(ratings.map((r) => [r.mediaId, r.score]));
  return {
    total,
    items: rows.map((r) => ({
      id: r.id, media: toMediaSummary(r.media), status: r.status, onWatchlist: r.onWatchlist, isFavorite: favSet.has(r.mediaId),
      rating: rmap.get(r.mediaId) ?? null, episodesWatched: r.episodesWatched, rewatchCount: r.rewatchCount,
      startedAt: iso(r.startedAt), completedAt: iso(r.completedAt), notes: r.notes, updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

// ─────────────── Progress & history ───────────────

const HISTORY_SESSION_GAP_MS = 2 * 60 * 60 * 1000;

export async function saveProgress(userId: string, input: ProgressUpdateInput) {
  const media = await ensureMedia(input.mediaId);
  const series = isSeriesType(media.type);
  const episodeId = input.episodeId ?? null;
  if (series && !episodeId) throw badRequest('episodeId is required for series');
  if (episodeId) {
    const ep = await prisma.episode.findUnique({ where: { id: episodeId }, select: { mediaId: true } });
    if (!ep || ep.mediaId !== media.id) throw badRequest('Episode does not belong to this title');
  }
  const scopeKey = episodeId ?? 'MAIN';
  const position = Math.min(input.positionSeconds, input.durationSeconds || input.positionSeconds);
  const reachedEnd = input.durationSeconds > 0 && position / input.durationSeconds >= COMPLETION_THRESHOLD;
  const existing = await prisma.watchProgress.findUnique({ where: { userId_mediaId_scopeKey: { userId, mediaId: media.id, scopeKey } } });
  const newlyCompleted = reachedEnd && !existing?.completed;

  const progress = await prisma.watchProgress.upsert({
    where: { userId_mediaId_scopeKey: { userId, mediaId: media.id, scopeKey } },
    create: { userId, mediaId: media.id, episodeId, scopeKey, positionSeconds: position, durationSeconds: input.durationSeconds, completed: reachedEnd },
    update: { positionSeconds: position, durationSeconds: input.durationSeconds || existing?.durationSeconds || 0, completed: existing?.completed || reachedEnd },
  });

  // Watch history: one row per viewing session of a title/episode.
  const entry = await prisma.libraryEntry.findUnique({ where: { userId_mediaId: { userId, mediaId: media.id } } });
  const recent = await prisma.watchHistory.findFirst({
    where: { userId, mediaId: media.id, episodeId, watchedAt: { gte: new Date(Date.now() - HISTORY_SESSION_GAP_MS) } },
    orderBy: { watchedAt: 'desc' },
  });
  if (recent) {
    await prisma.watchHistory.update({
      where: { id: recent.id },
      data: { secondsWatched: Math.max(recent.secondsWatched, position), completed: recent.completed || reachedEnd, watchedAt: new Date() },
    });
  } else if (position >= 1) {
    await prisma.watchHistory.create({
      data: { userId, mediaId: media.id, episodeId, secondsWatched: position, completed: reachedEnd, isRewatch: (entry?.rewatchCount ?? 0) > 0 || !!existing?.completed },
    });
  }

  // Library status transitions.
  if (!entry || entry.status === null || entry.status === 'PLAN_TO_WATCH' || entry.status === 'ON_HOLD') {
    if (!(newlyCompleted && !series)) await applyStatus(userId, media.id, 'WATCHING');
  }
  if (newlyCompleted) {
    if (series) {
      const [completedEps, allEps] = await Promise.all([
        prisma.watchProgress.count({ where: { userId, mediaId: media.id, completed: true, episodeId: { not: null } } }),
        orderedEpisodes(media.id),
      ]);
      const regular = allEps.filter((e) => !e.isSpecial);
      const doneIds = new Set((await prisma.watchProgress.findMany({ where: { userId, mediaId: media.id, completed: true }, select: { episodeId: true } })).map((p) => p.episodeId));
      const allDone = regular.length > 0 && regular.every((e) => doneIds.has(e.id));
      await prisma.libraryEntry.update({ where: { userId_mediaId: { userId, mediaId: media.id } }, data: { episodesWatched: completedEps } });
      if (allDone) await applyStatus(userId, media.id, 'COMPLETED');
    } else {
      await applyStatus(userId, media.id, 'COMPLETED');
    }
  }
  return { positionSeconds: progress.positionSeconds, durationSeconds: progress.durationSeconds, completed: progress.completed, newlyCompleted };
}

export async function getProgress(userId: string, mediaId: string) {
  const rows = await prisma.watchProgress.findMany({ where: { userId, mediaId }, orderBy: { updatedAt: 'desc' } });
  return rows.map((p) => ({ episodeId: p.episodeId, positionSeconds: p.positionSeconds, durationSeconds: p.durationSeconds, completed: p.completed, updatedAt: p.updatedAt.toISOString() }));
}

export async function continueWatching(userId: string, limit = 20): Promise<ContinueWatchingItem[]> {
  const rows = await prisma.watchProgress.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    take: 100,
    include: { media: { include: mediaSummaryInclude }, episode: { include: { season: { select: { number: true } } } } },
  });
  const entries = await prisma.libraryEntry.findMany({ where: { userId, mediaId: { in: rows.map((r) => r.mediaId) } }, select: { mediaId: true, status: true } });
  const statusOf = new Map(entries.map((e) => [e.mediaId, e.status]));
  const seen = new Set<string>();
  const items: ContinueWatchingItem[] = [];
  for (const r of rows) {
    if (seen.has(r.mediaId)) continue;
    seen.add(r.mediaId);
    const st = statusOf.get(r.mediaId);
    if (st === 'COMPLETED' || st === 'DROPPED') continue;
    if (!r.completed && r.positionSeconds >= 5) {
      items.push({
        media: toMediaSummary(r.media),
        episode: r.episode ? { id: r.episode.id, seasonNumber: r.episode.season.number, number: r.episode.number, title: r.episode.title } : null,
        positionSeconds: r.positionSeconds, durationSeconds: r.durationSeconds, updatedAt: r.updatedAt.toISOString(),
      });
    } else if (r.completed && r.episodeId) {
      const all = await orderedEpisodes(r.mediaId);
      const idx = all.findIndex((e) => e.id === r.episodeId);
      const next = all[idx + 1];
      if (next) {
        const nextProgress = await prisma.watchProgress.findUnique({ where: { userId_mediaId_scopeKey: { userId, mediaId: r.mediaId, scopeKey: next.id } } });
        if (!nextProgress?.completed) {
          items.push({
            media: toMediaSummary(r.media),
            episode: { id: next.id, seasonNumber: next.season.number, number: next.number, title: next.title },
            positionSeconds: nextProgress?.positionSeconds ?? 0, durationSeconds: nextProgress?.durationSeconds ?? (next.runtimeMinutes ?? 0) * 60,
            updatedAt: r.updatedAt.toISOString(),
          });
        }
      }
    }
    if (items.length >= limit) break;
  }
  return items;
}

export async function listHistory(userId: string, page: number, pageSize: number): Promise<{ items: HistoryItem[]; total: number }> {
  const [rows, total] = await Promise.all([
    prisma.watchHistory.findMany({
      where: { userId }, orderBy: { watchedAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize,
      include: { media: { include: mediaSummaryInclude }, episode: { include: { season: { select: { number: true } } } } },
    }),
    prisma.watchHistory.count({ where: { userId } }),
  ]);
  return {
    total,
    items: rows.map((h) => ({
      id: h.id, media: toMediaSummary(h.media),
      episode: h.episode ? { id: h.episode.id, seasonNumber: h.episode.season.number, number: h.episode.number, title: h.episode.title } : null,
      watchedAt: h.watchedAt.toISOString(), secondsWatched: h.secondsWatched, completed: h.completed, isRewatch: h.isRewatch,
    })),
  };
}

export async function deleteHistoryItem(userId: string, id: string) {
  const r = await prisma.watchHistory.deleteMany({ where: { id, userId } });
  if (!r.count) throw notFound('History entry');
}

export async function clearHistory(userId: string) {
  await prisma.watchHistory.deleteMany({ where: { userId } });
}

export async function computeStats(userId: string): Promise<UserStats> {
  const [completedByType, episodesWatched, watchSeconds, ratingAgg, reviewsCount, distinctWatched] = await Promise.all([
    prisma.$queryRaw<Array<{ type: string; c: bigint }>>`
      SELECT m.type, COUNT(*) AS c FROM "LibraryEntry" le JOIN "Media" m ON m.id = le."mediaId"
      WHERE le."userId" = ${userId} AND le.status = 'COMPLETED' GROUP BY m.type`,
    prisma.watchProgress.count({ where: { userId, completed: true, episodeId: { not: null } } }),
    prisma.watchHistory.aggregate({ where: { userId }, _sum: { secondsWatched: true } }),
    prisma.rating.aggregate({ where: { userId }, _avg: { score: true }, _count: true }),
    prisma.review.count({ where: { userId, status: 'VISIBLE' } }),
    prisma.$queryRaw<Array<{ c: bigint }>>`
      SELECT COUNT(DISTINCT "mediaId") AS c FROM (
        SELECT "mediaId" FROM "WatchHistory" WHERE "userId" = ${userId}
        UNION SELECT "mediaId" FROM "LibraryEntry" WHERE "userId" = ${userId} AND status IN ('COMPLETED', 'WATCHING')
      ) t`,
  ]);
  const genres = await prisma.$queryRaw<Array<{ name: string; c: bigint }>>`
    SELECT g.name, COUNT(*) AS c FROM "Genre" g
    JOIN "MediaGenre" mg ON mg."genreId" = g.id
    JOIN (
      SELECT "mediaId" FROM "LibraryEntry" WHERE "userId" = ${userId} AND status IN ('COMPLETED', 'WATCHING')
      UNION ALL SELECT "mediaId" FROM "Favorite" WHERE "userId" = ${userId}
    ) src ON src."mediaId" = mg."mediaId"
    GROUP BY g.name ORDER BY c DESC, g.name ASC LIMIT 5`;
  const byType = Object.fromEntries(completedByType.map((r) => [r.type, Number(r.c)]));
  return {
    totalTitlesWatched: Number(distinctWatched[0]?.c ?? 0),
    moviesCompleted: byType.MOVIE ?? 0,
    animeCompleted: (byType.ANIME_SERIES ?? 0) + (byType.ANIME_FILM ?? 0),
    tvCompleted: byType.TV ?? 0,
    episodesWatched,
    totalWatchMinutes: Math.round((watchSeconds._sum.secondsWatched ?? 0) / 60),
    favoriteGenres: genres.map((g) => ({ name: g.name, count: Number(g.c) })),
    averageRating: ratingAgg._avg.score ? Math.round(ratingAgg._avg.score * 10) / 10 : null,
    ratingsCount: ratingAgg._count,
    reviewsCount,
  };
}
