import { prisma, type Prisma } from '@nexus/database';
import type { CommentDTO, ListDetailDTO, ListDTO, ProfileDTO, ReviewCreateInput, ReviewDTO, UserSummary } from '@nexus/shared';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { mediaMiniSelect, mediaSummaryInclude, toMediaSummary, toUserSummary, userSummarySelect } from '../lib/mappers.js';
import { recordActivity } from './activity.js';
import { computeStats, setRating } from './library.js';
import { notify } from './notifications.js';
import { canView, getRelationship, hiddenUserIds, visibleToViewerWhere } from './privacy.js';

type Viewer = { id: string; role?: string } | undefined;

export async function findUserByUsername(username: string) {
  const user = await prisma.user.findUnique({ where: { username: username.toLowerCase() }, include: { profile: true } });
  if (!user || user.status === 'DISABLED') throw notFound('User');
  return user;
}

// ─────────────── Profiles ───────────────

export async function getProfile(username: string, viewer: Viewer): Promise<ProfileDTO> {
  const user = await findUserByUsername(username);
  const rel = await getRelationship(viewer, user.id);
  if (rel.blocked && !rel.isAdmin && !rel.viewerBlockedTarget) throw notFound('User');
  const p = user.profile!;
  const canViewProfile = canView(p.profileVisibility, rel);
  const [followerCount, followingCount] = await Promise.all([
    prisma.follow.count({ where: { followingId: user.id } }),
    prisma.follow.count({ where: { followerId: user.id } }),
  ]);
  const canViewLibrary = canViewProfile && canView(p.libraryVisibility, rel);
  return {
    user: { id: user.id, username: user.username, displayName: p.displayName, avatarUrl: p.avatarUrl, isDemo: user.isDemo },
    bio: canViewProfile ? p.bio : '',
    bannerUrl: canViewProfile ? p.bannerUrl : null,
    joinedAt: user.createdAt.toISOString(),
    followerCount,
    followingCount,
    isFollowing: rel.viewerFollowsTarget,
    followsYou: rel.targetFollowsViewer,
    isBlocked: rel.viewerBlockedTarget,
    isSelf: rel.isSelf,
    canViewProfile,
    canViewLibrary,
    canViewActivity: canViewProfile && canView(p.activityVisibility, rel),
    stats: canViewLibrary ? await computeStats(user.id) : null,
  };
}

/** Throws unless the viewer may see the given facet of the user's profile. Enforced server-side for every facet. */
export async function assertCanView(username: string, viewer: Viewer, facet: 'libraryVisibility' | 'activityVisibility' | 'profileVisibility') {
  const user = await findUserByUsername(username);
  const rel = await getRelationship(viewer, user.id);
  if (!canView(user.profile!.profileVisibility, rel) || !canView(user.profile![facet], rel)) {
    throw forbidden('This content is private', 'PRIVATE_CONTENT');
  }
  return user;
}

