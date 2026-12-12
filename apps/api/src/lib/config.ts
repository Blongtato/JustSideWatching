import path from 'node:path';
import dotenv from 'dotenv';

// Load apps/api/.env first, then the monorepo root .env (existing variables always win).
dotenv.config({ path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')], quiet: true } as dotenv.DotenvConfigOptions);
import { z } from 'zod';

const bool = (def: boolean) =>
  z.preprocess((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase())), z.boolean());
const list = z.preprocess(
  (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v ?? []),
  z.array(z.string()),
);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),
  STREAM_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(4 * 3600),
  COOKIE_SECURE: bool(false),
  /** 'none' is required when the web app runs on another site (e.g. GitHub Pages); it needs COOKIE_SECURE=true. */
  COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  CORS_ORIGINS: list.default(['http://localhost:5173', 'http://localhost:8080']),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().default(20),
  RATE_LIMIT_API_MAX: z.coerce.number().int().default(600),
  RATE_LIMIT_DISABLED: bool(false),

  MEDIA_ROOT: z.string().default(path.resolve(process.cwd(), 'storage/media')),
  STORAGE_DIR: z.string().default(path.resolve(process.cwd(), 'storage/cache')),
  STORAGE_LIMIT_MB: z.coerce.number().int().min(64).default(4096),
  STREAM_MAX_CONCURRENT_SESSIONS: z.coerce.number().int().min(1).default(8),
  STREAM_MAX_SESSIONS_PER_USER: z.coerce.number().int().min(1).default(2),
  STREAM_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(1).default(20),
  CACHE_RETENTION_HOURS: z.coerce.number().int().min(1).default(24),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  HLS_ENABLED: bool(true),

  TORRENT_ENABLED: bool(true),
  TORRENT_SEED_ENABLED: bool(false),
  TORRENT_DHT_ENABLED: bool(true),
  TORRENT_MAX_SIZE_MB: z.coerce.number().int().min(1).default(4096),
  /** Trackers appended to every torrent (e.g. the bundled demo tracker inside Docker). */
  TORRENT_EXTRA_TRACKERS: list.default([]),
  TORRENT_METADATA_TIMEOUT_SECONDS: z.coerce.number().int().min(5).default(60),

  SOURCE_CATALOG_FILE: z.string().optional(),
  HTTP_SOURCE_ALLOWED_HOSTS: list.default([]),
  HTTP_SOURCE_ALLOW_PRIVATE_HOSTS: list.default([]),

  /** Add-on providers (Stremio protocol). Empty PROVIDER_ALLOWED_HOSTS = any public host an admin installs. */
  PROVIDER_ALLOWED_HOSTS: list.default([]),
  /** Add-on hosts allowed to resolve to private/loopback addresses (e.g. the bundled demo add-on). */
  PROVIDER_ALLOW_PRIVATE_HOSTS: list.default([]),
  PROVIDER_SECRET_KEY: z.string().min(16).optional(),
  PROVIDER_MAX_RESPONSE_KB: z.coerce.number().int().min(64).max(20_480).default(2048),
  PROVIDER_HEALTH_INTERVAL_MINUTES: z.coerce.number().int().min(0).default(30),
  /** Base URL of the demo-media service (demo add-ons + CC0 files). In DEMO_MODE its host may be private. */
  DEMO_HTTP_BASE_URL: z.string().url().default('http://localhost:8090'),

  TMDB_API_KEY: z.string().optional(),
  TMDB_READ_TOKEN: z.string().optional(),
  ANILIST_ENABLED: bool(false),
  METADATA_CACHE_TTL_HOURS: z.coerce.number().min(0).default(24),
  METADATA_SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(0).default(360),

  DEMO_MODE: bool(true),
  BACKGROUND_JOBS_ENABLED: bool(true),
  APP_VERSION: z.string().default('0.1.0'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

if (parsed.data.COOKIE_SAMESITE === 'none' && !parsed.data.COOKIE_SECURE) {
  throw new Error('COOKIE_SAMESITE=none requires COOKIE_SECURE=true (browsers reject insecure SameSite=None cookies)');
}

// In demo mode the bundled demo add-on host (usually localhost or the demo-media container) is
// allowed to resolve to a private address, so the demo works without extra configuration.
if (parsed.data.DEMO_MODE) {
  const demoHost = new URL(parsed.data.DEMO_HTTP_BASE_URL).hostname;
  if (!parsed.data.PROVIDER_ALLOW_PRIVATE_HOSTS.includes(demoHost)) parsed.data.PROVIDER_ALLOW_PRIVATE_HOSTS.push(demoHost);
}

export const config = parsed.data;
export type Config = typeof config;
export const isProd = config.NODE_ENV === 'production';
export const isTest = config.NODE_ENV === 'test';
