import path from 'node:path';
import { Readable } from 'node:stream';
import mime from 'mime-types';
import { Agent, fetch } from 'undici';
import type { MediaSource } from '@nexus/database';
import { searchCatalog } from './catalog.js';
import { checkOutboundUrl, guardedLookup } from './netguard.js';
import type { AuthorizationResult, ByteRange, MediaSourceProvider, ProviderSessionStatus, SourceMetadata, SourceSearchResult } from './types.js';

const MAX_REDIRECTS = 3;

export class HttpMediaProvider implements MediaSourceProvider {
  readonly kind = 'HTTP' as const;
  private sessions = new Map<string, { url: string; size: number; mimeType: string }>();
  private agent = new Agent({ connect: { lookup: guardedLookup() as never, timeout: 10_000 }, headersTimeout: 15_000, bodyTimeout: 60_000 });

  async search(query: string): Promise<SourceSearchResult[]> {
    return searchCatalog('HTTP', query);
  }

  async validateAuthorization(source: MediaSource): Promise<AuthorizationResult> {
    const check = await checkOutboundUrl(source.locator);
    return check.ok ? { ok: true } : { ok: false, reason: check.reason };
  }

  /** Requests a URL, re-validating every redirect hop against the SSRF policy. */
  private async request(url: string, init: { method: string; headers?: Record<string, string> }) {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const check = await checkOutboundUrl(current);
      if (!check.ok) throw new Error(`Source URL rejected: ${check.reason}`);
      const res = await fetch(current, { ...init, redirect: 'manual', dispatcher: this.agent });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel();
        current = new URL(res.headers.get('location')!, current).toString();
        continue;
      }
      return { res, finalUrl: current };
    }
    throw new Error('Too many redirects');
  }

  async getMetadata(source: MediaSource): Promise<SourceMetadata> {
    const { res, finalUrl } = await this.request(source.locator, { method: 'HEAD' });
    if (!res.ok) throw new Error(`Source responded with HTTP ${res.status}`);
    const size = Number(res.headers.get('content-length') ?? -1);
    const fileName = path.basename(new URL(finalUrl).pathname) || 'video';
    const mimeType = source.mimeType || res.headers.get('content-type')?.split(';')[0] || mime.lookup(fileName) || 'video/mp4';
    if (size <= 0) throw new Error('Source did not report a content length; byte-range streaming is not possible');
    if (res.headers.get('accept-ranges') !== 'bytes') throw new Error('Source does not support byte-range requests');
    return { fileName, size, mimeType };
  }

  async startSession(sessionId: string, source: MediaSource): Promise<SourceMetadata> {
    const meta = await this.getMetadata(source);
    this.sessions.set(sessionId, { url: source.locator, size: meta.size, mimeType: meta.mimeType });
    return meta;
  }

  getStatus(sessionId: string): ProviderSessionStatus {
    const s = this.sessions.get(sessionId);
    if (!s) return { status: 'STOPPED', progress: 0, peers: 0, downloadSpeed: 0, contiguousBytes: 0 };
    return { status: 'READY', progress: 1, peers: 0, downloadSpeed: 0, contiguousBytes: s.size };
  }

  async createReadStream(sessionId: string, range: ByteRange): Promise<Readable> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error('Session not found');
    const { res } = await this.request(s.url, { method: 'GET', headers: { range: `bytes=${range.start}-${range.end}` } });
    if (res.status !== 206 && !(res.status === 200 && range.start === 0)) throw new Error(`Upstream returned HTTP ${res.status} for a range request`);
    if (!res.body) throw new Error('Upstream returned no body');
    return Readable.fromWeb(res.body as never);
  }

  async stopSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async shutdown() {
    await this.agent.close();
  }
}
