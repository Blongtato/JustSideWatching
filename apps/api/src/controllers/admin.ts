import { spawnSync } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@nexus/database';
import { adminMediaUpdateSchema, adminUserUpdateSchema, paginationSchema, reportResolveSchema, sourceCreateSchema, sourceUpdateSchema, SOURCE_PROVIDERS, syncRequestSchema, type HealthReport } from '@nexus/shared';
import { config } from '../lib/config.js';
import { badRequest, notFound } from '../lib/errors.js';
import { created, ok, paginationMeta, param, parse, userId } from '../lib/http.js';
import { mediaSummaryInclude, toMediaSummary, toUserSummary, userSummarySelect } from '../lib/mappers.js';
import { updateProvider } from '../services/addons/registry.js';
import { enqueueSync, providerStatus } from '../services/metadata/sync.js';
import { buildSearchText } from '../services/metadata/sync.js';
import * as manager from '../stream/manager.js';

const startedAt = Date.now();

export async function overview(_req: Request, res: Response) {
  const [users, media, sources, openReports, reviews, activeSessions, storage] = await Promise.all([
    prisma.user.count(), prisma.media.count(), prisma.mediaSource.count(), prisma.report.count({ where: { status: 'OPEN' } }),
    prisma.review.count(), Promise.resolve(manager.listLiveSessions().length), manager.storageUsage(),
  ]);
  ok(res, { users, media, sources, openReports, reviews, activeSessions, storage, providers: providerStatus() });
}

// Users
export async function users(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ q: z.string().max(100).default('') }), req.query);
  const where: Prisma.UserWhereInput = q.q ? { OR: [{ username: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }] } : {};
  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, select: { id: true, username: true, email: true, role: true, status: true, isDemo: true, createdAt: true, profile: { select: { displayName: true, avatarUrl: true } }, _count: { select: { reviews: true, followers: true } } } }),
    prisma.user.count({ where }),
  ]);
  ok(res, rows.map((u) => ({ id: u.id, username: u.username, email: u.email, role: u.role, status: u.status, isDemo: u.isDemo, displayName: u.profile?.displayName ?? u.username, avatarUrl: u.profile?.avatarUrl ?? null, createdAt: u.createdAt.toISOString(), reviews: u._count.reviews, followers: u._count.followers })), paginationMeta(q.page, q.pageSize, total));
}

export async function updateUser(req: Request, res: Response) {
  const input = parse(adminUserUpdateSchema, req.body);
  const id = param(req, 'id');
  if (id === userId(req) && (input.status === 'DISABLED' || input.role === 'USER')) throw badRequest('You cannot disable or demote your own account');
  const u = await prisma.user.update({ where: { id }, data: input });
  if (input.status === 'DISABLED') {
    await prisma.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    for (const s of manager.listLiveSessions().filter((s) => s.userId === id)) await manager.stopStream(s.id);
  }
  ok(res, { id: u.id, status: u.status, role: u.role });
}

