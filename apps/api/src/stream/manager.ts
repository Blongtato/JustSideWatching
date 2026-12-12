import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { prisma, type MediaSource } from '@nexus/database';
import type { SourceProvider, StreamSessionDTO, StreamStatus } from '@nexus/shared';
import { config } from '../lib/config.js';
import { AppError, forbidden, notFound, tooMany, unavailable } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { guardedRequest, HttpMediaProvider } from '../providers/http.js';
import { HlsMediaProvider } from '../providers/hls.js';
import { authorizeAddonSource, type SubtitleTrack } from '../services/addons/streams.js';
import { LocalMediaProvider, resolveInsideRoot } from '../providers/local.js';
import { TorrentMediaProvider } from '../providers/torrent.js';
import type { MediaSourceProvider } from '../providers/types.js';
import { signStreamToken } from '../services/tokens.js';
import { planPlayback, probe, startHls, type PlaybackPlan } from './ffmpeg.js';

export const providers: Record<SourceProvider, MediaSourceProvider> = {
  LOCAL: new LocalMediaProvider(),
  HTTP: new HttpMediaProvider(),
  TORRENT: new TorrentMediaProvider(),
  HLS: new HlsMediaProvider(),
};

interface LiveSession {
  id: string;
  userId: string;
  source: MediaSource;
  provider: MediaSourceProvider;
  size: number;
  mimeType: string;
  fileName: string;
  plan: PlaybackPlan;
  durationSeconds: number | null;
  hlsDir?: string;
  ffmpeg?: ChildProcess;
  hlsDone?: boolean;
  hlsError?: string;
  status: StreamStatus;
  /** Set once provider.startSession() resolved; before that the provider has no state for this id. */
  providerReady?: boolean;
  error?: string;
  lastAccess: number;
  startedAt: number;
}

const live = new Map<string, LiveSession>();
const hlsRoot = () => path.join(config.STORAGE_DIR, 'hls');

function sanitizeError(err: unknown): string {
  // Never leak paths, URLs or magnet links to clients.
  const msg = (err as Error)?.message ?? 'Unknown error';
  return msg.replace(/(magnet:\?\S+|https?:\/\/\S+|\/[\w./-]{3,})/g, '[redacted]').slice(0, 200);
}

export async function startStream(userId: string, sourceId: string): Promise<StreamSessionDTO> {
  const row = await prisma.mediaSource.findUnique({ where: { id: sourceId } });
  if (!row || !row.isEnabled) throw notFound('Playback source');
  // Add-on sources are re-authorized against the provider's current permissions before anything is fetched.
  const addonAuth = await authorizeAddonSource(row, userId);
  if (!addonAuth.ok) {
    logger.warn({ sourceId, reason: addonAuth.reason }, 'Add-on source failed authorization');
    throw new AppError(422, 'SOURCE_UNAVAILABLE', `This source is not available: ${addonAuth.reason}`);
  }
  const source = addonAuth.source;
  const provider = providers[source.provider];

  // Reuse an existing live session for the same user + source (e.g. page reload).
  for (const s of live.values()) {
    if (s.userId === userId && s.source.id === sourceId && s.status !== 'ERROR') {
      s.lastAccess = Date.now();
      return toDTO(s);
    }
  }

  // Quotas: one viewer's new stream replaces their oldest when they hit the per-user cap.
  const mine = [...live.values()].filter((s) => s.userId === userId).sort((a, b) => a.startedAt - b.startedAt);
  while (mine.length >= config.STREAM_MAX_SESSIONS_PER_USER) await stopStream(mine.shift()!.id, 'STOPPED');
  if (live.size >= config.STREAM_MAX_CONCURRENT_SESSIONS) throw tooMany('The server is at its streaming capacity. Please try again in a few minutes.');

  const auth = await provider.validateAuthorization(source);
  if (!auth.ok) {
    logger.warn({ sourceId, reason: auth.reason }, 'Source failed authorization');
    throw new AppError(422, 'SOURCE_UNAVAILABLE', `This source is not available: ${sanitizeError(new Error(auth.reason))}`);
  }

  const db = await prisma.streamingSession.create({ data: { userId, sourceId, status: 'STARTING' } });
  const session: LiveSession = {
    id: db.id, userId, source, provider, size: 0, mimeType: 'video/mp4', fileName: '', plan: { mode: 'direct' }, durationSeconds: null,
    status: 'STARTING', lastAccess: Date.now(), startedAt: Date.now(),
  };
  live.set(db.id, session);
  try {
    const meta = await provider.startSession(db.id, source);
    Object.assign(session, { size: meta.size, mimeType: meta.mimeType, fileName: meta.fileName });
    session.providerReady = true;
    if (provider instanceof HlsMediaProvider) {
      session.plan = { mode: 'hls', videoCopy: true, audioCopy: true, remote: true };
      session.status = refreshStatus(session);
      await persist(session);
      logger.info({ sessionId: db.id, provider: source.provider, mode: 'hls-proxy' }, 'Streaming session started');
      return toDTO(session);
    }
    const localPath = provider instanceof LocalMediaProvider ? provider.filePath(db.id) : null;
    const probeInput = localPath ?? (await provider.createReadStream(db.id, { start: 0, end: Math.min(meta.size, 16 * 1024 * 1024) - 1 }));
    const info = await probe(probeInput).catch((err) => {
      logger.warn({ err: sanitizeError(err) }, 'Probe failed; assuming direct playback');
      return null;
    });
    session.durationSeconds = info?.durationSeconds ?? null;
    session.plan = info ? planPlayback(info, meta.fileName) : { mode: 'direct' };
    if (session.plan.mode === 'hls') {
      if (!config.HLS_ENABLED) throw new AppError(415, 'UNSUPPORTED_FORMAT', 'This video format needs transcoding, which is disabled on this server');
      session.hlsDir = path.join(hlsRoot(), db.id);
      const input = localPath ?? (await provider.createReadStream(db.id, { start: 0, end: meta.size - 1 }));
      session.ffmpeg = await startHls(input, session.hlsDir, session.plan);
      session.ffmpeg.on('close', (code) => {
        session.hlsDone = true;
        if (code && code !== 255 && session.status !== 'STOPPED') {
          session.hlsError = 'Transcoding failed';
        }
      });
    }
    session.status = refreshStatus(session);
    await persist(session);
    logger.info({ sessionId: db.id, provider: source.provider, mode: session.plan.mode }, 'Streaming session started');
    return toDTO(session);
  } catch (err) {
    session.status = 'ERROR';
    session.error = sanitizeError(err);
    await persist(session);
    await stopStream(db.id, 'ERROR');
    if (err instanceof AppError) throw err;
    throw unavailable(`Could not start playback: ${session.error}`, 'STREAM_START_FAILED');
  }
}

