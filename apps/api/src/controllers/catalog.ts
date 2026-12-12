import type { Request, Response } from 'express';
import { z } from 'zod';
import { catalogQuerySchema, paginationSchema, ratingSchema } from '@nexus/shared';
import { renderArt, type ArtKind } from '../lib/art.js';
import { notFound } from '../lib/errors.js';
import { ok, paginationMeta, param, parse, userId } from '../lib/http.js';
import { buildHome } from '../services/home.js';
import { setRating } from '../services/library.js';
import * as media from '../services/media.js';
import { listReviews, searchUsers } from '../services/social.js';

export async function home(req: Request, res: Response) {
  ok(res, await buildHome(req.user?.id));
}

export async function list(req: Request, res: Response) {
  const q = parse(catalogQuerySchema, req.query);
  const { items, total } = await media.queryCatalog(q);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}

export async function detail(req: Request, res: Response) {
  ok(res, await media.getMediaDetail(param(req, 'id'), req.user?.id));
}

export async function similar(req: Request, res: Response) {
  ok(res, await media.similarTitles(param(req, 'id')));
}

export async function friends(req: Request, res: Response) {
  ok(res, req.user ? await media.friendsWhoWatched(param(req, 'id'), req.user.id) : []);
}

export async function reviews(req: Request, res: Response) {
  const q = parse(paginationSchema.extend({ sort: z.enum(['recent', 'popular']).default('recent') }), req.query);
  const { items, total } = await listReviews({ mediaId: param(req, 'id') }, req.user, q.page, q.pageSize, q.sort);
  ok(res, items, paginationMeta(q.page, q.pageSize, total));
}

export async function rate(req: Request, res: Response) {
  const { score } = parse(ratingSchema, req.body);
  await setRating(userId(req), param(req, 'id'), score);
  ok(res, { score });
}

export async function unrate(req: Request, res: Response) {
  await setRating(userId(req), param(req, 'id'), null);
  ok(res, { score: null });
}

export async function genres(_req: Request, res: Response) {
  ok(res, await media.listGenres());
}

export async function languages(_req: Request, res: Response) {
  ok(res, await media.listLanguages());
}

/** Global search across titles and users. */
export async function search(req: Request, res: Response) {
  const q = parse(catalogQuerySchema.extend({ scope: z.enum(['all', 'media', 'users']).default('all') }), req.query);
  const text = q.q ?? '';
  const [mediaResult, users] = await Promise.all([
    q.scope === 'users' ? Promise.resolve({ items: [], total: 0 }) : media.queryCatalog(q),
    q.scope === 'media' || !text.trim() ? Promise.resolve({ items: [], total: 0 }) : searchUsers(text, req.user, 1, q.scope === 'users' ? q.pageSize : 6),
  ]);
  ok(res, { media: mediaResult.items, users: users.items, mediaTotal: mediaResult.total, userTotal: users.total }, paginationMeta(q.page, q.pageSize, mediaResult.total));
}

/** Lightweight suggestions for the debounced search box. */
export async function suggest(req: Request, res: Response) {
  const { q } = parse(z.object({ q: z.string().trim().max(120).default('') }), req.query);
  if (!q) return ok(res, { media: [], users: [] });
  const [m, u] = await Promise.all([
    media.queryCatalog({ q, page: 1, pageSize: 6 }),
    searchUsers(q, req.user, 1, 3),
  ]);
  ok(res, { media: m.items, users: u.items });
}

export async function season(req: Request, res: Response) {
  ok(res, await media.getSeasonEpisodes(param(req, 'id'), req.user?.id));
}

export async function episode(req: Request, res: Response) {
  ok(res, await media.getEpisodeContext(param(req, 'id')));
}

export function art(req: Request, res: Response) {
  const kind = param(req, 'kind') as ArtKind;
  if (!['poster', 'backdrop', 'thumb', 'avatar', 'banner'].includes(kind)) throw notFound('Artwork');
  const seed = param(req, 'seed').replace(/\.svg$/, '').slice(0, 100);
  const title = typeof req.query.title === 'string' ? req.query.title.slice(0, 80) : '';
  const hue = req.query.hue !== undefined ? Number(req.query.hue) % 360 : undefined;
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.send(renderArt(kind, seed, title, Number.isFinite(hue) ? hue : undefined));
}
