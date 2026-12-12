import type { Request, Response } from 'express';
import { z } from 'zod';
import { commentCreateSchema, listCreateSchema, listEntrySchema, listUpdateSchema, paginationSchema, reportCreateSchema, reviewCreateSchema, reviewUpdateSchema, updateProfileSchema } from '@nexus/shared';
import { prisma } from '@nexus/database';
import { created, ok, paginationMeta, param, parse, userId } from '../lib/http.js';
import { followingFeed, globalFeed, toActivityDTO, activityInclude } from '../services/activity.js';
import { listNotifications } from '../services/notifications.js';
import * as social from '../services/social.js';
import { getCurrentUser } from '../services/users.js';

// Users & profiles
export async function searchUsers(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ q: z.string().max(60).default('') }), req.query);
  const { items, total } = await social.searchUsers(q.q, req.user, q.page, q.pageSize);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}

export async function profile(req: Request, res: Response) {
  ok(res, await social.getProfile(param(req, 'username'), req.user));
}

export async function updateMe(req: Request, res: Response) {
  const input = parse(updateProfileSchema, req.body);
  await prisma.userProfile.update({ where: { userId: userId(req) }, data: input });
  ok(res, await getCurrentUser(userId(req)));
}

export async function userActivity(req: Request, res: Response) {
  const owner = await social.assertCanView(param(req, 'username'), req.user, 'activityVisibility');
  const q = parse(paginationSchema, req.query);
  const where = { userId: owner.id };
  const [rows, total] = await Promise.all([
    prisma.activity.findMany({ where, include: activityInclude, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.activity.count({ where }),
  ]);
  ok(res, rows.map(toActivityDTO), paginationMeta(q.page, q.pageSize, total));
}

export async function userReviews(req: Request, res: Response) {
  const q = parse(paginationSchema, req.query);
  const { items, total } = await social.listReviews({ username: param(req, 'username') }, req.user, q.page, q.pageSize);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}

export async function userLists(req: Request, res: Response) {
  ok(res, await social.listListsFor(param(req, 'username'), req.user));
}

export async function userFavorites(req: Request, res: Response) {
  const owner = await social.assertCanView(param(req, 'username'), req.user, 'libraryVisibility');
  const { mediaSummaryInclude, toMediaSummary } = await import('../lib/mappers.js');
  const favs = await prisma.favorite.findMany({ where: { userId: owner.id }, orderBy: { createdAt: 'desc' }, take: 30, include: { media: { include: mediaSummaryInclude } } });
  ok(res, favs.map((f) => toMediaSummary(f.media)));
}

export async function userRecent(req: Request, res: Response) {
  const owner = await social.assertCanView(param(req, 'username'), req.user, 'libraryVisibility');
  const { mediaSummaryInclude, toMediaSummary } = await import('../lib/mappers.js');
  const rows = await prisma.watchHistory.findMany({ where: { userId: owner.id }, orderBy: { watchedAt: 'desc' }, take: 60, include: { media: { include: mediaSummaryInclude } } });
  const seen = new Set<string>();
  const out = [];
  for (const r of rows) { if (!seen.has(r.mediaId)) { seen.add(r.mediaId); out.push({ media: toMediaSummary(r.media), watchedAt: r.watchedAt.toISOString() }); } if (out.length >= 12) break; }
  ok(res, out);
}

// Follows & blocks
export async function follow(req: Request, res: Response) {
  await social.follow(userId(req), param(req, 'username'));
  created(res, { following: true });
}
export async function unfollow(req: Request, res: Response) {
  await social.unfollow(userId(req), param(req, 'username'));
  ok(res, { following: false });
}
export async function followers(req: Request, res: Response) {
  const q = parse(paginationSchema, req.query);
  const { items, total } = await social.followList(param(req, 'username'), req.user, 'followers', q.page, q.pageSize);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}
export async function following(req: Request, res: Response) {
  const q = parse(paginationSchema, req.query);
  const { items, total } = await social.followList(param(req, 'username'), req.user, 'following', q.page, q.pageSize);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}
export async function block(req: Request, res: Response) {
  await social.block(userId(req), param(req, 'username'));
  ok(res, { blocked: true });
}
export async function unblock(req: Request, res: Response) {
  await social.unblock(userId(req), param(req, 'username'));
  ok(res, { blocked: false });
}
export async function blocked(req: Request, res: Response) {
  ok(res, await social.listBlocked(userId(req)));
}

// Reviews & comments
export async function createReview(req: Request, res: Response) {
  created(res, await social.createReview(userId(req), parse(reviewCreateSchema, req.body)));
}
export async function getReview(req: Request, res: Response) {
  ok(res, await social.getReview(param(req, 'id'), req.user));
}
export async function updateReview(req: Request, res: Response) {
  ok(res, await social.updateReview(userId(req), param(req, 'id'), parse(reviewUpdateSchema, req.body)));
}
export async function deleteReview(req: Request, res: Response) {
  await social.deleteReview(req.user!, param(req, 'id'));
  ok(res, { success: true });
}
export async function recentReviews(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ sort: z.enum(['recent', 'popular']).default('recent') }), req.query);
  const { items, total } = await social.listReviews({}, req.user, q.page, q.pageSize, q.sort);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}
