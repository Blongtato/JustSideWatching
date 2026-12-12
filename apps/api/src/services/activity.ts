import { prisma, type ActivityType, type Prisma } from '@nexus/database';
import type { ActivityDTO } from '@nexus/shared';
import { mediaMiniSelect, toUserSummary, userSummarySelect } from '../lib/mappers.js';
import { hiddenUserIds, visibleToViewerWhere } from './privacy.js';

export async function recordActivity(input: { userId: string; type: ActivityType; mediaId?: string | null; reviewId?: string | null; listId?: string | null; data?: Prisma.InputJsonValue }) {
  // Avoid flooding feeds with repeated identical events (e.g. re-rating within an hour).
  const recent = await prisma.activity.findFirst({
    where: {
      userId: input.userId, type: input.type, mediaId: input.mediaId ?? null, listId: input.listId ?? null,
      createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
    },
  });
  if (recent) {
    return prisma.activity.update({ where: { id: recent.id }, data: { data: input.data ?? {}, createdAt: new Date(), reviewId: input.reviewId ?? recent.reviewId } });
  }
  return prisma.activity.create({
    data: { userId: input.userId, type: input.type, mediaId: input.mediaId ?? null, reviewId: input.reviewId ?? null, listId: input.listId ?? null, data: input.data ?? {} },
  });
}

export const activityInclude = { user: { select: userSummarySelect }, media: { select: mediaMiniSelect } } satisfies Prisma.ActivityInclude;
type ActivityRow = Prisma.ActivityGetPayload<{ include: typeof activityInclude }>;

export function toActivityDTO(a: ActivityRow): ActivityDTO {
  return { id: a.id, type: a.type, user: toUserSummary(a.user), media: a.media, data: (a.data ?? {}) as Record<string, unknown>, createdAt: a.createdAt.toISOString() };
}

/** Feed of people the viewer follows (plus their own activity), honoring privacy and blocks. */
export async function followingFeed(viewerId: string, page: number, pageSize: number) {
  const hidden = await hiddenUserIds(viewerId);
  const where: Prisma.ActivityWhereInput = {
    user: {
      AND: [
        { OR: [{ id: viewerId }, { followers: { some: { followerId: viewerId } } }] },
        visibleToViewerWhere(viewerId, 'activityVisibility'),
        { status: 'ACTIVE' },
        { id: { notIn: hidden } },
      ],
    },
  };
  const [rows, total] = await Promise.all([
    prisma.activity.findMany({ where, include: activityInclude, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.activity.count({ where }),
  ]);
  return { items: rows.map(toActivityDTO), total };
}

/** Public community feed: everyone whose activity is public. */
export async function globalFeed(viewerId: string | undefined, page: number, pageSize: number) {
  const hidden = await hiddenUserIds(viewerId);
  const where: Prisma.ActivityWhereInput = {
    user: { AND: [visibleToViewerWhere(viewerId, 'activityVisibility'), { status: 'ACTIVE' }, { id: { notIn: hidden } }] },
  };
  const [rows, total] = await Promise.all([
    prisma.activity.findMany({ where, include: activityInclude, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.activity.count({ where }),
  ]);
  return { items: rows.map(toActivityDTO), total };
}
