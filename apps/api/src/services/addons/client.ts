/**
 * Outbound HTTP client for add-on providers.
 *
 * Security model (see documentation/PROVIDERS.md):
 *  - http(s) only, no credentials in URLs, host must pass PROVIDER_ALLOWED_HOSTS (when set);
 *  - every resolved address must be public unless the host is in PROVIDER_ALLOW_PRIVATE_HOSTS,
 *    checked before the request and again at connect time (DNS-rebinding safe);
 *  - redirects are followed manually (max 3) and re-validated; credentials are never forwarded
 *    to a different host;
 *  - hard timeout and response-size cap; only JSON is parsed; errors never echo the URL.
 */
import { Agent, fetch } from 'undici';
import { config } from '../../lib/config.js';
import { checkOutboundUrl, guardedLookup } from '../../providers/netguard.js';
import type { AddonCredentials } from './secrets.js';

export type AddonErrorCode = 'BLOCKED' | 'TIMEOUT' | 'HTTP' | 'TOO_LARGE' | 'INVALID' | 'NETWORK';

export class AddonRequestError extends Error {
  constructor(public code: AddonErrorCode, message: string, public status?: number) {
    super(message);
  }
}

const MAX_REDIRECTS = 3;
let agent: Agent | null = null;
const getAgent = () =>
  (agent ??= new Agent({ connect: { lookup: guardedLookup(config.PROVIDER_ALLOW_PRIVATE_HOSTS) as never, timeout: 10_000 }, headersTimeout: 30_000, bodyTimeout: 30_000 }));

export async function closeAddonClient() {
  await agent?.close().catch(() => {});
  agent = null;
}

/** Validates an add-on URL against the provider host policy. */
export async function checkAddonUrl(raw: string) {
  let host: string;
  try { host = new URL(raw).hostname.replace(/^\[|\]$/g, ''); } catch { return { ok: false as const, reason: 'Invalid URL' }; }
  const allowed = config.PROVIDER_ALLOWED_HOSTS.length ? config.PROVIDER_ALLOWED_HOSTS : [host];
  const check = await checkOutboundUrl(raw, allowed, config.PROVIDER_ALLOW_PRIVATE_HOSTS);
  if (!check.ok) {
    const reason = (check.reason ?? 'blocked').replace('HTTP_SOURCE_ALLOWED_HOSTS', 'PROVIDER_ALLOWED_HOSTS');
    return { ok: false as const, reason };
  }
  return { ok: true as const };
}

/** Base URL for resource requests: the manifest URL without /manifest.json, plus an optional config segment. */
export function transportBase(manifestUrl: string, pathConfig?: string): string {
  const u = new URL(manifestUrl);
  u.search = '';
  u.hash = '';
  let base = u.toString().replace(/\/manifest\.json$/, '');
  if (pathConfig) base += `/${pathConfig}`;
  return base;
}

export interface AddonTarget {
  manifestUrl: string;
  credentials?: AddonCredentials | null;
}

export interface AddonResponse {
  data: unknown;
  latencyMs: number;
  /** cacheMaxAge from the response body (seconds), if the add-on sent one. */
  cacheMaxAge: number | null;
}

async function readLimited(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new AddonRequestError('TOO_LARGE', `Response exceeded ${Math.round(maxBytes / 1024)} KB`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * GETs `path` (e.g. "/manifest.json" or "/stream/movie/tt123.json") from an add-on and parses JSON.
 * The manifest is always fetched from the public manifest URL; resources use the configured base.
 */
export async function fetchAddonJson(target: AddonTarget, path: string, opts: { timeoutMs?: number; maxBytes?: number } = {}): Promise<AddonResponse> {
  const creds = target.credentials ?? null;
  const base = path === '/manifest.json' && !creds?.pathConfig ? transportBase(target.manifestUrl) : transportBase(target.manifestUrl, creds?.pathConfig);
  const firstUrl = base + path;
  const originHost = new URL(firstUrl).host;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const maxBytes = opts.maxBytes ?? config.PROVIDER_MAX_RESPONSE_KB * 1024;
  const started = Date.now();
  const signal = AbortSignal.timeout(timeoutMs);

  let current = firstUrl;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const check = await checkAddonUrl(current);
      if (!check.ok) throw new AddonRequestError('BLOCKED', `Request blocked: ${check.reason}`);
      const sameHost = new URL(current).host === originHost;
      const headers: Record<string, string> = { accept: 'application/json', 'user-agent': `JustSideWatching/${config.APP_VERSION}` };
      if (sameHost && creds?.headers) Object.assign(headers, creds.headers);
      const res = await fetch(current, { method: 'GET', headers, redirect: 'manual', signal, dispatcher: getAgent() });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel().catch(() => {});
        current = new URL(res.headers.get('location')!, current).toString();
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new AddonRequestError('HTTP', `Provider responded with HTTP ${res.status}`, res.status);
      }
      const declared = Number(res.headers.get('content-length') ?? 0);
      if (declared > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new AddonRequestError('TOO_LARGE', `Response exceeded ${Math.round(maxBytes / 1024)} KB`);
      }
      const text = await readLimited(res.body as ReadableStream<Uint8Array> | null, maxBytes);
      let data: unknown;
      try { data = JSON.parse(text); } catch { throw new AddonRequestError('INVALID', 'Provider returned a response that is not valid JSON'); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AddonRequestError('INVALID', 'Provider returned an unexpected JSON shape');
      const cma = (data as { cacheMaxAge?: unknown }).cacheMaxAge;
      return { data, latencyMs: Date.now() - started, cacheMaxAge: typeof cma === 'number' && cma >= 0 ? cma : null };
    }
    throw new AddonRequestError('NETWORK', 'Too many redirects');
  } catch (err) {
    if (err instanceof AddonRequestError) throw err;
    const e = err as Error & { code?: string; cause?: { code?: string } };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new AddonRequestError('TIMEOUT', `Provider did not respond within ${timeoutMs} ms`);
    const code = e.cause?.code ?? e.code;
    if (code === 'EBLOCKED') throw new AddonRequestError('BLOCKED', 'Request blocked: host resolves to a private address');
    throw new AddonRequestError('NETWORK', `Could not reach the provider${code ? ` (${code})` : ''}`);
  }
}