export async function likeReview(req: Request, res: Response) {
  await social.likeReview(userId(req), param(req, 'id'));
  created(res, { liked: true });
}
export async function unlikeReview(req: Request, res: Response) {
  await social.unlikeReview(userId(req), param(req, 'id'));
  ok(res, { liked: false });
}
export async function comments(req: Request, res: Response) {
  const q = parse(paginationSchema, req.query);
  const { items, total } = await social.listComments(param(req, 'id'), req.user, q.page, q.pageSize);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}
export async function addComment(req: Request, res: Response) {
  const { body } = parse(commentCreateSchema, req.body);
  created(res, await social.addComment(userId(req), param(req, 'id'), body));
}
export async function deleteComment(req: Request, res: Response) {
  await social.deleteComment(req.user!, param(req, 'id'));
  ok(res, { success: true });
}

// Lists
export async function myLists(req: Request, res: Response) {
  ok(res, await social.listListsFor(req.user!.username, req.user));
}
export async function getList(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ pageSize: z.coerce.number().int().min(1).max(100).default(60) }), req.query);
  const l = await social.getList(param(req, 'id'), req.user, q.page, q.pageSize);
  ok(res, l, paginationMeta(q.page, q.pageSize, l.total));
}
export async function createList(req: Request, res: Response) {
  created(res, await social.createList(userId(req), parse(listCreateSchema, req.body)));
}
export async function updateList(req: Request, res: Response) {
  ok(res, await social.updateList(userId(req), param(req, 'id'), parse(listUpdateSchema, req.body)));
}
export async function deleteList(req: Request, res: Response) {
  await social.deleteList(userId(req), param(req, 'id'));
  ok(res, { success: true });
}
export async function addListItem(req: Request, res: Response) {
  const input = parse(listEntrySchema, req.body);
  await social.addToList(userId(req), param(req, 'id'), input.mediaId, input.note);
  created(res, { success: true });
}
export async function removeListItem(req: Request, res: Response) {
  await social.removeFromList(userId(req), param(req, 'id'), param(req, 'mediaId'));
  ok(res, { success: true });
}

// Activity & notifications
export async function feed(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ scope: z.enum(['following', 'global']).default('following') }), req.query);
  const { items, total } = q.scope === 'global' || !req.user ? await globalFeed(req.user?.id, q.page, q.pageSize) : await followingFeed(req.user.id, q.page, q.pageSize);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}
export async function notifications(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ unread: z.preprocess((v) => v === 'true', z.boolean()).default(false) }), req.query);
  const { items, total, unread } = await listNotifications(userId(req), q.page, q.pageSize, q.unread);
  res.json({ data: items, meta: { ...paginationMeta(q.page, q.pageSize, total), unread } });
}
export async function unreadCount(req: Request, res: Response) {
  ok(res, { unread: await prisma.notification.count({ where: { userId: userId(req), readAt: null } }) });
}
export async function markRead(req: Request, res: Response) {
  const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(200).optional() }), req.body ?? {});
  const r = await prisma.notification.updateMany({ where: { userId: userId(req), readAt: null, ...(ids ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
  ok(res, { updated: r.count });
}

// Reports
export async function report(req: Request, res: Response) {
  const r = await social.createReport(userId(req), parse(reportCreateSchema, req.body));
  created(res, { id: r.id, status: r.status });
}
