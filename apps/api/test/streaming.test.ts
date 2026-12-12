import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@nexus/database';
import { config } from '../src/lib/config.js';
import { LocalMediaProvider, resolveInsideRoot } from '../src/providers/local.js';
import { HttpMediaProvider } from '../src/providers/http.js';
import { checkOutboundUrl, isPrivateAddress } from '../src/providers/netguard.js';
import { cleanupStreams, shutdownStreaming } from '../src/stream/manager.js';
import { auth, http, login, mediaId } from './helpers.js';

const draft = (provider: 'LOCAL' | 'HTTP' | 'TORRENT', locator: string) => ({ id: 'x', mediaId: 'm', episodeId: null, provider, label: 't', locator, filePath: null, mimeType: null, quality: null, license: 'CC0', subtitles: [], isEnabled: true, isDemo: false, createdById: null, createdAt: new Date(), updatedAt: new Date() });

afterAll(async () => { await shutdownStreaming(); });

describe('source authorization', () => {
  it('rejects path traversal and non-video files for local sources', async () => {
    const p = new LocalMediaProvider();
    expect((await p.validateAuthorization(draft('LOCAL', 'demo/nexus-sample-01.mp4') as never)).ok).toBe(true);
    for (const bad of ['../package.json', '/etc/passwd', 'demo/../../package.json', 'C:\\Windows\\win.ini', 'outside-secret.txt', 'demo/missing.mp4']) {
      expect((await p.validateAuthorization(draft('LOCAL', bad) as never)).ok, bad).toBe(false);
    }
    await expect(resolveInsideRoot(config.MEDIA_ROOT, '../../etc/passwd')).rejects.toThrow();
  });

  it('blocks SSRF for HTTP sources: scheme, allow-list and private addresses', async () => {
    expect((await checkOutboundUrl('file:///etc/passwd')).ok).toBe(false);
    expect((await checkOutboundUrl('http://evil.example.com/video.mp4')).ok).toBe(false);
    expect((await checkOutboundUrl('http://user:pw@media.example.org/v.mp4')).ok).toBe(false);
    // Allow-listed but resolves to a private address and isn't approved for private access.
    expect((await checkOutboundUrl('http://127.0.0.1:1/v.mp4', ['127.0.0.1'], [])).reason).toMatch(/private/);
    expect((await checkOutboundUrl('http://127.0.0.1:1/v.mp4')).ok).toBe(true);
    expect(isPrivateAddress('10.0.0.5')).toBe(true);
    expect(isPrivateAddress('169.254.169.254')).toBe(true);
    expect(isPrivateAddress('::ffff:192.168.1.1')).toBe(true);
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
    expect((await new HttpMediaProvider().validateAuthorization(draft('HTTP', 'http://169.254.169.254/latest/meta-data') as never)).ok).toBe(false);
  });

  it('only lets administrators configure sources, and validates them first', async () => {
    const user = await login('alex');
    const id = await mediaId('Midnight Ledger');
    const body = { mediaId: id, provider: 'LOCAL', label: 'x', locator: 'demo/nexus-sample-01.mp4', license: 'CC0' };
    expect((await http().post('/api/v1/admin/sources').set(auth(user.token)).send(body)).status).toBe(403);
    const admin = await login('admin', 'NexusAdmin123');
    const bad = await http().post('/api/v1/admin/sources').set(auth(admin.token)).send({ ...body, locator: '../../etc/passwd' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('SOURCE_REJECTED');
    const torrent = await http().post('/api/v1/admin/sources').set(auth(admin.token)).send({ ...body, provider: 'TORRENT', locator: 'magnet:?xt=urn:btih:nothex' });
    expect(torrent.status).toBe(400);
    const ok = await http().post('/api/v1/admin/sources').set(auth(admin.token)).send(body);
    expect(ok.status).toBe(201);
    expect((await http().get(`/api/v1/media/${id}`)).body.data.isPlayable).toBe(true);
  });

  it('refuses disabled sources', async () => {
    const admin = await login('admin', 'NexusAdmin123');
    const src = await prisma.mediaSource.findFirstOrThrow({ where: { provider: 'LOCAL', episodeId: null, locator: 'demo/nexus-sample-06.mp4' } });
    await http().patch(`/api/v1/admin/sources/${src.id}`).set(auth(admin.token)).send({ isEnabled: false });
    const user = await login('sam');
    expect((await http().post('/api/v1/stream').set(auth(user.token)).send({ sourceId: src.id })).status).toBe(404);
    await http().patch(`/api/v1/admin/sources/${src.id}`).set(auth(admin.token)).send({ isEnabled: true });
  });
});

describe('HTTP byte-range streaming', () => {
  it('serves 206 partial content, full responses, and 416 for invalid ranges', async () => {
    const user = await login('casey');
    const src = await prisma.mediaSource.findFirstOrThrow({ where: { locator: 'demo/nexus-sample-01.mp4', episodeId: null } });
    const start = await http().post('/api/v1/stream').set(auth(user.token)).send({ sourceId: src.id });
    expect(start.status).toBe(201);
    expect(start.body.data).toMatchObject({ status: 'READY', mode: 'direct', provider: 'LOCAL' });
    const url = start.body.data.playbackUrl as string;
    const size = (await http().head(url)).headers['content-length'];

    const partial = await http().get(url).set('Range', 'bytes=100-199').buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(partial.status).toBe(206);
    expect(partial.headers['content-range']).toBe(`bytes 100-199/${size}`);
    expect(partial.headers['accept-ranges']).toBe('bytes');
    expect((partial.body as Buffer).length).toBe(100);

    const suffix = await http().get(url).set('Range', 'bytes=-10');
    expect(suffix.status).toBe(206);
    expect(suffix.headers['content-length']).toBe('10');

    const full = await http().get(url);
    expect(full.status).toBe(200);
    expect(full.headers['content-length']).toBe(size);

    const invalid = await http().get(url).set('Range', `bytes=${Number(size) + 10}-`);
    expect(invalid.status).toBe(416);
    expect(invalid.headers['content-range']).toBe(`bytes */${size}`);

    // Subtitles are served as WebVTT through the session.
    const subs = start.body.data.subtitles;
    if (subs.length) expect((await http().get(subs[0].url)).text).toContain('WEBVTT');
  });

  it('requires a valid stream token scoped to the session', async () => {
    const a = await login('alex');
    const src = await prisma.mediaSource.findFirstOrThrow({ where: { locator: 'demo/nexus-sample-02.mp4', episodeId: null } });
    const s = await http().post('/api/v1/stream').set(auth(a.token)).send({ sourceId: src.id });
    const base = `/api/v1/stream/${s.body.data.id}/file`;
    expect((await http().get(base)).status).toBe(401);
    expect((await http().get(`${base}?token=forged`)).status).toBe(401);
    // Another user's access token cannot read this session.
    const b = await login('sam');
    expect((await http().get(base).set(auth(b.token))).status).toBe(403);
    expect((await http().get(`/api/v1/stream/${s.body.data.id}/status`).set(auth(b.token))).status).toBe(403);
  });
});

describe('streaming session cleanup', () => {
  it('stops sessions explicitly, removes HLS output, and marks them ended', async () => {
    const user = await login('jordan');
    const mkv = await prisma.mediaSource.findFirstOrThrow({ where: { locator: 'demo/nexus-sample-remux.mkv' } });
    const s = await http().post('/api/v1/stream').set(auth(user.token)).send({ sourceId: mkv.id });
    expect(s.body.data.mode).toBe('hls');
    const id = s.body.data.id as string;
    const dir = path.join(config.STORAGE_DIR, 'hls', id);
    await vi.waitFor(() => expect(existsSync(path.join(dir, 'index.m3u8'))).toBe(true), { timeout: 15_000, interval: 250 });
    const status = await http().get(`/api/v1/stream/${id}/status`).set(auth(user.token));
    expect(status.body.data.status).toBe('READY');
    expect(status.body.data.playbackUrl).toContain('/hls/index.m3u8');
    const playlist = await http().get(status.body.data.playbackUrl);
    expect(playlist.text).toContain('#EXTM3U');
    expect(playlist.text).toMatch(/seg_\d{5}\.ts\?token=/);

    expect((await http().delete(`/api/v1/stream/${id}`).set(auth(user.token))).status).toBe(200);
    expect(existsSync(dir)).toBe(false);
    const row = await prisma.streamingSession.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('STOPPED');
    expect(row.endedAt).not.toBeNull();
    expect((await http().get(`/api/v1/stream/${id}/status`).set(auth(user.token))).status).toBe(410);
  });

  it('expires idle sessions and removes orphaned cache files', async () => {
    const user = await login('riley');
    const src = await prisma.mediaSource.findFirstOrThrow({ where: { locator: 'demo/nexus-sample-03.mp4', episodeId: null } });
    const s = await http().post('/api/v1/stream').set(auth(user.token)).send({ sourceId: src.id });
    const { mkdirSync, writeFileSync, utimesSync } = await import('node:fs');
    const orphan = path.join(config.STORAGE_DIR, 'hls', 'orphan-session');
    mkdirSync(orphan, { recursive: true });
    writeFileSync(path.join(orphan, 'seg_00000.ts'), 'x');
    const old = new Date(Date.now() - 48 * 3600 * 1000);
    utimesSync(orphan, old, old);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    const r = await cleanupStreams();
    vi.useRealTimers();
    expect(r.expired).toBeGreaterThanOrEqual(1);
    expect(existsSync(orphan)).toBe(false);
    const row = await prisma.streamingSession.findUniqueOrThrow({ where: { id: s.body.data.id } });
    expect(row.status).toBe('EXPIRED');
  });

  it('enforces per-user session quotas by replacing the oldest stream', async () => {
    const user = await login('alex');
    const sources = await prisma.mediaSource.findMany({ where: { provider: 'LOCAL', episodeId: null, locator: { endsWith: '.mp4' } }, take: 5 });
    const ids: string[] = [];
    for (const src of sources) ids.push((await http().post('/api/v1/stream').set(auth(user.token)).send({ sourceId: src.id })).body.data.id);
    expect((await http().get(`/api/v1/stream/${ids[0]}/status`).set(auth(user.token))).status).toBe(410);
    expect((await http().get(`/api/v1/stream/${ids[ids.length - 1]}/status`).set(auth(user.token))).status).toBe(200);
  });
});
