/**
 * Demonstrates the TorrentMediaProvider streaming authorized (CC0) test media from a local swarm:
 * an in-process tracker + seeder, and the provider downloading with piece prioritization for
 * a mid-file byte range, then cleaning up its temporary files.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import createTorrent from 'create-torrent';
import { config } from '../src/lib/config.js';
import { TorrentMediaProvider } from '../src/providers/torrent.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const PORT = 18_000 + Math.floor(Math.random() * 1000);
let tracker: any;
let seeder: any;
const file = () => path.join(config.MEDIA_ROOT, 'demo/torrent/nexus-open-demo.mp4');
const torrentPath = () => path.join(config.MEDIA_ROOT, 'test-swarm.torrent');

beforeAll(async () => {
  const { Server } = await import('bittorrent-tracker');
  tracker = new Server({ udp: false, ws: false, http: true, stats: false });
  await new Promise<void>((r) => tracker.listen(PORT, '127.0.0.1', () => r()));
  const announce = `http://127.0.0.1:${PORT}/announce`;
  const buf: Buffer = await new Promise((resolve, reject) => createTorrent(file(), { name: 'nexus-open-demo.mp4', announceList: [[announce]], pieceLength: 16 * 1024 }, (e: Error, t: Buffer) => (e ? reject(e) : resolve(t))));
  const { writeFileSync } = await import('node:fs');
  writeFileSync(torrentPath(), buf);
  const { default: WebTorrent } = await import('webtorrent');
  seeder = new WebTorrent({ dht: false, lsd: false, utp: false, natUpnp: false, natPmp: false });
  await new Promise<void>((r) => seeder.add(buf, { path: path.dirname(file()), announce: [announce] }, () => r()));
});

afterAll(async () => {
  await new Promise<void>((r) => seeder?.destroy(() => r()));
  await new Promise<void>((r) => tracker?.close(() => r()));
});

describe('TorrentMediaProvider', () => {
  const source = () => ({ id: 's', mediaId: 'm', episodeId: null, provider: 'TORRENT', label: 'test', locator: 'file:test-swarm.torrent', filePath: 'nexus-open-demo.mp4', mimeType: null, quality: null, license: 'CC0 1.0', subtitles: [], isEnabled: true, isDemo: true, createdById: null, createdAt: new Date(), updatedAt: new Date() }) as never;

  it('validates torrent sources', async () => {
    const p = new TorrentMediaProvider();
    expect((await p.validateAuthorization(source())).ok).toBe(true);
    expect((await p.validateAuthorization({ ...(source() as object), locator: 'https://example.com/x.torrent' } as never)).ok).toBe(false);
    expect((await p.validateAuthorization({ ...(source() as object), locator: 'file:../../secret.torrent' } as never)).ok).toBe(false);
    expect((await p.validateAuthorization({ ...(source() as object), license: '' } as never)).ok).toBe(false);
  });

  it('streams a byte range from the swarm and cleans up temporary files', async () => {
    const p = new TorrentMediaProvider();
    const meta = await p.startSession('t1', source());
    expect(meta.fileName).toBe('nexus-open-demo.mp4');
    expect(meta.size).toBe(readFileSync(file()).length);
    const start = Math.floor(meta.size / 2);
    const stream = await p.createReadStream('t1', { start, end: start + 32_767 });
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(Buffer.from(c));
    const got = Buffer.concat(chunks);
    expect(got.equals(readFileSync(file()).subarray(start, start + 32_768))).toBe(true);
    const st = p.getStatus('t1');
    expect(st.peers).toBeGreaterThanOrEqual(1);
    expect(st.progress).toBeGreaterThan(0);
    const dir = path.join(config.STORAGE_DIR, 'torrents');
    const hashDirs = p.activeInfoHashes().map((h) => path.join(dir, h));
    expect(hashDirs.every((d) => existsSync(d))).toBe(true);
    await p.stopSession('t1');
    expect(p.getStatus('t1').status).toBe('STOPPED');
    expect(hashDirs.some((d) => existsSync(d))).toBe(false);
    await p.shutdown();
  }, 60_000);

  it('removes the data directory when no peers are found, and shares one attempt between concurrent starts', async () => {
    const p = new TorrentMediaProvider();
    const infoHash = 'a'.repeat(40);
    const dir = path.join(config.STORAGE_DIR, 'torrents', infoHash);
    const unreachable = { ...(source() as object), locator: `magnet:?xt=urn:btih:${infoHash}`, filePath: null } as never;
    const timeout = config.TORRENT_METADATA_TIMEOUT_SECONDS;
    config.TORRENT_METADATA_TIMEOUT_SECONDS = 1;
    try {
      const starts = Promise.allSettled([p.startSession('t2', unreachable), p.startSession('t3', unreachable)]);
      await expect.poll(() => existsSync(dir)).toBe(true);
      expect(p.activeInfoHashes()).toEqual([infoHash]);
      for (const r of await starts) expect(r).toMatchObject({ status: 'rejected', reason: { message: expect.stringContaining('no reachable peers') } });
      expect(existsSync(dir)).toBe(false);
      expect(p.activeInfoHashes()).toEqual([]);
      // A failed attempt does not stop the same torrent from being tried again.
      await expect(p.startSession('t4', unreachable)).rejects.toThrow('no reachable peers');
      expect(existsSync(dir)).toBe(false);
    } finally {
      config.TORRENT_METADATA_TIMEOUT_SECONDS = timeout;
      await p.shutdown();
    }
  });
});
