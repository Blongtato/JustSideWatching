import type { ApiErrorBody, AuthResponse, PaginationMeta } from '@nexus/shared';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: Array<{ path: string; message: string }>) {
    super(message);
  }
  fieldError(path: string) {
    return this.details?.find((d) => d.path === path)?.message;
  }
}

/**
 * Origin of the API server. Empty (default) means same origin, which is how Docker/nginx and the
 * Vite dev proxy work. Static hosts such as GitHub Pages set VITE_API_URL at build time
 * (e.g. https://api.example.com) because they cannot run the API themselves.
 */
export const API_ORIGIN = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '');
export const API_BASE = `${API_ORIGIN}/api/v1`;
export const isCrossOriginApi = API_ORIGIN !== '' && API_ORIGIN !== globalThis.location?.origin;

/** Resolves server-relative URLs (artwork, stream and subtitle URLs) against the API origin. */
export function mediaUrl<T extends string | null | undefined>(u: T): T {
  if (typeof u === 'string' && u.startsWith('/api/')) return (API_ORIGIN + u) as T;
  return u;
}

const CSRF_STORAGE_KEY = 'jsw.csrf';
function storeCsrf(token: string | null) {
  try {
    if (token) localStorage.setItem(CSRF_STORAGE_KEY, token);
    else localStorage.removeItem(CSRF_STORAGE_KEY);
  } catch { /* storage unavailable */ }
}
function storedCsrf(): string | null {
  try { return localStorage.getItem(CSRF_STORAGE_KEY); } catch { return null; }
}

let accessToken: string | null = null;
let refreshing: Promise<AuthResponse | null> | null = null;
let onAuthChange: (auth: AuthResponse | null) => void = () => {};

export const setAccessToken = (t: string | null) => { accessToken = t; if (!t) storeCsrf(null); };
export const getAccessToken = () => accessToken;
export const subscribeAuth = (fn: (auth: AuthResponse | null) => void) => { onAuthChange = fn; };

function readCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

/** Exchanges the HTTP-only refresh cookie for a new access token (single-flight). */
export function refreshSession(): Promise<AuthResponse | null> {
  if (refreshing) return refreshing;
  // Same-origin deployments can read the CSRF cookie; cross-origin ones (GitHub Pages) use the
  // copy returned in the last auth response, since the API's cookies are not readable from here.
  const csrf = readCookie('nexus_csrf') ?? storedCsrf();
  if (!csrf) return Promise.resolve(null);
  refreshing = fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': csrf } })
    .then(async (res) => {
      if (!res.ok) {
        accessToken = null;
        storeCsrf(null);
        onAuthChange(null);
        return null;
      }
      const body = (await res.json()) as { data: AuthResponse };
      accessToken = body.data.accessToken;
      storeCsrf(body.data.csrfToken);
      onAuthChange(body.data);
      return body.data;
    })
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing;
}

type Query = Record<string, string | number | boolean | undefined | null | string[]>;

export function buildQuery(q?: Query): string {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    p.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

interface RequestOptions { method?: string; body?: unknown; query?: Query; signal?: AbortSignal; keepalive?: boolean }

async function raw<T>(path: string, opts: RequestOptions = {}, retry = true): Promise<{ data: T; meta?: PaginationMeta & { unread?: number } }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}${buildQuery(opts.query)}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'include',
      signal: opts.signal,
      keepalive: opts.keepalive,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the Just Side Watching server. Check your connection and try again.');
  }
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    const refreshed = await refreshSession();
    if (refreshed) return raw<T>(path, opts, false);
  }
  if (res.status === 204) return { data: undefined as T };
  const body = (await res.json().catch(() => null)) as ({ data: T; meta?: PaginationMeta } & Partial<ApiErrorBody>) | null;
  if (!res.ok || !body) {
    const err = body?.error;
    throw new ApiError(res.status, err?.code ?? 'HTTP_ERROR', err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return body as { data: T; meta?: PaginationMeta };
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => raw<T>(path, { query, signal }).then((r) => r.data),
  page: <T>(path: string, query?: Query) => raw<T[]>(path, { query }) as Promise<{ data: T[]; meta: PaginationMeta & { unread?: number } }>,
  post: <T>(path: string, body?: unknown, opts: Partial<RequestOptions> = {}) => raw<T>(path, { method: 'POST', body: body ?? {}, ...opts }).then((r) => r.data),
  put: <T>(path: string, body?: unknown, opts: Partial<RequestOptions> = {}) => raw<T>(path, { method: 'PUT', body: body ?? {}, ...opts }).then((r) => r.data),
  patch: <T>(path: string, body?: unknown) => raw<T>(path, { method: 'PATCH', body: body ?? {} }).then((r) => r.data),
  del: <T>(path: string, body?: unknown) => raw<T>(path, { method: 'DELETE', body }).then((r) => r.data),
};

export function authLogin(res: AuthResponse) {
  accessToken = res.accessToken;
  storeCsrf(res.csrfToken);
  onAuthChange(res);
}