function refreshStatus(s: LiveSession): StreamStatus {
  if (s.status === 'STOPPED' || s.status === 'EXPIRED' || s.status === 'ERROR') return s.status;
  // A concurrent request (e.g. a page reload) can see the session before the provider has state for it.
  if (!s.providerReady) return 'STARTING';
  if (s.hlsError) { s.error = s.hlsError; return 'ERROR'; }
  const ps = s.provider.getStatus(s.id);
  if (ps.status === 'STOPPED') return 'STOPPED';
  if (ps.status === 'ERROR') { s.error = ps.message ?? 'Playback source failed'; return 'ERROR'; }
  if (s.plan.mode === 'hls' && !s.plan.remote) {
    const playlist = path.join(s.hlsDir!, 'index.m3u8');
    return existsSync(playlist) ? 'READY' : 'BUFFERING';
  }
  return ps.status;
}

async function hlsSegmentsReady(s: LiveSession): Promise<number> {
  try {
    const text = await readFile(path.join(s.hlsDir!, 'index.m3u8'), 'utf8');
    return text.split('\n').filter((l) => l.startsWith('#EXTINF')).reduce((sum, l) => sum + parseFloat(l.slice(8)), 0);
  } catch {
    return 0;
  }
}

async function toDTOAsync(s: LiveSession): Promise<StreamSessionDTO> {
  const dto = toDTO(s);
  if (s.plan.mode === 'hls' && !s.plan.remote) dto.bufferedSeconds = await hlsSegmentsReady(s);
  return dto;
}

function toDTO(s: LiveSession): StreamSessionDTO {
  s.status = refreshStatus(s);
  const ps = s.provider.getStatus(s.id);
  const token = signStreamToken(s.userId, s.id);
  const base = `/api/v1/stream/${s.id}`;
  const subs = Array.isArray(s.source.subtitles) ? (s.source.subtitles as unknown as SubtitleTrack[]) : [];
  // Direct streams can start while buffering (range reads wait for data); HLS needs a playlist first.
  const playable = s.status === 'READY' || (s.status === 'BUFFERING' && s.plan.mode === 'direct');
  return {
    id: s.id,
    sourceId: s.source.id,
    provider: s.source.provider,
    status: s.status,
    mode: s.plan.mode,
    playbackUrl: playable ? (s.plan.mode === 'hls' ? `${base}/hls/index.m3u8?token=${token}` : `${base}/file?token=${token}`) : null,
    mimeType: s.plan.mode === 'hls' ? 'application/x-mpegURL' : s.mimeType,
    progress: ps.progress,
    peers: ps.peers,
    downloadSpeed: ps.downloadSpeed,
    bufferedSeconds: s.durationSeconds && s.size ? Math.round((ps.contiguousBytes / s.size) * s.durationSeconds) : null,
    message: s.error ?? ps.message ?? null,
    subtitles: subs.map((t) => ({ lang: t.lang, label: t.label, url: `${base}/subtitles/${encodeURIComponent(t.id ?? t.lang)}?token=${token}` })),
  };
}

