import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import mime from 'mime-types';
import parseTorrent from 'parse-torrent';
import type { MediaSource } from '@nexus/database';
import { config } from '../lib/config.js';
import { logger } from '../lib/logger.js';
import { searchCatalog } from './catalog.js';
import { resolveInsideRoot } from './local.js';
import { lookup } from 'node:dns/promises';
import { checkOutboundUrl, hostMatches, isPrivateAddress } from './netguard.js';
import type { AuthorizationResult, ByteRange, MediaSourceProvider, ProviderSessionStatus, SourceMetadata, SourceSearchResult } from './types.js';
import { VIDEO_EXTENSIONS } from './types.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type WTTorrent = any;
type WTFile = any;
type WTClient = any;

interface ActiveTorrent { torrent: WTTorrent; refs: Set<string>; dir: string; error?: string }
interface TorrentSession { infoHash: string; file: WTFile; startedAt: number }

const BUFFER_TARGET_BYTES = 4 * 1024 * 1024;

/**
 * Streams administrator-approved torrents (public domain / openly licensed / otherwise authorized).
 * - Sources can only be created by administrators; ordinary users can only start sessions for them.
 * - Web seeds and exact-source URLs are stripped unless they pass the HTTP allow-list (SSRF guard).
 * - Uploading is disabled unless TORRENT_SEED_ENABLED=true: peers are kept choked.
 * - Data lives under STORAGE_DIR/torrents/<infoHash> and is deleted when the last session ends.
 */
export class TorrentMediaProvider implements MediaSourceProvider {
  readonly kind = 'TORRENT' as const;
  private client: WTClient | null = null;
  private active = new Map<string, ActiveTorrent>();
  /** Torrents still being added, so concurrent starts share one attempt (and one data directory). */
  private pending = new Map<string, Promise<ActiveTorrent>>();
  private sessions = new Map<string, TorrentSession>();

  private async getClient(): Promise<WTClient> {
    if (!config.TORRENT_ENABLED) throw new Error('Torrent streaming is disabled on this server');
    if (!this.client) {
      const { default: WebTorrent } = await import('webtorrent');
      this.client = new WebTorrent({ dht: config.TORRENT_DHT_ENABLED, lsd: false, utp: false, natUpnp: false, natPmp: false, maxConns: 40 });
      this.client.on('error', (err: Error) => logger.error({ err }, 'WebTorrent client error'));
    }
    return this.client;
  }

  async search(query: string): Promise<SourceSearchResult[]> {
    return searchCatalog('TORRENT', query);
  }

  /** Parses a magnet URI or a .torrent file stored under MEDIA_ROOT (locator "file:relative/path.torrent"). */
  private async parse(source: MediaSource): Promise<any> {
    if (source.locator.startsWith('magnet:')) return parseTorrent(source.locator);
    if (source.locator.startsWith('file:')) {
      const file = await resolveInsideRoot(config.MEDIA_ROOT, source.locator.slice(5));
      if (!file.endsWith('.torrent')) throw new Error('Torrent files must have a .torrent extension');
      return parseTorrent(await readFile(file));
    }
    throw new Error('Torrent sources must be a magnet URI or file:<path>.torrent');
  }

