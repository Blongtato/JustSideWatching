/**
 * Add-on provider system (Stremio add-on protocol): protocol helpers, the admin registry, catalog
 * discovery, on-demand import, source resolution with de-duplication, playback through the common
 * provider pipeline, and the security boundaries (SSRF, permissions, credentials, limits).
 *
 * Uses the bundled CC0 demo add-ons, served in-process on 127.0.0.1:18090 exactly as the demo-media
 * service serves them.
 */
import type { Server } from 'node:http';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@nexus/database';
import { createDemoAddonRouter } from '../src/addons/demo-addon.js';
import { config } from '../src/lib/config.js';
import { parseCharacteristics } from '../src/services/addons/characteristics.js';
import { checkAddonUrl, fetchAddonJson } from '../src/services/addons/client.js';
import { parseStremioId } from '../src/services/addons/ids.js';
import { manifestSchema, resourcePath, supportsResource } from '../src/services/addons/protocol.js';
import { classifyStream } from '../src/services/addons/streams.js';
import { shutdownStreaming } from '../src/stream/manager.js';
import { auth, http, login } from './helpers.js';

const BASE = 'http://127.0.0.1:18090';
const MAIN = `${BASE}/addon/manifest.json`;
const MIRROR = `${BASE}/addon-mirror/manifest.json`;
let server: Server;
const seenHeaders: Array<Record<string, unknown>> = [];

beforeAll(async () => {
  const app = express();
  app.use((req, _res, next) => { seenHeaders.push({ path: req.path, token: req.headers['x-provider-token'] }); next(); });
  app.get('/slow/manifest.json', (_req, res) => { setTimeout(() => res.json({}), 3000); });
  app.get('/huge/manifest.json', (_req, res) => { res.type('json').send(`{"pad":"${'x'.repeat(3 * 1024 * 1024)}"}`); });
  app.get('/bad/manifest.json', (_req, res) => { res.json({ id: '../../etc', name: 'x', version: '1', resources: [] }); });
  app.get('/redirect/manifest.json', (_req, res) => { res.redirect('http://169.254.169.254/latest/meta-data'); });
  const demoDir = path.join(config.MEDIA_ROOT, 'demo');
  app.use('/demo', express.static(demoDir, { acceptRanges: true }));
  app.use(await createDemoAddonRouter({ mediaBaseUrl: BASE, trackerUrl: 'http://127.0.0.1:1/announce', demoDir }));
  await new Promise<void>((r) => { server = app.listen(18090, '127.0.0.1', () => r()); });
});

afterAll(async () => {
  await shutdownStreaming();
  await new Promise<void>((r) => server?.close(() => r()));
});

const providerByUrl = async (url: string) => (await prisma.addonProvider.findUniqueOrThrow({ where: { manifestUrl: url } })).id;

