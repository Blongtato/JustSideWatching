import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '@nexus/database';
import { streamStartSchema } from '@nexus/shared';
import { unauthorized } from '../lib/errors.js';
import { created, ok, param, parse, userId } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { parseRange } from '../lib/range.js';
import { sourcePublicSelect, toPlaybackSource } from '../services/media.js';
import { verifyAccessToken, verifyStreamToken } from '../services/tokens.js';
import * as manager from '../stream/manager.js';

export async function listSources(req: Request, res: Response) {
  const mediaId = typeof req.query.mediaId === 'string' ? req.query.mediaId : undefined;
  const episodeId = typeof req.query.episodeId === 'string' ? req.query.episodeId : undefined;
  const rows = await prisma.mediaSource.findMany({
    where: { isEnabled: true, addonProviderId: null, ...(mediaId ? { mediaId } : {}), episodeId: episodeId ?? (mediaId ? null : undefined) },
    select: sourcePublicSelect,
    take: 100,
  });
  ok(res, rows.map(toPlaybackSource));
}

export async function start(req: Request, res: Response) {
  const { sourceId } = parse(streamStartSchema, req.body);
  created(res, await manager.startStream(userId(req), sourceId));
}

export async function status(req: Request, res: Response) {
  ok(res, await manager.streamStatus(param(req, 'id'), userId(req), req.user?.role === 'ADMIN'));
}

export async function stop(req: Request, res: Response) {
  manager.getLiveSession(param(req, 'id'), userId(req), req.user?.role === 'ADMIN');
  await manager.stopStream(param(req, 'id'));
  ok(res, { stopped: true });
}

/** Authorizes media requests via a session-scoped stream token (query) or a Bearer access token. */
export function streamAuth(req: Request, _res: Response, next: NextFunction) {
  const token = typeof req.query.token === 'string' ? req.query.token : undefined;
  if (token) {
    const claims = verifyStreamToken(token);
    if (claims && claims.sid === param(req, 'id')) {
      req.user = { id: claims.sub, role: 'USER', username: '' };
      return next();
    }
  }
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const claims = verifyAccessToken(header.slice(7));
    if (claims) {
      req.user = { id: claims.sub, role: claims.role, username: claims.username };
      return next();
    }
  }
  next(unauthorized('A valid stream token is required'));
}

/** Serves the session's file with HTTP byte-range support (206 Partial Content). */
export async function file(req: Request, res: Response) {
  const s = manager.getLiveSession(param(req, 'id'), userId(req));
  if (s.plan.mode !== 'direct') return res.status(409).json({ error: { code: 'USE_HLS', message: 'This session streams via HLS' } });
  const range = parseRange(req.headers.range, s.size);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', s.mimeType);
  res.setHeader('Cache-Control', 'private, no-store');
  if (range.kind === 'unsatisfiable') {
    res.setHeader('Content-Range', `bytes */${s.size}`);
    return res.status(416).end();
  }
  const start = range.kind === 'partial' ? range.start : 0;
  const end = range.kind === 'partial' ? range.end : s.size - 1;
  if (range.kind === 'partial') {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${s.size}`);
  }
  res.setHeader('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') return res.end();
  const stream = await manager.readRange(s, start, end);
  req.on('close', () => stream.destroy());
  try {
    await pipeline(stream, res);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') logger.debug({ err }, 'Range stream ended early');
  }
}

export async function hls(req: Request, res: Response) {
  const s = manager.getLiveSession(param(req, 'id'), userId(req));
  const name = param(req, 'file');
  if (s.source.provider === 'HLS') {
    try {
      const out = await manager.readRemoteHls(s, name, String(req.query.token ?? ''), typeof req.headers.range === 'string' ? req.headers.range : undefined);
      if (!out) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown playlist entry' } });
      res.setHeader('Cache-Control', 'no-cache');
      if (out.kind === 'playlist') {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        return res.send(out.text);
      }
      res.status(out.status);
      for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
      req.on('close', () => out.stream.destroy());
      await pipeline(out.stream, res).catch(() => {});
      return;
    } catch (err) {
      const status = (err as { status?: number }).status ?? 502;
      logger.warn({ err: (err as Error).message }, 'Remote HLS request failed');
      if (res.headersSent) return res.end();
      return res.status(status).json({ error: { code: 'UPSTREAM_ERROR', message: (err as Error).message.replace(/https?:\/\/\S+/g, '[redacted]') } });
    }
  }
  const found = await manager.readHlsFile(s, name);
  if (!found) return res.status(404).json({ error: { code: 'NOT_READY', message: 'Segment not available yet' } });
  res.setHeader('Cache-Control', 'no-cache');
  if (name.endsWith('.m3u8')) {
    const token = String(req.query.token ?? '');
    const text = await readFile(found.path, 'utf8');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    return res.send(text.replace(/^(seg_\d{5}\.ts)$/gm, `$1?token=${encodeURIComponent(token)}`));
  }
  res.setHeader('Content-Type', 'video/mp2t');
  await pipeline(createReadStream(found.path), res).catch(() => {});
}

export async function subtitles(req: Request, res: Response) {
  const s = manager.getLiveSession(param(req, 'id'), userId(req));
  const vtt = await manager.readSubtitle(s, param(req, 'lang'));
  if (!vtt) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Subtitle track not found' } });
  res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
  res.send(vtt);
}