async function persist(s: LiveSession) {
  const ps = s.provider.getStatus(s.id);
  await prisma.streamingSession.update({
    where: { id: s.id },
    data: { status: s.status, mode: s.plan.mode, progress: ps.progress, peers: ps.peers, downloadSpeed: ps.downloadSpeed, error: s.error ?? null, lastAccessAt: new Date(s.lastAccess), ...(['STOPPED', 'EXPIRED', 'ERROR'].includes(s.status) ? { endedAt: new Date() } : {}) },
  }).catch(() => {});
}

export function getLiveSession(id: string, userId: string, isAdmin = false): LiveSession {
  const s = live.get(id);
  if (!s) throw new AppError(410, 'SESSION_ENDED', 'This streaming session has ended. Start playback again.');
  if (s.userId !== userId && !isAdmin) throw forbidden();
  s.lastAccess = Date.now();
  return s;
}

export async function streamStatus(id: string, userId: string, isAdmin = false): Promise<StreamSessionDTO> {
  const s = getLiveSession(id, userId, isAdmin);
  const dto = await toDTOAsync(s);
  return dto;
}

export async function stopStream(id: string, finalStatus: StreamStatus = 'STOPPED') {
  const s = live.get(id);
  if (!s) {
    await prisma.streamingSession.updateMany({ where: { id, endedAt: null }, data: { status: finalStatus, endedAt: new Date() } });
    return;
  }
  live.delete(id);
  if (s.status !== 'ERROR') s.status = finalStatus;
  s.ffmpeg?.kill('SIGKILL');
  await s.provider.stopSession(id).catch((err) => logger.warn({ err }, 'Provider stop failed'));
  if (s.hlsDir) await rm(s.hlsDir, { recursive: true, force: true }).catch(() => {});
  await persist(s);
  logger.info({ sessionId: id, status: s.status }, 'Streaming session ended');
}

export async function readRange(s: LiveSession, start: number, end: number) {
  return s.provider.createReadStream(s.id, { start, end });
}

export async function readHlsFile(s: LiveSession, name: string): Promise<{ path: string } | null> {
  if (s.plan.mode !== 'hls' || !s.hlsDir) return null;
  if (!/^(index\.m3u8|seg_\d{5}\.ts)$/.test(name)) return null;
  const p = path.join(s.hlsDir, name);
  return existsSync(p) ? { path: p } : null;
}

const srtToVtt = (text: string) => 'WEBVTT\n\n' + text.replace(/\r/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');

export async function readSubtitle(s: LiveSession, key: string): Promise<string | null> {
  const subs = Array.isArray(s.source.subtitles) ? (s.source.subtitles as unknown as SubtitleTrack[]) : [];
  const track = subs.find((t) => (t.id ?? t.lang) === key) ?? subs.find((t) => t.lang === key);
  if (!track) return null;
  if (track.url) {
    // Remote subtitles from an add-on: fetched through the SSRF guard, size-capped, never redirected to the browser.
    const hosts = [...config.HTTP_SOURCE_ALLOWED_HOSTS, ...(track.hosts ?? s.source.allowedHosts ?? [])];
    const { res } = await guardedRequest(track.url, { method: 'GET', signal: AbortSignal.timeout(10_000) }, hosts);
    if (!res.ok) { await res.body?.cancel(); return null; }
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > 2 * 1024 * 1024) { await res.body?.cancel(); return null; }
    const text = (await res.text()).slice(0, 2 * 1024 * 1024);
    return text.trimStart().startsWith('WEBVTT') ? text : srtToVtt(text);
  }
  if (!track.path) return null;
  const file = await resolveInsideRoot(config.MEDIA_ROOT, track.path);
  const text = await readFile(file, 'utf8');
  if (file.endsWith('.srt')) return srtToVtt(text);
  return text;
}

