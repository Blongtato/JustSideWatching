/**
 * Remote HLS sources (an .m3u8 playlist on an approved host).
 *
 * The browser never contacts the remote host: playlists are fetched server-side through the SSRF
 * guard, every URI inside them is replaced by an opaque, session-scoped reference ("r<n>"), and
 * segments are proxied. Encrypted playlists (EXT-X-KEY with a method other than NONE) are refused:
 * Just Side Watching does not handle DRM or encrypted media.
 */
import { Readable } from 'node:stream';
import type { MediaSource } from '@nexus/database';
import { checkOutboundUrl } from './netguard.js';
import { guardedRequest, hostsFor } from './http.js';
import type { AuthorizationResult, ByteRange, MediaSourceProvider, ProviderSessionStatus, SourceMetadata, SourceSearchResult } from './types.js';

const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const MAX_REFS = 100_000;
const SEGMENT_TYPES = /^(video\/(mp2t|mp4|iso\.segment|webm)|audio\/(aac|mp4|mpeg)|application\/(octet-stream|mp4)|text\/vtt)/i;

interface HlsSession { url: string; hosts: string[]; refs: string[]; index: Map<string, number> }

export class HlsError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

async function readText(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PLAYLIST_BYTES) { await reader.cancel(); throw new HlsError('Playlist is too large'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function assertPlayablePlaylist(text: string) {
  if (!text.trimStart().startsWith('#EXTM3U')) throw new HlsError('The source did not return an HLS playlist');
  for (const line of text.split(/\r?\n/)) {
    if (/^#EXT-X-(SESSION-)?KEY:/i.test(line)) {
      const method = /METHOD=([A-Z0-9-]+)/i.exec(line)?.[1]?.toUpperCase();
      if (method && method !== 'NONE') throw new HlsError('Encrypted or DRM-protected HLS streams are not supported', 415);
    }
  }
}

export class HlsMediaProvider implements MediaSourceProvider {
  readonly kind = 'HLS' as const;
  private sessions = new Map<string, HlsSession>();

  async search(): Promise<SourceSearchResult[]> {
    return [];
  }

  async validateAuthorization(source: MediaSource): Promise<AuthorizationResult> {
    const check = await checkOutboundUrl(source.locator, hostsFor(source));
    return check.ok ? { ok: true } : { ok: false, reason: check.reason };
  }

  private async fetchPlaylist(url: string, hosts: string[]): Promise<{ text: string; finalUrl: string }> {
    const { res, finalUrl } = await guardedRequest(url, { method: 'GET', headers: { accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*' }, signal: AbortSignal.timeout(15_000) }, hosts);
    if (!res.ok) { await res.body?.cancel(); throw new HlsError(`Playlist request failed with HTTP ${res.status}`); }
    const text = await readText(res.body as ReadableStream<Uint8Array> | null);
    assertPlayablePlaylist(text);
    return { text, finalUrl };
  }

  async getMetadata(source: MediaSource): Promise<SourceMetadata> {
    await this.fetchPlaylist(source.locator, hostsFor(source));
    return { fileName: 'index.m3u8', size: 0, mimeType: 'application/x-mpegURL' };
  }

  async startSession(sessionId: string, source: MediaSource): Promise<SourceMetadata> {
    const meta = await this.getMetadata(source);
    this.sessions.set(sessionId, { url: source.locator, hosts: hostsFor(source), refs: [], index: new Map() });
    return meta;
  }

  getStatus(sessionId: string): ProviderSessionStatus {
    return this.sessions.has(sessionId)
      ? { status: 'READY', progress: 1, peers: 0, downloadSpeed: 0, contiguousBytes: 0 }
      : { status: 'STOPPED', progress: 0, peers: 0, downloadSpeed: 0, contiguousBytes: 0 };
  }

  async createReadStream(_sessionId: string, _range: ByteRange): Promise<Readable> {
    throw new Error('HLS sources are served playlist by playlist');
  }

  async stopSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  private ref(s: HlsSession, absolute: string): number {
    const known = s.index.get(absolute);
    if (known !== undefined) return known;
    if (s.refs.length >= MAX_REFS) throw new HlsError('Playlist references too many URIs');
    s.refs.push(absolute);
    s.index.set(absolute, s.refs.length - 1);
    return s.refs.length - 1;
  }

  /** Rewrites every URI in a playlist into a local reference. Playlists get ".m3u8" so the player requests them as such. */
  private rewrite(s: HlsSession, text: string, baseUrl: string, suffix: string): string {
    const lines = text.split(/\r?\n/);
    let nextIsPlaylist = false;
    const local = (uri: string, playlist: boolean) => {
      const abs = new URL(uri, baseUrl);
      if (abs.protocol !== 'http:' && abs.protocol !== 'https:') throw new HlsError('Playlist contains an unsupported URI scheme');
      const n = this.ref(s, abs.toString());
      return `r${n}${playlist || /\.m3u8$/i.test(abs.pathname) ? '.m3u8' : ''}${suffix}`;
    };
    return lines.map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) {
        nextIsPlaylist = /^#EXT-X-STREAM-INF/i.test(t);
        const isPlaylistTag = /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF)/i.test(t);
        return line.replace(/URI="([^"]+)"/gi, (_m, uri: string) => `URI="${local(uri, isPlaylistTag)}"`);
      }
      const out = local(t, nextIsPlaylist);
      nextIsPlaylist = false;
      return out;
    }).join('\n');
  }

  /** Returns a rewritten playlist: "index" is the source's root playlist, a number is a nested reference. */
  async playlist(sessionId: string, ref: 'index' | number, querySuffix: string): Promise<string> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new HlsError('Session not found', 404);
    const url = ref === 'index' ? s.url : s.refs[ref];
    if (!url) throw new HlsError('Unknown playlist', 404);
    const { text, finalUrl } = await this.fetchPlaylist(url, s.hosts);
    return this.rewrite(s, text, finalUrl, querySuffix);
  }

  /** Proxies a media segment (or init segment / subtitle chunk) referenced by a rewritten playlist. */
  async segment(sessionId: string, ref: number, range?: string): Promise<{ stream: Readable; status: number; headers: Record<string, string> }> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new HlsError('Session not found', 404);
    const url = s.refs[ref];
    if (!url) throw new HlsError('Unknown segment', 404);
    const { res } = await guardedRequest(url, { method: 'GET', headers: range ? { range } : {}, signal: AbortSignal.timeout(30_000) }, s.hosts);
    if (!res.ok || !res.body) { await res.body?.cancel(); throw new HlsError(`Segment request failed with HTTP ${res.status}`); }
    const type = res.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream';
    const headers: Record<string, string> = { 'content-type': SEGMENT_TYPES.test(type) ? type : 'application/octet-stream' };
    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const v = res.headers.get(h);
      if (v) headers[h] = v;
    }
    return { stream: Readable.fromWeb(res.body as never), status: res.status, headers };
  }
}