// Media
export async function media(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ q: z.string().max(100).default('') }), req.query);
  const where: Prisma.MediaWhereInput = q.q ? { searchText: { contains: q.q.toLowerCase() } } : {};
  const [rows, total] = await Promise.all([
    prisma.media.findMany({ where, include: { ...mediaSummaryInclude, externalIds: true, _count: { select: { sources: true, episodes: true } } }, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.media.count({ where }),
  ]);
  ok(res, rows.map((m) => ({ ...toMediaSummary({ ...m, _count: { sources: m._count.sources } }), externalIds: m.externalIds.map((e) => `${e.provider}:${e.externalId}`), sourceCount: m._count.sources, episodeCount: m._count.episodes, metadataSyncedAt: m.metadataSyncedAt?.toISOString() ?? null })), paginationMeta(q.page, q.pageSize, total));
}

export async function updateMedia(req: Request, res: Response) {
  const input = parse(adminMediaUpdateSchema, req.body);
  const m = await prisma.media.findUniqueOrThrow({ where: { id: param(req, 'id') } });
  await prisma.media.update({ where: { id: m.id }, data: { ...input, ...(input.title ? { searchText: buildSearchText([input.title, m.originalTitle, ...m.alternativeTitles]) } : {}) } });
  ok(res, { success: true });
}

export async function deleteMedia(req: Request, res: Response) {
  await prisma.media.delete({ where: { id: param(req, 'id') } });
  ok(res, { success: true });
}

export async function sync(req: Request, res: Response) {
  const input = parse(syncRequestSchema, req.body);
  const status = providerStatus();
  if (!status[input.provider]) throw badRequest(`${input.provider} is not configured. Add credentials to the server environment.`, 'PROVIDER_NOT_CONFIGURED');
  if (input.kind === 'search' && !input.query) throw badRequest('query is required for search syncs');
  if (input.kind === 'item' && !input.externalId) throw badRequest('externalId is required for item syncs');
  const job = await enqueueSync(input);
  created(res, job);
}

export async function syncJobs(_req: Request, res: Response) {
  ok(res, { providers: providerStatus(), jobs: await prisma.syncJob.findMany({ orderBy: { createdAt: 'desc' }, take: 25 }) });
}

// Sources
export async function sources(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ mediaId: z.string().uuid().optional() }), req.query);
  const where: Prisma.MediaSourceWhereInput = q.mediaId ? { mediaId: q.mediaId } : {};
  const [rows, total] = await Promise.all([
    prisma.mediaSource.findMany({ where, include: { media: { select: { id: true, title: true } }, episode: { select: { id: true, number: true, title: true, season: { select: { number: true } } } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.mediaSource.count({ where }),
  ]);
  // Locators are shown to administrators only, and only through this endpoint.
  ok(res, rows, paginationMeta(q.page, q.pageSize, total));
}

export async function searchProviderSources(req: Request, res: Response) {
  const q = parse(z.object({ provider: z.enum(SOURCE_PROVIDERS), q: z.string().max(200).default('') }), req.query);
  ok(res, await manager.providers[q.provider].search(q.q));
}

export async function createSource(req: Request, res: Response) {
  const input = parse(sourceCreateSchema, req.body);
  const media = await prisma.media.findUnique({ where: { id: input.mediaId } });
  if (!media) throw notFound('Title');
  if (input.episodeId) {
    const ep = await prisma.episode.findUnique({ where: { id: input.episodeId } });
    if (!ep || ep.mediaId !== media.id) throw badRequest('Episode does not belong to this title');
  }
  const draft = { ...input, id: 'validation', episodeId: input.episodeId ?? null, filePath: input.filePath ?? null, quality: input.quality ?? null, mimeType: null, isDemo: false, createdById: null, createdAt: new Date(), updatedAt: new Date() };
  const auth = await manager.providers[input.provider].validateAuthorization(draft as never);
  if (!auth.ok) throw badRequest(`Source rejected: ${auth.reason}`, 'SOURCE_REJECTED');
  const s = await prisma.mediaSource.create({ data: { ...input, episodeId: input.episodeId ?? null, subtitles: input.subtitles, createdById: userId(req) } });
  created(res, s);
}

export async function updateSource(req: Request, res: Response) {
  const input = parse(sourceUpdateSchema, req.body);
  // Re-enabling a source also lifts an administrator block from a member report.
  const s = await prisma.mediaSource.update({ where: { id: param(req, 'id') }, data: { ...input, subtitles: input.subtitles, ...(input.isEnabled === true ? { blockedByAdmin: false } : {}) } });
  ok(res, s);
}

export async function deleteSource(req: Request, res: Response) {
  const id = param(req, 'id');
  for (const s of manager.listLiveSessions().filter((x) => x.sourceId === id)) await manager.stopStream(s.id);
  await prisma.mediaSource.delete({ where: { id } });
  ok(res, { success: true });
}

export async function validateSource(req: Request, res: Response) {
  const s = await prisma.mediaSource.findUniqueOrThrow({ where: { id: param(req, 'id') } });
  const auth = await manager.providers[s.provider].validateAuthorization(s);
  ok(res, auth);
}

// Streaming
export async function streams(_req: Request, res: Response) {
  const live = manager.listLiveSessions();
  const users = await prisma.user.findMany({ where: { id: { in: live.map((l) => l.userId) } }, select: userSummarySelect });
  const byId = new Map(users.map((u) => [u.id, toUserSummary(u)]));
  const recent = await prisma.streamingSession.findMany({ orderBy: { startedAt: 'desc' }, take: 20, include: { source: { select: { label: true, provider: true } }, user: { select: { username: true } } } });
  ok(res, { live: live.map((l) => ({ ...l, user: byId.get(l.userId) ?? null })), recent });
}

export async function stopStream(req: Request, res: Response) {
  await manager.stopStream(param(req, 'id'));
  ok(res, { stopped: true });
}

export async function storage(_req: Request, res: Response) {
  ok(res, await manager.storageUsage());
}

export async function cleanup(_req: Request, res: Response) {
  ok(res, await manager.cleanupStreams());
}

// Moderation
export async function reports(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ status: z.enum(['OPEN', 'RESOLVED', 'DISMISSED']).optional() }), req.query);
  const where: Prisma.ReportWhereInput = q.status ? { status: q.status } : {};
  const [rows, total] = await Promise.all([
    prisma.report.findMany({ where, include: { reporter: { select: userSummarySelect } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.report.count({ where }),
  ]);
  const items = await Promise.all(rows.map(async (r) => {
    let target: Record<string, unknown> | null = null;
    if (r.targetType === 'REVIEW') target = await prisma.review.findUnique({ where: { id: r.targetId }, select: { id: true, title: true, body: true, status: true, mediaId: true, user: { select: { username: true } } } });
    if (r.targetType === 'COMMENT') target = await prisma.comment.findUnique({ where: { id: r.targetId }, select: { id: true, body: true, status: true, user: { select: { username: true } } } });
    if (r.targetType === 'USER') target = await prisma.user.findUnique({ where: { id: r.targetId }, select: { id: true, username: true, status: true } });
    if (r.targetType === 'LIST') target = await prisma.customList.findUnique({ where: { id: r.targetId }, select: { id: true, title: true, description: true, visibility: true } });
    if (r.targetType === 'SOURCE') {
      const s = await prisma.mediaSource.findUnique({
        where: { id: r.targetId },
        select: { id: true, label: true, provider: true, isEnabled: true, blockedByAdmin: true, mediaId: true, media: { select: { title: true } }, episode: { select: { number: true, season: { select: { number: true } } } }, addonProvider: { select: { id: true, name: true, enabled: true } } },
      });
      if (s) {
        const ep = s.episode ? ` S${s.episode.season.number}E${s.episode.number}` : '';
        target = {
          id: s.id, title: `${s.media.title}${ep} — ${s.label}`, mediaId: s.mediaId, kind: s.provider, blocked: s.blockedByAdmin, enabled: s.isEnabled,
          providerId: s.addonProvider?.id ?? null, providerName: s.addonProvider?.name ?? null, providerEnabled: s.addonProvider?.enabled ?? null,
        };
      }
    }
    return { id: r.id, reporter: toUserSummary(r.reporter), targetType: r.targetType, targetId: r.targetId, reason: r.reason, details: r.details, status: r.status, createdAt: r.createdAt.toISOString(), target };
  }));
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}

export async function resolveReport(req: Request, res: Response) {
  const input = parse(reportResolveSchema, req.body);
  const r = await prisma.report.findUniqueOrThrow({ where: { id: param(req, 'id') } });
  if (input.hideContent) {
    if (r.targetType === 'REVIEW') await prisma.review.update({ where: { id: r.targetId }, data: { status: 'HIDDEN' } });
    if (r.targetType === 'COMMENT') await prisma.comment.update({ where: { id: r.targetId }, data: { status: 'HIDDEN' } });
    if (r.targetType === 'USER') await prisma.user.update({ where: { id: r.targetId }, data: { status: 'DISABLED' } });
    if (r.targetType === 'LIST') await prisma.customList.update({ where: { id: r.targetId }, data: { visibility: 'PRIVATE' } });
    if (r.targetType === 'SOURCE') {
      await prisma.mediaSource.updateMany({ where: { id: r.targetId }, data: { blockedByAdmin: true, isEnabled: false } });
      for (const live of manager.listLiveSessions().filter((x) => x.sourceId === r.targetId)) await manager.stopStream(live.id);
    }
  }
  if (input.disableProvider && r.targetType === 'SOURCE') {
    const s = await prisma.mediaSource.findUnique({ where: { id: r.targetId }, select: { addonProviderId: true } });
    if (s?.addonProviderId) await updateProvider(s.addonProviderId, { enabled: false });
  }
  await prisma.report.update({ where: { id: r.id }, data: { status: input.status, resolvedById: userId(req), resolvedAt: new Date() } });
  ok(res, { success: true });
}

export async function moderationQueue(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ kind: z.enum(['reviews', 'comments']).default('reviews'), status: z.enum(['VISIBLE', 'HIDDEN']).optional() }), req.query);
  if (q.kind === 'reviews') {
    const where: Prisma.ReviewWhereInput = q.status ? { status: q.status } : {};
    const [rows, total] = await Promise.all([
      prisma.review.findMany({ where, include: { user: { select: userSummarySelect }, media: { select: { id: true, title: true } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      prisma.review.count({ where }),
    ]);
    return ok(res, rows.map((r) => ({ id: r.id, kind: 'review', author: toUserSummary(r.user), media: r.media, title: r.title, body: r.body, status: r.status, createdAt: r.createdAt.toISOString() })), paginationMeta(q.page, q.pageSize, total));
  }
  const where: Prisma.CommentWhereInput = q.status ? { status: q.status } : {};
  const [rows, total] = await Promise.all([
    prisma.comment.findMany({ where, include: { user: { select: userSummarySelect }, review: { select: { id: true, media: { select: { id: true, title: true } } } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.comment.count({ where }),
  ]);
  ok(res, rows.map((c) => ({ id: c.id, kind: 'comment', author: toUserSummary(c.user), media: c.review.media, body: c.body, status: c.status, createdAt: c.createdAt.toISOString() })), paginationMeta(q.page, q.pageSize, total));
}

export async function moderate(req: Request, res: Response) {
  const { status } = parse(z.object({ status: z.enum(['VISIBLE', 'HIDDEN']) }), req.body);
  const kind = param(req, 'kind');
  const id = param(req, 'id');
  if (kind === 'reviews') await prisma.review.update({ where: { id }, data: { status } });
  else if (kind === 'comments') {
    const c = await prisma.comment.findUniqueOrThrow({ where: { id } });
    if (c.status !== status) {
      await prisma.$transaction([
        prisma.comment.update({ where: { id }, data: { status } }),
        prisma.review.update({ where: { id: c.reviewId }, data: { commentCount: { increment: status === 'HIDDEN' ? -1 : 1 } } }),
      ]);
    }
  } else throw notFound('Moderation target');
  ok(res, { success: true });
}

// Health
let ffmpegOk: boolean | null = null;
export async function healthReport(): Promise<HealthReport> {
  const checks: HealthReport['checks'] = {};
  try { await prisma.$queryRaw`SELECT 1`; checks.database = { ok: true }; } catch (e) { checks.database = { ok: false, detail: (e as Error).message.slice(0, 120) }; }
  if (ffmpegOk === null) ffmpegOk = spawnSync(config.FFMPEG_PATH, ['-version']).status === 0;
  checks.ffmpeg = { ok: ffmpegOk, detail: ffmpegOk ? undefined : 'ffmpeg not found; HLS transcoding unavailable' };
  try { await access(config.STORAGE_DIR, constants.W_OK); checks.storage = { ok: true }; } catch { checks.storage = { ok: false, detail: 'STORAGE_DIR is not writable' }; }
  checks.torrent = { ok: true, detail: config.TORRENT_ENABLED ? 'enabled' : 'disabled' };
  const p = providerStatus();
  checks.metadata = { ok: true, detail: `TMDB ${p.TMDB ? 'configured' : 'not configured'}, AniList ${p.ANILIST ? 'enabled' : 'disabled'}` };
  try {
    const addons = await prisma.addonProvider.findMany({ where: { enabled: true }, select: { health: true } });
    const down = addons.filter((a) => a.health === 'DOWN').length;
    checks.providers = { ok: down === 0, detail: `${addons.length} enabled add-on provider(s)${down ? `, ${down} down` : ''}` };
  } catch { /* reported by the database check */ }
  return { status: checks.database.ok ? 'ok' : 'degraded', uptimeSeconds: Math.round((Date.now() - startedAt) / 1000), version: config.APP_VERSION, checks };
}

export async function health(_req: Request, res: Response) {
  const r = await healthReport();
  res.status(r.status === 'ok' ? 200 : 503).json({ data: r });
}