export async function searchUsers(q: string, viewer: Viewer, page: number, pageSize: number) {
  const hidden = await hiddenUserIds(viewer?.id);
  const term = q.trim().toLowerCase();
  const where: Prisma.UserWhereInput = {
    status: 'ACTIVE',
    id: { notIn: hidden },
    ...(term ? { OR: [{ username: { contains: term, mode: 'insensitive' } }, { profile: { displayName: { contains: term, mode: 'insensitive' } } }] } : {}),
    // Private profiles are only discoverable by exact username.
    AND: [{ OR: [{ profile: { profileVisibility: { not: 'PRIVATE' } } }, { username: term }, ...(viewer ? [{ id: viewer.id }] : [])] }],
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, select: { ...userSummarySelect, profile: { select: { displayName: true, avatarUrl: true, bio: true, profileVisibility: true } }, _count: { select: { followers: true } } }, orderBy: [{ followers: { _count: 'desc' } }, { username: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.user.count({ where }),
  ]);
  const followingSet = viewer ? new Set((await prisma.follow.findMany({ where: { followerId: viewer.id, followingId: { in: rows.map((r) => r.id) } } })).map((f) => f.followingId)) : new Set<string>();
  return {
    total,
    items: rows.map((u) => ({ ...toUserSummary(u), bio: u.profile?.profileVisibility === 'PUBLIC' ? (u.profile?.bio ?? '') : '', followerCount: u._count.followers, isFollowing: followingSet.has(u.id) })),
  };
}

// ─────────────── Follows & blocks ───────────────

export async function follow(viewerId: string, username: string) {
  const target = await findUserByUsername(username);
  if (target.id === viewerId) throw badRequest('You cannot follow yourself', 'SELF_FOLLOW');
  const rel = await getRelationship({ id: viewerId }, target.id);
  if (rel.blocked) throw forbidden('You cannot follow this user');
  if (rel.viewerFollowsTarget) throw conflict('You already follow this user', 'ALREADY_FOLLOWING');
  try {
    await prisma.follow.create({ data: { followerId: viewerId, followingId: target.id } });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw conflict('You already follow this user', 'ALREADY_FOLLOWING');
    throw e;
  }
  await notify({ userId: target.id, actorId: viewerId, type: 'NEW_FOLLOWER' });
}

export async function unfollow(viewerId: string, username: string) {
  const target = await findUserByUsername(username);
  const r = await prisma.follow.deleteMany({ where: { followerId: viewerId, followingId: target.id } });
  if (!r.count) throw notFound('Follow');
}

export async function followList(username: string, viewer: Viewer, kind: 'followers' | 'following', page: number, pageSize: number) {
  const user = await assertCanView(username, viewer, 'profileVisibility');
  const hidden = await hiddenUserIds(viewer?.id);
  const where: Prisma.FollowWhereInput = kind === 'followers'
    ? { followingId: user.id, follower: { status: 'ACTIVE', id: { notIn: hidden } } }
    : { followerId: user.id, following: { status: 'ACTIVE', id: { notIn: hidden } } };
  const [rows, total] = await Promise.all([
    prisma.follow.findMany({ where, include: { follower: { select: userSummarySelect }, following: { select: userSummarySelect } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.follow.count({ where }),
  ]);
  return { total, items: rows.map((f) => toUserSummary(kind === 'followers' ? f.follower : f.following)) };
}

export async function block(viewerId: string, username: string) {
  const target = await findUserByUsername(username);
  if (target.id === viewerId) throw badRequest('You cannot block yourself');
  await prisma.$transaction([
    prisma.block.upsert({ where: { blockerId_blockedId: { blockerId: viewerId, blockedId: target.id } }, create: { blockerId: viewerId, blockedId: target.id }, update: {} }),
    prisma.follow.deleteMany({ where: { OR: [{ followerId: viewerId, followingId: target.id }, { followerId: target.id, followingId: viewerId }] } }),
  ]);
}

export async function unblock(viewerId: string, username: string) {
  const target = await findUserByUsername(username);
  await prisma.block.deleteMany({ where: { blockerId: viewerId, blockedId: target.id } });
}

export async function listBlocked(viewerId: string): Promise<UserSummary[]> {
  const rows = await prisma.block.findMany({ where: { blockerId: viewerId }, include: { blocked: { select: userSummarySelect } } });
  return rows.map((b) => toUserSummary(b.blocked));
}

// ─────────────── Reviews & comments ───────────────

const reviewInclude = { user: { select: userSummarySelect }, media: { select: mediaMiniSelect } } satisfies Prisma.ReviewInclude;
type ReviewRow = Prisma.ReviewGetPayload<{ include: typeof reviewInclude }>;

async function toReviewDTOs(rows: ReviewRow[], viewerId?: string): Promise<ReviewDTO[]> {
  const ids = rows.map((r) => r.id);
  const [likes, ratings] = await Promise.all([
    viewerId ? prisma.reviewLike.findMany({ where: { userId: viewerId, reviewId: { in: ids } } }) : Promise.resolve([]),
    prisma.rating.findMany({ where: { OR: rows.map((r) => ({ userId: r.userId, mediaId: r.mediaId })) } }),
  ]);
  const liked = new Set(likes.map((l) => l.reviewId));
  const score = new Map(ratings.map((r) => [`${r.userId}:${r.mediaId}`, r.score]));
  return rows.map((r) => ({
    id: r.id, author: toUserSummary(r.user), media: r.media, title: r.title, body: r.body, containsSpoilers: r.containsSpoilers,
    score: score.get(`${r.userId}:${r.mediaId}`) ?? null, likeCount: r.likeCount, commentCount: r.commentCount, likedByMe: liked.has(r.id),
    createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function listReviews(filter: { mediaId?: string; username?: string }, viewer: Viewer, page: number, pageSize: number, sort: 'recent' | 'popular' = 'recent') {
  const hidden = await hiddenUserIds(viewer?.id);
  let userFilter: Prisma.UserWhereInput = { status: 'ACTIVE', id: { notIn: hidden } };
  if (filter.username) {
    const u = await assertCanView(filter.username, viewer, 'profileVisibility');
    userFilter = { ...userFilter, id: u.id };
    if (hidden.includes(u.id)) return { items: [], total: 0 };
  } else {
    userFilter = { ...userFilter, ...visibleToViewerWhere(viewer?.id, 'profileVisibility') };
  }
  const where: Prisma.ReviewWhereInput = { status: 'VISIBLE', ...(filter.mediaId ? { mediaId: filter.mediaId } : {}), user: userFilter };
  const [rows, total] = await Promise.all([
    prisma.review.findMany({ where, include: reviewInclude, orderBy: sort === 'popular' ? [{ likeCount: 'desc' }, { createdAt: 'desc' }] : { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.review.count({ where }),
  ]);
  return { items: await toReviewDTOs(rows, viewer?.id), total };
}

export async function getReview(id: string, viewer: Viewer) {
  const r = await prisma.review.findUnique({ where: { id }, include: { ...reviewInclude, user: { select: { ...userSummarySelect, profile: { select: { displayName: true, avatarUrl: true, profileVisibility: true } } } } } });
  if (!r || (r.status !== 'VISIBLE' && viewer?.role !== 'ADMIN' && viewer?.id !== r.userId)) throw notFound('Review');
  const rel = await getRelationship(viewer, r.userId);
  if (!canView(r.user.profile?.profileVisibility ?? 'PUBLIC', rel)) throw notFound('Review');
  return (await toReviewDTOs([r as unknown as ReviewRow], viewer?.id))[0];
}

export async function createReview(userId: string, input: ReviewCreateInput) {
  const media = await prisma.media.findUnique({ where: { id: input.mediaId }, select: { id: true, title: true } });
  if (!media) throw notFound('Title');
  const existing = await prisma.review.findUnique({ where: { userId_mediaId: { userId, mediaId: media.id } } });
  if (existing) throw conflict('You have already reviewed this title — edit your existing review instead', 'REVIEW_EXISTS');
  const review = await prisma.review.create({ data: { userId, mediaId: media.id, title: input.title, body: input.body, containsSpoilers: input.containsSpoilers } });
  if (input.score) await setRating(userId, media.id, input.score);
  await recordActivity({ userId, type: 'REVIEWED', mediaId: media.id, reviewId: review.id, data: { reviewTitle: review.title, excerpt: review.body.slice(0, 200) } });
  return getReview(review.id, { id: userId });
}

export async function updateReview(userId: string, id: string, input: { title?: string; body?: string; containsSpoilers?: boolean; score?: number }) {
  const r = await prisma.review.findUnique({ where: { id } });
  if (!r) throw notFound('Review');
  if (r.userId !== userId) throw forbidden('You can only edit your own reviews');
  await prisma.review.update({ where: { id }, data: { title: input.title, body: input.body, containsSpoilers: input.containsSpoilers } });
  if (input.score) await setRating(userId, r.mediaId, input.score);
  return getReview(id, { id: userId });
}

export async function deleteReview(viewer: { id: string; role: string }, id: string) {
  const r = await prisma.review.findUnique({ where: { id } });
  if (!r) throw notFound('Review');
  if (r.userId !== viewer.id && viewer.role !== 'ADMIN') throw forbidden();
  await prisma.$transaction([prisma.activity.deleteMany({ where: { reviewId: id } }), prisma.review.delete({ where: { id } })]);
}

export async function likeReview(userId: string, reviewId: string) {
  const r = await prisma.review.findUnique({ where: { id: reviewId }, include: { media: { select: { title: true } } } });
  if (!r || r.status !== 'VISIBLE') throw notFound('Review');
  const rel = await getRelationship({ id: userId }, r.userId);
  if (rel.blocked) throw forbidden();
  try {
    await prisma.$transaction([
      prisma.reviewLike.create({ data: { userId, reviewId } }),
      prisma.review.update({ where: { id: reviewId }, data: { likeCount: { increment: 1 } } }),
    ]);
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw conflict('You already liked this review', 'ALREADY_LIKED');
    throw e;
  }
  await notify({ userId: r.userId, actorId: userId, type: 'REVIEW_LIKE', mediaId: r.mediaId, reviewId, data: { mediaTitle: r.media.title } });
}

export async function unlikeReview(userId: string, reviewId: string) {
  const del = await prisma.reviewLike.deleteMany({ where: { userId, reviewId } });
  if (del.count) await prisma.review.update({ where: { id: reviewId }, data: { likeCount: { decrement: 1 } } });
}

export async function listComments(reviewId: string, viewer: Viewer, page: number, pageSize: number): Promise<{ items: CommentDTO[]; total: number }> {
  await getReview(reviewId, viewer);
  const hidden = await hiddenUserIds(viewer?.id);
  const where: Prisma.CommentWhereInput = { reviewId, status: 'VISIBLE', user: { status: 'ACTIVE', id: { notIn: hidden } } };
  const [rows, total] = await Promise.all([
    prisma.comment.findMany({ where, include: { user: { select: userSummarySelect } }, orderBy: { createdAt: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.comment.count({ where }),
  ]);
  return { total, items: rows.map((c) => ({ id: c.id, author: toUserSummary(c.user), body: c.body, createdAt: c.createdAt.toISOString() })) };
}

export async function addComment(userId: string, reviewId: string, body: string): Promise<CommentDTO> {
  const r = await prisma.review.findUnique({ where: { id: reviewId }, include: { media: { select: { title: true } } } });
  if (!r || r.status !== 'VISIBLE') throw notFound('Review');
  const rel = await getRelationship({ id: userId }, r.userId);
  if (rel.blocked) throw forbidden('You cannot comment on this review');
  const [c] = await prisma.$transaction([
    prisma.comment.create({ data: { reviewId, userId, body }, include: { user: { select: userSummarySelect } } }),
    prisma.review.update({ where: { id: reviewId }, data: { commentCount: { increment: 1 } } }),
  ]);
  await notify({ userId: r.userId, actorId: userId, type: 'REVIEW_COMMENT', mediaId: r.mediaId, reviewId, data: { mediaTitle: r.media.title, excerpt: body.slice(0, 140) } });
  return { id: c.id, author: toUserSummary(c.user), body: c.body, createdAt: c.createdAt.toISOString() };
}

export async function deleteComment(viewer: { id: string; role: string }, id: string) {
  const c = await prisma.comment.findUnique({ where: { id }, include: { review: { select: { userId: true } } } });
  if (!c) throw notFound('Comment');
  if (c.userId !== viewer.id && c.review.userId !== viewer.id && viewer.role !== 'ADMIN') throw forbidden();
  await prisma.$transaction([
    prisma.comment.delete({ where: { id } }),
    prisma.review.update({ where: { id: c.reviewId }, data: { commentCount: { decrement: c.status === 'VISIBLE' ? 1 : 0 } } }),
  ]);
}

// ─────────────── Custom lists ───────────────

const listInclude = {
  user: { select: userSummarySelect },
  _count: { select: { entries: true } },
  entries: { take: 4, orderBy: { position: 'asc' }, include: { media: { select: { posterUrl: true } } } },
} satisfies Prisma.CustomListInclude;
type ListRow = Prisma.CustomListGetPayload<{ include: typeof listInclude }>;

const toListDTO = (l: ListRow): ListDTO => ({
  id: l.id, owner: toUserSummary(l.user), title: l.title, description: l.description, visibility: l.visibility, itemCount: l._count.entries,
  previewPosters: l.entries.map((e) => e.media.posterUrl).filter((p): p is string => !!p), createdAt: l.createdAt.toISOString(), updatedAt: l.updatedAt.toISOString(),
});

async function loadListForViewer(id: string, viewer: Viewer) {
  const l = await prisma.customList.findUnique({ where: { id }, include: { ...listInclude, user: { select: { ...userSummarySelect, status: true, profile: { select: { displayName: true, avatarUrl: true, profileVisibility: true } } } } } });
  if (!l) throw notFound('List');
  const rel = await getRelationship(viewer, l.userId);
  const visible = rel.isSelf || rel.isAdmin || (l.visibility === 'PUBLIC' && l.user.status === 'ACTIVE' && canView(l.user.profile?.profileVisibility ?? 'PUBLIC', rel));
  if (!visible) throw notFound('List');
  return l;
}

export async function listListsFor(username: string, viewer: Viewer) {
  const user = await assertCanView(username, viewer, 'profileVisibility');
  const isSelf = viewer?.id === user.id;
  const rows = await prisma.customList.findMany({ where: { userId: user.id, ...(isSelf ? {} : { visibility: 'PUBLIC' }) }, include: listInclude, orderBy: { updatedAt: 'desc' } });
  return rows.map(toListDTO);
}

export async function getList(id: string, viewer: Viewer, page = 1, pageSize = 60): Promise<ListDetailDTO & { total: number }> {
  const l = await loadListForViewer(id, viewer);
  const [entries, total] = await Promise.all([
    prisma.customListEntry.findMany({ where: { listId: id }, orderBy: [{ position: 'asc' }, { addedAt: 'asc' }], include: { media: { include: mediaSummaryInclude } }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.customListEntry.count({ where: { listId: id } }),
  ]);
  return { ...toListDTO(l as unknown as ListRow), total, items: entries.map((e) => ({ media: toMediaSummary(e.media), note: e.note, addedAt: e.addedAt.toISOString() })) };
}

export async function createList(userId: string, input: { title: string; description: string; visibility: 'PUBLIC' | 'PRIVATE' }) {
  const l = await prisma.customList.create({ data: { userId, ...input }, include: listInclude });
  if (l.visibility === 'PUBLIC') await recordActivity({ userId, type: 'CREATED_LIST', listId: l.id, data: { listTitle: l.title } });
  return toListDTO(l);
}

async function ownList(userId: string, id: string) {
  const l = await prisma.customList.findUnique({ where: { id } });
  if (!l) throw notFound('List');
  if (l.userId !== userId) throw forbidden('You can only modify your own lists');
  return l;
}

export async function updateList(userId: string, id: string, input: { title?: string; description?: string; visibility?: 'PUBLIC' | 'PRIVATE' }) {
  const before = await ownList(userId, id);
  const l = await prisma.customList.update({ where: { id }, data: input, include: listInclude });
  if (before.visibility === 'PRIVATE' && l.visibility === 'PUBLIC') await recordActivity({ userId, type: 'CREATED_LIST', listId: l.id, data: { listTitle: l.title } });
  if (l.visibility === 'PRIVATE') await prisma.activity.deleteMany({ where: { listId: id } });
  return toListDTO(l);
}

export async function deleteList(userId: string, id: string) {
  await ownList(userId, id);
  await prisma.$transaction([prisma.activity.deleteMany({ where: { listId: id } }), prisma.customList.delete({ where: { id } })]);
}

export async function addToList(userId: string, id: string, mediaId: string, note: string) {
  const l = await ownList(userId, id);
  const media = await prisma.media.findUnique({ where: { id: mediaId }, select: { id: true, title: true } });
  if (!media) throw notFound('Title');
  const max = await prisma.customListEntry.aggregate({ where: { listId: id }, _max: { position: true } });
  try {
    await prisma.customListEntry.create({ data: { listId: id, mediaId, note, position: (max._max.position ?? -1) + 1 } });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw conflict('That title is already in this list', 'ALREADY_IN_LIST');
    throw e;
  }
  await prisma.customList.update({ where: { id }, data: { updatedAt: new Date() } });
  if (l.visibility === 'PUBLIC') await recordActivity({ userId, type: 'ADDED_TO_LIST', mediaId, listId: id, data: { listTitle: l.title } });
}

export async function removeFromList(userId: string, id: string, mediaId: string) {
  await ownList(userId, id);
  await prisma.customListEntry.deleteMany({ where: { listId: id, mediaId } });
}

// ─────────────── Reports ───────────────

export async function createReport(reporterId: string, input: { targetType: 'USER' | 'REVIEW' | 'COMMENT' | 'LIST' | 'SOURCE'; targetId: string; reason: string; details: string }) {
  const exists = await (input.targetType === 'SOURCE' ? prisma.mediaSource.findUnique({ where: { id: input.targetId } })
    : input.targetType === 'USER' ? prisma.user.findUnique({ where: { id: input.targetId } })
    : input.targetType === 'REVIEW' ? prisma.review.findUnique({ where: { id: input.targetId } })
      : input.targetType === 'COMMENT' ? prisma.comment.findUnique({ where: { id: input.targetId } })
        : prisma.customList.findUnique({ where: { id: input.targetId } }));
  if (!exists) throw notFound('Reported content');
  if (input.targetType === 'USER' && input.targetId === reporterId) throw badRequest('You cannot report yourself');
  try {
    return await prisma.report.create({ data: { reporterId, ...input } });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw conflict('You have already reported this', 'ALREADY_REPORTED');
    throw e;
  }
}
