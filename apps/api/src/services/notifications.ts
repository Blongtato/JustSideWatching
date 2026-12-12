import { prisma, type NotificationType, type Prisma } from '@nexus/database';
import type { NotificationDTO } from '@nexus/shared';
import { toUserSummary, userSummarySelect } from '../lib/mappers.js';

export async function notify(input: { userId: string; actorId?: string | null; type: NotificationType; mediaId?: string | null; reviewId?: string | null; data?: Prisma.InputJsonValue }) {
  if (input.actorId && input.actorId === input.userId) return null; // never notify yourself
  if (input.actorId) {
    const blocked = await prisma.block.findFirst({ where: { OR: [{ blockerId: input.userId, blockedId: input.actorId }, { blockerId: input.actorId, blockedId: input.userId }] } });
    if (blocked) return null;
  }
  return prisma.notification.create({
    data: { userId: input.userId, actorId: input.actorId ?? null, type: input.type, mediaId: input.mediaId ?? null, reviewId: input.reviewId ?? null, data: input.data ?? {} },
  });
}

const include = { actor: { select: userSummarySelect } } satisfies Prisma.NotificationInclude;
type Row = Prisma.NotificationGetPayload<{ include: typeof include }>;

function describe(n: Row): { message: string; link: string | null } {
  const d = (n.data ?? {}) as Record<string, string | number | undefined>;
  const who = n.actor ? (n.actor.profile?.displayName ?? n.actor.username) : 'Someone';
  switch (n.type) {
    case 'NEW_FOLLOWER':
      return { message: `${who} started following you`, link: n.actor ? `/profile/${n.actor.username}` : null };
    case 'REVIEW_LIKE':
      return { message: `${who} liked your review of ${d.mediaTitle ?? 'a title'}`, link: n.mediaId ? `/media/${n.mediaId}#reviews` : null };
    case 'REVIEW_COMMENT':
      return { message: `${who} commented on your review of ${d.mediaTitle ?? 'a title'}`, link: n.mediaId ? `/media/${n.mediaId}#reviews` : null };
    case 'NEW_EPISODE':
      return { message: `New episode of ${d.mediaTitle ?? 'a show you follow'}: S${d.season}E${d.episode} ${d.episodeTitle ?? ''}`.trim(), link: n.mediaId ? `/media/${n.mediaId}` : null };
    case 'SOCIAL':
      return { message: String(d.message ?? `${who} interacted with you`), link: (d.link as string) ?? null };
    default:
      return { message: String(d.message ?? 'System notification'), link: (d.link as string) ?? null };
  }
}

export function toNotificationDTO(n: Row): NotificationDTO {
  const { message, link } = describe(n);
  return { id: n.id, type: n.type, actor: n.actor ? toUserSummary(n.actor) : null, message, link, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() };
}

export async function listNotifications(userId: string, page: number, pageSize: number, unreadOnly: boolean) {
  const where: Prisma.NotificationWhereInput = { userId, ...(unreadOnly ? { readAt: null } : {}) };
  const [rows, total, unread] = await Promise.all([
    prisma.notification.findMany({ where, include, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { items: rows.map(toNotificationDTO), total, unread };
}