describe('protocol helpers', () => {
  it('parses Stremio IDs (IMDb, TMDB, Kitsu, internal, add-on specific)', () => {
    expect(parseStremioId('tt0944947:1:2')).toEqual({ scheme: 'imdb', base: 'tt0944947', season: 1, episode: 2 });
    expect(parseStremioId('kitsu:1376:12')).toMatchObject({ scheme: 'kitsu', base: '1376', episode: 12 });
    expect(parseStremioId('tmdb:1399')).toMatchObject({ scheme: 'tmdb', base: '1399' });
    expect(parseStremioId('jsw:abc:2:3')).toMatchObject({ scheme: 'jsw', base: 'abc', season: 2, episode: 3 });
    expect(parseStremioId('jswdemo:paper-orbit')).toMatchObject({ scheme: 'other' });
  });

  it('builds resource paths with encoded extras and literal colons', () => {
    expect(resourcePath('stream', 'series', 'tt1:1:2')).toBe('/stream/series/tt1:1:2.json');
    expect(resourcePath('catalog', 'movie', 'top', { search: 'ice & fire', skip: 20 })).toBe('/catalog/movie/top/search=ice%20%26%20fire&skip=20.json');
    expect(resourcePath('meta', 'movie', '../../x')).toBe('/meta/movie/..%2F..%2Fx.json');
  });

  it('validates manifests and honours idPrefixes per resource', () => {
    const m = manifestSchema.parse({ id: 'a.b', version: '1.0.0', name: 'A', resources: ['catalog', { name: 'stream', types: ['movie'], idPrefixes: ['tt'] }], types: ['movie', 'series'], catalogs: [] });
    expect(supportsResource(m, 'stream', 'movie', 'tt123')).toBe(true);
    expect(supportsResource(m, 'stream', 'movie', 'kitsu:1')).toBe(false);
    expect(supportsResource(m, 'stream', 'series', 'tt123')).toBe(false);
    expect(manifestSchema.safeParse({ id: 'x y', version: '1', name: 'n', resources: ['meta'], types: [] }).success).toBe(false);
  });

  it('extracts stream characteristics from add-on text', () => {
    const c = parseCharacteristics(['Provider\n1080p HDR', 'Show.S01E01.x265.Dual-Audio\n💾 1.5 GB 👤 42\n🔊 ja, en · 💬 en, es 🇫🇷']);
    expect(c).toMatchObject({ resolution: '1080p', hdr: true, codec: 'HEVC', seeders: 42, variant: 'dual-audio' });
    expect(c.sizeBytes).toBe(Math.round(1.5 * 1024 ** 3));
    expect(c.audioLanguages).toEqual(expect.arrayContaining(['ja', 'en', 'fr']));
    expect(c.subtitleLanguages).toEqual(['en', 'es']);
    expect(parseCharacteristics(['4K Dub']).resolution).toBe('2160p');
    expect(parseCharacteristics(['4K Dub']).variant).toBe('dub');
  });

  it('classifies streams against provider permissions', () => {
    const perms = { catalog: true, meta: true, stream: true, subtitles: true, streamKinds: ['HTTP', 'HLS'] as Array<'HTTP' | 'HLS' | 'TORRENT'>, anyStreamHost: false, streamHosts: ['cdn.example.org'], adminOnly: false };
    expect(classifyStream({ url: 'https://cdn.example.org/a.mp4' }, perms)).toMatchObject({ ok: true, source: { kind: 'HTTP' } });
    expect(classifyStream({ url: 'https://cdn.example.org/a/master.m3u8' }, perms)).toMatchObject({ ok: true, source: { kind: 'HLS' } });
    expect(classifyStream({ url: 'https://evil.example.com/a.mp4' }, perms)).toMatchObject({ ok: false, reason: expect.stringMatching(/restricted host list/) });
    // Default: any public host is accepted (bad sources are reported by members instead).
    expect(classifyStream({ url: 'https://other.example.net/a.mp4' }, { ...perms, anyStreamHost: true })).toMatchObject({ ok: true });
    expect(classifyStream({ url: 'ftp://other.example.net/a.mp4' }, { ...perms, anyStreamHost: true }).ok).toBe(false);
    expect(classifyStream({ url: 'file:///etc/passwd' }, perms).ok).toBe(false);
    expect(classifyStream({ url: 'https://cdn.example.org/a.mp4', behaviorHints: { proxyHeaders: { request: { Cookie: 'x' } } } }, perms).ok).toBe(false);
    expect(classifyStream({ infoHash: 'a'.repeat(40) }, perms)).toMatchObject({ ok: false, reason: expect.stringMatching(/Torrent/) });
    expect(classifyStream({ infoHash: 'a'.repeat(40), fileIdx: 2, sources: ['tracker:udp://tracker.example:80', 'dht:x'] }, { ...perms, streamKinds: ['TORRENT'] }))
      .toMatchObject({ ok: true, source: { kind: 'TORRENT', filePath: '#2', locator: expect.stringContaining('tr=udp%3A%2F%2Ftracker.example') } });
    expect(classifyStream({ ytId: 'abc' }, perms).ok).toBe(false);
    expect(classifyStream({ externalUrl: 'https://paid.example.com/watch' }, perms).ok).toBe(false);
  });
});

