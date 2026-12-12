import type { Request, Response } from 'express';
import { z } from 'zod';
import { libraryQuerySchema, libraryUpsertSchema, paginationSchema, progressUpdateSchema } from '@nexus/shared';
import { ok, paginationMeta, param, parse, userId } from '../lib/http.js';
import * as lib from '../services/library.js';
import { getUserMediaState } from '../services/media.js';
import { assertCanView } from '../services/social.js';

export async function list(req: Request, res: Response) {
  const q = parse(libraryQuerySchema, req.query);
  const { items, total } = await lib.listLibrary(userId(req), q);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}

/** A user's library as seen by someone else; enforces libraryVisibility server-side. */
export async function listForUser(req: Request, res: Response) {
  const owner = await assertCanView(param(req, 'username'), req.user, 'libraryVisibility');
  const q = parse(libraryQuerySchema, req.query);
  const { items, total } = await lib.listLibrary(owner.id, q);
  ok(res, items.map((i) => ({ ...i, notes: owner.id === req.user?.id ? i.notes : '' })), paginationMeta(q.page, q.pageSize, total));
}

export async function upsert(req: Request, res: Response) {
  const input = parse(libraryUpsertSchema, req.body);
  await lib.upsertLibraryEntry(userId(req), param(req, 'mediaId'), input);
  ok(res, await getUserMediaState(userId(req), param(req, 'mediaId')));
}

export async function remove(req: Request, res: Response) {
  await lib.removeLibraryEntry(userId(req), param(req, 'mediaId'));
  ok(res, await getUserMediaState(userId(req), param(req, 'mediaId')));
}

export async function favorite(req: Request, res: Response) {
  await lib.setFavorite(userId(req), param(req, 'mediaId'), req.method === 'PUT');
  ok(res, await getUserMediaState(userId(req), param(req, 'mediaId')));
}

export async function watchlist(req: Request, res: Response) {
  const q = parse(libraryQuerySchema, { ...req.query, watchlist: 'true' });
  const { items, total } = await lib.listLibrary(userId(req), { ...q, watchlist: true, sort: q.sort === 'updated' ? 'added' : q.sort });
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}

export async function addToWatchlist(req: Request, res: Response) {
  const { mediaId } = parse(z.object({ mediaId: z.string().uuid() }), req.body);
  await lib.upsertLibraryEntry(userId(req), mediaId, { onWatchlist: true });
  ok(res, await getUserMediaState(userId(req), mediaId));
}

export async function removeFromWatchlist(req: Request, res: Response) {
  await lib.upsertLibraryEntry(userId(req), param(req, 'mediaId'), { onWatchlist: false });
  ok(res, await getUserMediaState(userId(req), param(req, 'mediaId')));
}

export async function saveProgress(req: Request, res: Response) {
  ok(res, await lib.saveProgress(userId(req), parse(progressUpdateSchema, req.body)));
}

/** Accepts sendBeacon() payloads (text/plain) when the player closes. */
export async function saveProgressBeacon(req: Request, res: Response) {
  const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  await lib.saveProgress(userId(req), parse(progressUpdateSchema, body));
  res.status(204).end();
}

export async function getProgress(req: Request, res: Response) {
  ok(res, await lib.getProgress(userId(req), param(req, 'mediaId')));
}

export async function continueWatching(req: Request, res: Response) {
  ok(res, await lib.continueWatching(userId(req)));
}

export async function history(req: Request, res: Response) {
  const q = parse(paginationSchema, req.query);
  const { items, total } = await lib.listHistory(userId(req), q.page, q.pageSize);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}

export async function deleteHistory(req: Request, res: Response) {
  await lib.deleteHistoryItem(userId(req), param(req, 'id'));
  ok(res, { success: true });
}

export async function clearHistory(req: Request, res: Response) {
  await lib.clearHistory(userId(req));
  ok(res, { success: true });
}

export async function stats(req: Request, res: Response) {
  ok(res, await lib.computeStats(userId(req)));
}