  /** Removes web seeds / trackers that would make the server contact disallowed hosts. */
  private async sanitize(parsed: any): Promise<any> {
    const keepUrl = async (u: string) => (await checkOutboundUrl(u)).ok;
    const urlList: string[] = [];
    for (const u of parsed.urlList ?? []) if (await keepUrl(u)) urlList.push(u);
    const announce: string[] = [];
    for (const a of [...(parsed.announce ?? []), ...config.TORRENT_EXTRA_TRACKERS]) {
      try {
        const url = new URL(a);
        if (!['udp:', 'http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) continue;
        const lookupHost = url.hostname;
        if (url.protocol === 'udp:') {
          // UDP trackers: block literal private IPs unless explicitly allowed.
          const addrs = await lookup(lookupHost, { all: true }).catch(() => []);
          if (!addrs.length) continue;
          if (!hostMatches(lookupHost, config.HTTP_SOURCE_ALLOW_PRIVATE_HOSTS) && addrs.some((x) => isPrivateAddress(x.address))) continue;
        } else {
          const httpUrl = a.replace(/^ws/, 'http');
          // Public trackers are fine; private addresses only when explicitly allowed.
          const check = await checkOutboundUrl(httpUrl, [new URL(httpUrl).hostname], config.HTTP_SOURCE_ALLOW_PRIVATE_HOSTS);
          if (!check.ok) continue;
        }
        announce.push(a);
      } catch { /* skip invalid tracker */ }
    }
    const out = { ...parsed, urlList, announce: [...new Set(announce)] };
    // Drop exact-source / acceptable-source URLs entirely (keys must be absent, not undefined).
    delete out.xs;
    delete out.as;
    return out;
  }

  async validateAuthorization(source: MediaSource): Promise<AuthorizationResult> {
    if (!config.TORRENT_ENABLED) return { ok: false, reason: 'Torrent streaming is disabled' };
    try {
      const parsed = await this.parse(source);
      if (!/^[a-f0-9]{40}$/i.test(parsed.infoHash ?? '')) return { ok: false, reason: 'Invalid info hash' };
      if (!source.license || source.license.length < 2) return { ok: false, reason: 'Torrent sources must declare a license' };
      if (parsed.length && parsed.length > config.TORRENT_MAX_SIZE_MB * 1024 * 1024) return { ok: false, reason: 'Torrent exceeds TORRENT_MAX_SIZE_MB' };
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
  }

  private pickFile(torrent: WTTorrent, wanted: string | null): WTFile {
    const files: WTFile[] = torrent.files;
    for (const f of files) {
      // Validate torrent-supplied paths: no absolute paths or traversal segments.
      if (path.isAbsolute(f.path) || f.path.split(/[\\/]/).includes('..')) throw new Error('Torrent contains unsafe file paths');
    }
    if (wanted) {
      // "#<n>" selects the n-th file (Stremio fileIdx); otherwise match by path or name.
      const idx = /^#(\d+)$/.exec(wanted);
      const match = idx ? files[Number(idx[1])] : files.find((f) => f.path === wanted || f.name === wanted);
      if (!match) throw new Error('Configured file was not found in the torrent');
      if (!VIDEO_EXTENSIONS.has(path.extname(match.name).toLowerCase())) throw new Error('Configured file is not a video');
      return match;
    }
    const videos = files.filter((f) => VIDEO_EXTENSIONS.has(path.extname(f.name).toLowerCase()));
    if (!videos.length) throw new Error('Torrent contains no playable video files');
    return videos.sort((a, b) => b.length - a.length)[0];
  }

  private disableUploads(torrent: WTTorrent) {
    if (config.TORRENT_SEED_ENABLED) return;
    const choke = (wire: any) => {
      try { wire.choke(); } catch { /* ignore */ }
      wire.unchoke = () => {}; // never grant upload slots
    };
    torrent.wires?.forEach(choke);
    torrent.on('wire', choke);
  }

  private async addTorrent(source: MediaSource): Promise<ActiveTorrent> {
    const client = await this.getClient();
    const parsed = await this.sanitize(await this.parse(source));
    const existing = this.active.get(parsed.infoHash) ?? this.pending.get(parsed.infoHash);
    if (existing) return existing;
    const adding = this.openTorrent(client, parsed).finally(() => this.pending.delete(parsed.infoHash));
    this.pending.set(parsed.infoHash, adding);
    return adding;
  }

  private async openTorrent(client: WTClient, parsed: any): Promise<ActiveTorrent> {
    const dir = path.join(config.STORAGE_DIR, 'torrents', parsed.infoHash);
    await mkdir(dir, { recursive: true });
    let torrent: WTTorrent;
    try {
      torrent = client.add(parsed, { path: dir, deselect: true, uploads: config.TORRENT_SEED_ENABLED ? 4 : false, maxWebConns: 4 });
      this.disableUploads(torrent);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out fetching torrent metadata — no reachable peers')), config.TORRENT_METADATA_TIMEOUT_SECONDS * 1000);
        torrent.once('error', (err: Error) => { clearTimeout(timer); reject(err); });
        const onMeta = () => { clearTimeout(timer); resolve(); };
        if (torrent.metadata) onMeta(); else torrent.once('metadata', onMeta);
      });
      if (torrent.length > config.TORRENT_MAX_SIZE_MB * 1024 * 1024) throw new Error('Torrent exceeds TORRENT_MAX_SIZE_MB');
    } catch (err) {
      await this.discard(torrent, dir);
      throw err;
    }
    torrent.on('error', (err: Error) => {
      logger.warn({ infoHash: parsed.infoHash, err: err.message }, 'Torrent error');
      entry.error = err.message;
    });
    torrent.on('warning', (err: Error) => logger.debug({ infoHash: parsed.infoHash, err: err.message }, 'Torrent warning'));
    const entry: ActiveTorrent = { torrent, refs: new Set<string>(), dir };
    this.active.set(parsed.infoHash, entry);
    return entry;
  }

  /** Destroys a torrent and deletes its data directory. */
  private async discard(torrent: WTTorrent | undefined, dir: string) {
    // WebTorrent never calls back when the torrent is already destroyed (e.g. after an error).
    if (torrent && !torrent.destroyed) await new Promise<void>((resolve) => torrent.destroy({ destroyStore: true }, () => resolve()));
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  async getMetadata(source: MediaSource): Promise<SourceMetadata> {
    const at = await this.addTorrent(source);
    const file = this.pickFile(at.torrent, source.filePath);
    const meta = { fileName: file.name, size: file.length, mimeType: source.mimeType || mime.lookup(file.name) || 'application/octet-stream', files: at.torrent.files.map((f: WTFile) => ({ path: f.path, size: f.length })) };
    if (!at.refs.size) await this.release(at.torrent.infoHash);
    return meta;
  }

  async startSession(sessionId: string, source: MediaSource): Promise<SourceMetadata> {
    const at = await this.addTorrent(source);
    const file = this.pickFile(at.torrent, source.filePath);
    file.select();
    at.refs.add(sessionId);
    this.sessions.set(sessionId, { infoHash: at.torrent.infoHash, file, startedAt: Date.now() });
    return { fileName: file.name, size: file.length, mimeType: source.mimeType || mime.lookup(file.name) || 'application/octet-stream' };
  }

  private contiguousBytes(torrent: WTTorrent, file: WTFile): number {
    const pl = torrent.pieceLength;
    const startPiece = Math.floor(file.offset / pl);
    const endPiece = Math.floor((file.offset + file.length - 1) / pl);
    let p = startPiece;
    while (p <= endPiece && torrent.bitfield.get(p)) p++;
    if (p > endPiece) return file.length;
    return Math.max(0, p * pl - file.offset);
  }

  getStatus(sessionId: string): ProviderSessionStatus {
    const s = this.sessions.get(sessionId);
    const at = s && this.active.get(s.infoHash);
    if (!s || !at) return { status: 'STOPPED', progress: 0, peers: 0, downloadSpeed: 0, contiguousBytes: 0 };
    if (at.error || at.torrent.destroyed) return { status: 'ERROR', progress: 0, peers: 0, downloadSpeed: 0, contiguousBytes: 0, message: 'The torrent could not be streamed' };
    const t = at.torrent;
    const contiguous = this.contiguousBytes(t, s.file);
    const ready = contiguous >= Math.min(BUFFER_TARGET_BYTES, s.file.length);
    let message: string | undefined;
    if (!ready && t.numPeers === 0) message = 'Waiting for peers';
    else if (!ready) message = 'Buffering';
    return { status: ready ? 'READY' : 'BUFFERING', progress: s.file.progress ?? 0, peers: t.numPeers, downloadSpeed: Math.round(t.downloadSpeed), contiguousBytes: contiguous, message };
  }

  async createReadStream(sessionId: string, range: ByteRange): Promise<Readable> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error('Session not found');
    // WebTorrent prioritizes the pieces covering an active read stream ("critical" pieces).
    return Readable.from(s.file[Symbol.asyncIterator]({ start: range.start, end: range.end }));
  }

  private async release(infoHash: string) {
    const at = this.active.get(infoHash);
    if (!at || at.refs.size) return;
    this.active.delete(infoHash);
    await this.discard(at.torrent, at.dir);
  }

  async stopSession(sessionId: string): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    this.sessions.delete(sessionId);
    const at = this.active.get(s.infoHash);
    at?.refs.delete(sessionId);
    await this.release(s.infoHash);
  }

  activeInfoHashes(): string[] {
    return [...this.active.keys(), ...this.pending.keys()];
  }

  async shutdown() {
    for (const id of [...this.sessions.keys()]) await this.stopSession(id);
    if (this.client) await new Promise<void>((r) => this.client.destroy(() => r()));
    this.client = null;
  }
}