describe('outbound request guard', () => {
  it('blocks metadata endpoints and private hosts that are not explicitly allowed', async () => {
    expect((await checkAddonUrl('http://169.254.169.254/manifest.json')).ok).toBe(false);
    expect((await checkAddonUrl('http://10.1.2.3/manifest.json')).ok).toBe(false);
    expect((await checkAddonUrl('file:///etc/passwd')).ok).toBe(false);
    expect((await checkAddonUrl(MAIN)).ok).toBe(true);
  });

  it('enforces timeouts, size limits and re-validates redirects', async () => {
    await expect(fetchAddonJson({ manifestUrl: `${BASE}/slow/manifest.json` }, '/manifest.json', { timeoutMs: 1000 })).rejects.toMatchObject({ code: 'TIMEOUT' });
    await expect(fetchAddonJson({ manifestUrl: `${BASE}/huge/manifest.json` }, '/manifest.json')).rejects.toMatchObject({ code: 'TOO_LARGE' });
    await expect(fetchAddonJson({ manifestUrl: `${BASE}/redirect/manifest.json` }, '/manifest.json')).rejects.toMatchObject({ code: 'BLOCKED' });
  });
});

describe('provider administration', () => {
  it('is restricted to administrators', async () => {
    const { token } = await login('alex');
    expect((await http().get('/api/v1/admin/providers').set(auth(token))).status).toBe(403);
    expect((await http().post('/api/v1/admin/providers').set(auth(token)).send({ manifestUrl: MAIN })).status).toBe(403);
  });

  it('lists the seeded demo providers without secrets', async () => {
    const { token } = await login('admin', 'NexusAdmin123');
    const res = await http().get('/api/v1/admin/providers').set(auth(token));
    expect(res.status).toBe(200);
    const names = res.body.data.map((p: { name: string }) => p.name);
    expect(names).toEqual(['JSW Demo Provider', 'JSW Demo Mirror']);
    expect(res.body.data[0].catalogs.length).toBeGreaterThan(3);
    expect(res.body.data[0]).not.toHaveProperty('manifest');
  });

  it('previews manifests and rejects invalid or unsafe ones', async () => {
    const { token } = await login('admin', 'NexusAdmin123');
    const ok = await http().post('/api/v1/admin/providers/preview').set(auth(token)).send({ manifestUrl: MAIN });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ addonId: 'org.justsidewatching.demo', alreadyInstalled: true, flags: { p2p: true } });
    expect(ok.body.data.resources).toEqual(['catalog', 'meta', 'stream', 'subtitles']);
    const bad = await http().post('/api/v1/admin/providers/preview').set(auth(token)).send({ manifestUrl: `${BASE}/bad/manifest.json` });
    expect(bad.status).toBe(422);
    expect(bad.body.error.message).toMatch(/Invalid manifest/);
    expect((await http().post('/api/v1/admin/providers/preview').set(auth(token)).send({ manifestUrl: 'http://169.254.169.254/manifest.json' })).status).toBe(422);
    expect((await http().post('/api/v1/admin/providers/preview').set(auth(token)).send({ manifestUrl: `${BASE}/addon/catalog.json` })).status).toBe(400);
  });

  it('installs with an authorization statement, stores credentials encrypted and never returns them', async () => {
    const { token } = await login('admin', 'NexusAdmin123');
    const mirror = await providerByUrl(MIRROR);
    expect((await http().delete(`/api/v1/admin/providers/${mirror}`).set(auth(token))).status).toBe(200);
    const missingAck = await http().post('/api/v1/admin/providers').set(auth(token)).send({ manifestUrl: MIRROR, license: 'CC0 demo content only' });
    expect(missingAck.status).toBe(400);
    const res = await http().post('/api/v1/admin/providers').set(auth(token)).send({
      manifestUrl: MIRROR, license: 'CC0 1.0 demo media generated by the project', acknowledgeAuthorization: true, enabled: true, priority: 20,
      permissions: { streamHosts: ['127.0.0.1'] }, credentials: { headers: { 'X-Provider-Token': 'super-secret-value' } },
    });
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toContain('super-secret-value');
    expect(res.body.data.credentials).toEqual({ pathConfig: false, headerNames: ['X-Provider-Token'] });
    expect(res.body.data.permissions.streamKinds).toEqual(['HTTP', 'HLS']);
    const row = await prisma.addonProvider.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row.credentials).toMatch(/^v1\./);
    expect(row.credentials).not.toContain('super-secret');
    // The connection test sends the header to the provider's own host.
    seenHeaders.length = 0;
    const test = await http().post(`/api/v1/admin/providers/${row.id}/test`).set(auth(token));
    expect(test.body.data).toMatchObject({ ok: true, health: 'HEALTHY' });
    expect(seenHeaders.some((h) => h.token === 'super-secret-value')).toBe(true);
    const dup = await http().post('/api/v1/admin/providers').set(auth(token)).send({ manifestUrl: `${MIRROR}?again=1`, license: 'CC0 1.0 demo media', acknowledgeAuthorization: true });
    expect(dup.status).toBe(409);
  });

  it('reorders providers and updates permissions', async () => {
    const { token } = await login('admin', 'NexusAdmin123');
    const [main, mirror] = [await providerByUrl(MAIN), await providerByUrl(MIRROR)];
    const res = await http().put('/api/v1/admin/providers/order').set(auth(token)).send({ ids: [mirror, main] });
    expect(res.body.data.map((p: { id: string }) => p.id)).toEqual([mirror, main]);
    await http().put('/api/v1/admin/providers/order').set(auth(token)).send({ ids: [main, mirror] });
    const upd = await http().patch(`/api/v1/admin/providers/${mirror}`).set(auth(token)).send({ settings: { timeoutMs: 5000 }, permissions: { adminOnly: false } });
    expect(upd.body.data.settings.timeoutMs).toBe(5000);
    expect((await http().patch(`/api/v1/admin/providers/${mirror}`).set(auth(token)).send({ permissions: { streamHosts: ['not a host!'] } })).status).toBe(400);
  });
});