/** Remote HLS: rewritten playlists and proxied segments. name is "index.m3u8", "r<n>.m3u8" or "r<n>". */
export async function readRemoteHls(s: LiveSession, name: string, token: string, range?: string) {
  if (!(s.provider instanceof HlsMediaProvider) || s.plan.mode !== 'hls') return null;
  const suffix = `?token=${encodeURIComponent(token)}`;
  if (name === 'index.m3u8') return { kind: 'playlist' as const, text: await s.provider.playlist(s.id, 'index', suffix) };
  const m = /^r(\d{1,6})(\.m3u8)?$/.exec(name);
  if (!m) return null;
  if (m[2]) return { kind: 'playlist' as const, text: await s.provider.playlist(s.id, Number(m[1]), suffix) };
  return { kind: 'segment' as const, ...(await s.provider.segment(s.id, Number(m[1]), range)) };
}

export function listLiveSessions() {
  return [...live.values()].map((s) => {
    const ps = s.provider.getStatus(s.id);
    return {
      id: s.id, userId: s.userId, sourceId: s.source.id, sourceLabel: s.source.label, provider: s.source.provider, status: refreshStatus(s), mode: s.plan.mode,
      progress: ps.progress, peers: ps.peers, downloadSpeed: ps.downloadSpeed, startedAt: new Date(s.startedAt).toISOString(), lastAccessAt: new Date(s.lastAccess).toISOString(),
    };
  });
}

// ─────────────── Housekeeping ───────────────

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else total += (await stat(p).catch(() => ({ size: 0 }))).size;
  }
  return total;
}

export async function storageUsage() {
  const [hls, torrents] = await Promise.all([dirSize(hlsRoot()), dirSize(path.join(config.STORAGE_DIR, 'torrents'))]);
  return { hlsBytes: hls, torrentBytes: torrents, totalBytes: hls + torrents, limitBytes: config.STORAGE_LIMIT_MB * 1024 * 1024 };
}

/** Expires idle sessions and removes cache directories not owned by a live session. */
export async function cleanupStreams(opts: { all?: boolean } = {}) {
  const idleMs = config.STREAM_IDLE_TIMEOUT_MINUTES * 60 * 1000;
  let expired = 0;
  for (const s of [...live.values()]) {
    if (Date.now() - s.lastAccess > idleMs) {
      await stopStream(s.id, 'EXPIRED');
      expired++;
    } else await persist(s);
  }
  let removed = 0;
  const torrentProvider = providers.TORRENT as TorrentMediaProvider;
  const activeHashes = new Set(torrentProvider.activeInfoHashes());
  for (const [dir, owned] of [[hlsRoot(), (n: string) => live.has(n)], [path.join(config.STORAGE_DIR, 'torrents'), (n: string) => activeHashes.has(n)]] as const) {
    let entries: string[] = [];
    try { entries = await readdir(dir); } catch { continue; }
    for (const name of entries) {
      if (owned(name)) continue;
      const p = path.join(dir, name);
      const st = await stat(p).catch(() => null);
      const old = !st || Date.now() - st.mtimeMs > config.CACHE_RETENTION_HOURS * 3600 * 1000;
      if (opts.all || old || !st) {
        await rm(p, { recursive: true, force: true }).catch(() => {});
        removed++;
      }
    }
  }
  // Enforce the storage cap by stopping the oldest idle sessions.
  const usage = await storageUsage();
  if (usage.totalBytes > usage.limitBytes) {
    const oldest = [...live.values()].sort((a, b) => a.lastAccess - b.lastAccess);
    for (const s of oldest) {
      if ((await storageUsage()).totalBytes <= usage.limitBytes) break;
      await stopStream(s.id, 'EXPIRED');
      expired++;
    }
  }
  await prisma.streamingSession.updateMany({ where: { endedAt: null, id: { notIn: [...live.keys()] } }, data: { status: 'EXPIRED', endedAt: new Date() } });
  return { expired, removed };
}

export async function initStreaming() {
  await mkdir(hlsRoot(), { recursive: true });
  await mkdir(path.join(config.STORAGE_DIR, 'torrents'), { recursive: true });
  await mkdir(config.MEDIA_ROOT, { recursive: true });
  // Sessions from a previous process cannot be resumed.
  await prisma.streamingSession.updateMany({ where: { endedAt: null }, data: { status: 'EXPIRED', endedAt: new Date() } });
  await cleanupStreams({ all: true });
}

export async function shutdownStreaming() {
  for (const id of [...live.keys()]) await stopStream(id, 'STOPPED');
  for (const p of Object.values(providers)) await p.shutdown?.();
}