describe('catalog discovery and import', () => {
  it('lists catalogs and browses, filters and searches them', async () => {
    const cats = await http().get('/api/v1/providers/catalogs');
    expect(cats.body.data.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['jsw-open-movies', 'jsw-seasonal-anime', 'jsw-coming-soon']));
    const main = await providerByUrl(MAIN);
    const browse = await http().get(`/api/v1/providers/catalogs/${main}`).query({ type: 'anime', catalogId: 'jsw-seasonal-anime', genre: 'Winter 2027' });
    expect(browse.body.data.items.map((m: { name: string }) => m.name)).toEqual(['Mecha Garden']);
    const search = await http().get('/api/v1/providers/search').query({ q: '氷' });
    expect(search.body.data[0]).toMatchObject({ name: 'Song of Ice', stremioId: 'jswdemo:koori-no-uta' });
    expect((await http().get(`/api/v1/providers/catalogs/${main}`).query({ type: 'movie', catalogId: 'jsw-coming-soon', search: 'x' })).status).toBe(400);
  });

  it('imports series with seasons, specials and per-episode ID mapping (idempotently)', async () => {
    const { token } = await login('alex');
    const main = await providerByUrl(MAIN);
    expect((await http().post('/api/v1/providers/import').send({ providerId: main, type: 'series', stremioId: 'jswdemo:tidepool-station' })).status).toBe(401);
    const a = await http().post('/api/v1/providers/import').set(auth(token)).send({ providerId: main, type: 'series', stremioId: 'jswdemo:tidepool-station' });
    expect(a.status).toBe(200);
    const b = await http().post('/api/v1/providers/import').set(auth(token)).send({ providerId: main, type: 'series', stremioId: 'jswdemo:tidepool-station' });
    expect(b.body.data).toEqual({ mediaId: a.body.data.mediaId, created: false });
    const detail = (await http().get(`/api/v1/media/${a.body.data.mediaId}`)).body.data;
    expect(detail).toMatchObject({ title: 'Tidepool Station', type: 'TV', status: 'AIRING' });
    expect(detail.seasons.map((s: { number: number; episodeCount: number }) => [s.number, s.episodeCount])).toEqual([[0, 1], [1, 3], [2, 3]]);
    const links = await prisma.addonMediaLink.count({ where: { mediaId: a.body.data.mediaId, episodeId: { not: null } } });
    expect(links).toBe(7);
    const browse = await http().get(`/api/v1/providers/catalogs/${main}`).query({ type: 'series', catalogId: 'jsw-open-series' });
    expect(browse.body.data.items[0].localId).toBe(a.body.data.mediaId);
  });

  it('keeps original-language and alternative titles searchable', async () => {
    const { token } = await login('alex');
    const main = await providerByUrl(MAIN);
    const r = await http().post('/api/v1/providers/import').set(auth(token)).send({ providerId: main, type: 'movie', stremioId: 'jswdemo:koori-no-uta' });
    const m = (await http().get(`/api/v1/media/${r.body.data.mediaId}`)).body.data;
    expect(m).toMatchObject({ originalTitle: '氷の歌', originalLanguage: 'ja' });
    expect(m.alternativeTitles).toContain('Kōri no Uta');
    const s = await http().get('/api/v1/search').query({ q: 'koori no uta' });
    expect(s.body.data.media.some((x: { id: string }) => x.id === r.body.data.mediaId)).toBe(true);
  });
});

describe('source resolution and playback', () => {
  let paperOrbit = '';
  beforeAll(async () => {
    const { token } = await login('alex');
    const main = await providerByUrl(MAIN);
    paperOrbit = (await http().post('/api/v1/providers/import').set(auth(token)).send({ providerId: main, type: 'movie', stremioId: 'jswdemo:paper-orbit' })).body.data.mediaId;
  });

  it('merges providers, de-duplicates identical sources and reports characteristics', async () => {
    const res = await http().get(`/api/v1/media/${paperOrbit}/sources`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.providersConfigured).toBe(true);
    expect(d.providers.map((p: { name: string; status: string }) => [p.name, p.status])).toEqual([['JSW Demo Provider', 'ok'], ['JSW Demo Mirror', 'ok']]);
    const http_ = d.sources.filter((s: { provider: string }) => s.provider === 'HTTP');
    expect(http_).toHaveLength(1); // the mirror returned the same URL
    expect(http_[0]).toMatchObject({ providerName: 'JSW Demo Provider', alsoFrom: ['JSW Demo Mirror'], resolution: '480p', audioLanguages: ['en'] });
    expect(http_[0].sizeBytes).toBeGreaterThan(1000);
    expect(http_[0].subtitles.map((t: { lang: string }) => t.lang)).toEqual(['en', 'es']);
    expect(d.sources.find((s: { provider: string }) => s.provider === 'HLS')).toMatchObject({ providerName: 'JSW Demo Mirror', availability: 'Adaptive stream (HLS)' });
    expect(JSON.stringify(d)).not.toContain('127.0.0.1');
  });

  it('plays an add-on HTTP source with byte ranges and remote subtitles, then persists progress', async () => {
    const { token } = await login('alex');
    const src = (await http().get(`/api/v1/media/${paperOrbit}/sources`)).body.data.sources.find((s: { provider: string }) => s.provider === 'HTTP');
    const started = await http().post('/api/v1/stream').set(auth(token)).send({ sourceId: src.id });
    expect(started.status).toBe(201);
    expect(started.body.data).toMatchObject({ status: 'READY', mode: 'direct' });
    const range = await http().get(started.body.data.playbackUrl).set('Range', 'bytes=100-199');
    expect(range.status).toBe(206);
    expect(Buffer.compare(range.body, readFileSync(path.join(config.MEDIA_ROOT, 'demo/nexus-sample-01.mp4')).subarray(100, 200))).toBe(0);
    const sub = await http().get(started.body.data.subtitles[0].url);
    expect(sub.text).toMatch(/^WEBVTT/);
    const save = await http().put('/api/v1/progress').set(auth(token)).send({ mediaId: paperOrbit, positionSeconds: 3, durationSeconds: 6 });
    expect(save.status).toBe(200);
    expect((await http().get(`/api/v1/progress/${paperOrbit}`).set(auth(token))).body.data[0]).toMatchObject({ positionSeconds: 3, durationSeconds: 6 });
  });

  it('handles concurrent starts of the same source without reporting a stopped session', async () => {
    const { token } = await login('riley');
    const src = (await http().get(`/api/v1/media/${paperOrbit}/sources`)).body.data.sources.find((s: { provider: string }) => s.provider === 'HTTP');
    const results = await Promise.all([0, 1].map(() => http().post('/api/v1/stream').set(auth(token)).send({ sourceId: src.id })));
    for (const r of results) expect(['STARTING', 'READY']).toContain(r.body.data.status);
    for (const r of results) {
      const st = await http().get(`/api/v1/stream/${r.body.data.id}/status`).set(auth(token));
      expect(st.body.data.status).toBe('READY');
    }
  });

  it('proxies remote HLS: rewritten playlist, no upstream URLs, segments served', async () => {
    const { token } = await login('alex');
    const src = (await http().get(`/api/v1/media/${paperOrbit}/sources`)).body.data.sources.find((s: { provider: string }) => s.provider === 'HLS');
    const started = await http().post('/api/v1/stream').set(auth(token)).send({ sourceId: src.id });
    expect(started.body.data).toMatchObject({ status: 'READY', mode: 'hls' });
    const playlist = await http().get(started.body.data.playbackUrl);
    expect(playlist.text).toMatch(/^#EXTM3U/);
    expect(playlist.text).not.toMatch(/127\.0\.0\.1|seg_000/);
    const first = playlist.text.split('\n').find((l: string) => l.startsWith('r'))!;
    const seg = await http().get(`${path.posix.dirname(started.body.data.playbackUrl.split('?')[0])}/${first}`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(seg.status).toBe(200);
    expect(seg.headers['content-type']).toBe('video/mp2t');
    expect((seg.body as Buffer)[0]).toBe(0x47); // MPEG-TS sync byte
  });

  it('re-authorizes add-on sources before playback', async () => {
    const admin = await login('admin', 'NexusAdmin123');
    const { token } = await login('alex');
    const mirror = await providerByUrl(MIRROR);
    const src = (await http().get(`/api/v1/media/${paperOrbit}/sources`)).body.data.sources.find((s: { provider: string }) => s.provider === 'HLS');
    // Host no longer approved → refused even though the row exists.
    await prisma.addonProvider.update({ where: { id: mirror }, data: { permissions: { anyStreamHost: false, streamHosts: ['cdn.example.org'], streamKinds: ['HTTP', 'HLS'] } } });
    const refused = await http().post('/api/v1/stream').set(auth(token)).send({ sourceId: src.id });
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toMatch(/no longer allowed/);
    // Disabling a provider hides and disables its sources.
    await http().patch(`/api/v1/admin/providers/${mirror}`).set(auth(admin.token)).send({ enabled: false, permissions: { anyStreamHost: true } });
    expect((await http().post('/api/v1/stream').set(auth(token)).send({ sourceId: src.id })).status).toBe(404);
    const after = (await http().get(`/api/v1/media/${paperOrbit}/sources`)).body.data;
    expect(after.sources.some((s: { provider: string }) => s.provider === 'HLS')).toBe(false);
    expect(after.providers.map((p: { name: string }) => p.name)).toEqual(['JSW Demo Provider']);
    await http().patch(`/api/v1/admin/providers/${mirror}`).set(auth(admin.token)).send({ enabled: true });
  });

  it('lets members report a source; an administrator block hides it and survives re-resolution', async () => {
    const admin = await login('admin', 'NexusAdmin123');
    const { token } = await login('jordan');
    const before = (await http().get(`/api/v1/media/${paperOrbit}/sources`)).body.data.sources;
    const target = before.find((s: { provider: string }) => s.provider === 'HTTP');
    const rep = await http().post('/api/v1/reports').set(auth(token)).send({ targetType: 'SOURCE', targetId: target.id, reason: 'Does not play', details: 'Stops at 0:03' });
    expect(rep.status).toBe(201);
    expect((await http().post('/api/v1/reports').set(auth(token)).send({ targetType: 'SOURCE', targetId: target.id, reason: 'Other' })).status).toBe(409);
    // Reporting alone changes nothing for viewers.
    expect((await http().get(`/api/v1/media/${paperOrbit}/sources`)).body.data.sources.some((s: { id: string }) => s.id === target.id)).toBe(true);
    const providers = (await http().get('/api/v1/admin/providers').set(auth(admin.token))).body.data;
    expect(providers.find((p: { name: string }) => p.name === 'JSW Demo Provider').openReports).toBe(1);
    const reports = (await http().get('/api/v1/admin/reports').set(auth(admin.token)).query({ status: 'OPEN' })).body.data;
    const mine = reports.find((r: { targetId: string }) => r.targetId === target.id);
    expect(mine.target).toMatchObject({ providerName: 'JSW Demo Provider', kind: 'HTTP', blocked: false });
    expect(mine.target.title).toContain('Paper Orbit');
    await http().patch(`/api/v1/admin/reports/${mine.id}`).set(auth(admin.token)).send({ status: 'RESOLVED', hideContent: true });
    const after = (await http().get(`/api/v1/media/${paperOrbit}/sources`).query({ refresh: '1' }).set(auth(token))).body.data.sources;
    expect(after.some((s: { id: string }) => s.id === target.id)).toBe(false);
    expect((await http().post('/api/v1/stream').set(auth(token)).send({ sourceId: target.id })).status).toBe(404);
    // Unblocking from the sources admin restores it.
    await http().patch(`/api/v1/admin/sources/${target.id}`).set(auth(admin.token)).send({ isEnabled: true });
    expect((await http().get(`/api/v1/media/${paperOrbit}/sources`)).body.data.sources.some((s: { id: string }) => s.id === target.id)).toBe(true);
  });

  it('shows titles without an authorized source as unavailable', async () => {
    const { token } = await login('alex');
    const main = await providerByUrl(MAIN);
    const r = await http().post('/api/v1/providers/import').set(auth(token)).send({ providerId: main, type: 'movie', stremioId: 'tt1254207' });
    const detail = (await http().get(`/api/v1/media/${r.body.data.mediaId}`)).body.data;
    expect(detail.externalIds).toEqual([{ provider: 'IMDB', externalId: 'tt1254207' }]);
    const res = (await http().get(`/api/v1/media/${r.body.data.mediaId}/sources`)).body.data;
    expect(res.sources).toEqual([]);
    expect(res.providersConfigured).toBe(true);
    expect(res.providers.every((p: { status: string }) => p.status === 'unsupported')).toBe(true);
  });

  it('resolves per-episode sources with sub/dub variants', async () => {
    const { token } = await login('alex');
    const main = await providerByUrl(MAIN);
    const r = await http().post('/api/v1/providers/import').set(auth(token)).send({ providerId: main, type: 'anime', stremioId: 'jswdemo:hoshizora-relay' });
    const m = (await http().get(`/api/v1/media/${r.body.data.mediaId}`)).body.data;
    expect(m.type).toBe('ANIME_SERIES');
    const s1 = m.seasons.find((s: { number: number }) => s.number === 1);
    const eps = (await http().get(`/api/v1/seasons/${s1.id}/episodes`)).body.data.episodes;
    const res = (await http().get(`/api/v1/media/${m.id}/sources`).query({ episodeId: eps[0].id })).body.data;
    expect(res.sources.map((s: { variant: string; audioLanguages: string[] }) => [s.variant, s.audioLanguages])).toEqual([['sub', ['ja']], ['dub', ['en']]]);
  });
});
