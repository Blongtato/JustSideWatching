import { z } from 'zod';
import {
  LIBRARY_STATUSES, LIST_VISIBILITIES, MEDIA_TYPES, MAX_PAGE_SIZE, REPORT_STATUSES, REPORT_TARGETS,
  SEARCH_SORTS, SOURCE_PROVIDERS, VISIBILITIES, RELEASE_STATUSES,
} from './constants.js';

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

export const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters')
  .max(24, 'Username must be at most 24 characters')
  .regex(/^[a-zA-Z0-9_]+$/, 'Only letters, numbers and underscores are allowed')
  .transform((s) => s.toLowerCase());

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((p) => /[a-zA-Z]/.test(p) && /\d/.test(p), 'Password must contain a letter and a number');

export const registerSchema = z.object({
  username: usernameSchema,
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  password: passwordSchema,
  displayName: trimmed(1, 50).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  identifier: trimmed(1, 254).transform((s) => s.toLowerCase()),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

export const deleteAccountSchema = z.object({ password: z.string().min(1).max(128) });

const safeUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((u) => /^https?:\/\//i.test(u) || u.startsWith('/'), 'Must be an http(s) URL or a site-relative path');

export const updateProfileSchema = z.object({
  displayName: trimmed(1, 50).optional(),
  bio: z.string().trim().max(500).optional(),
  avatarUrl: safeUrl.nullable().optional(),
  bannerUrl: safeUrl.nullable().optional(),
  profileVisibility: z.enum(VISIBILITIES).optional(),
  activityVisibility: z.enum(VISIBILITIES).optional(),
  libraryVisibility: z.enum(VISIBILITIES).optional(),
  autoplayNext: z.boolean().optional(),
  autoplayCountdown: z.number().int().min(0).max(60).optional(),
  preferredGenres: z.array(z.string().max(40)).max(20).optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(24),
});

const csv = <T extends z.ZodTypeAny>(item: T) =>
  z.preprocess((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item));

export const catalogQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(120).optional(),
  type: csv(z.enum(MEDIA_TYPES)).optional(),
  genre: csv(z.string().max(40)).optional(),
  yearFrom: z.coerce.number().int().min(1870).max(2100).optional(),
  yearTo: z.coerce.number().int().min(1870).max(2100).optional(),
  minRating: z.coerce.number().min(0).max(10).optional(),
  language: z.string().trim().max(8).optional(),
  status: z.enum(RELEASE_STATUSES).optional(),
  playable: z.preprocess((v) => v === 'true' || v === true || v === '1', z.boolean()).optional(),
  sort: z.enum(SEARCH_SORTS).optional(),
});
export type CatalogQuery = z.infer<typeof catalogQuerySchema>;

export const libraryUpsertSchema = z.object({
  status: z.enum(LIBRARY_STATUSES).nullable().optional(),
  onWatchlist: z.boolean().optional(),
  notes: z.string().max(2000).optional(),
  startedAt: z.coerce.date().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  rewatch: z.boolean().optional(),
});
export type LibraryUpsertInput = z.infer<typeof libraryUpsertSchema>;

export const libraryQuerySchema = paginationSchema.extend({
  status: z.enum(LIBRARY_STATUSES).optional(),
  type: z.enum(MEDIA_TYPES).optional(),
  watchlist: z.preprocess((v) => v === 'true' || v === true, z.boolean()).optional(),
  favorites: z.preprocess((v) => v === 'true' || v === true, z.boolean()).optional(),
  sort: z.enum(['updated', 'title', 'rating', 'added', 'release']).default('updated'),
});

export const progressUpdateSchema = z.object({
  mediaId: z.string().uuid(),
  episodeId: z.string().uuid().nullable().optional(),
  positionSeconds: z.number().min(0).max(60 * 60 * 24),
  durationSeconds: z.number().min(0).max(60 * 60 * 24),
  final: z.boolean().optional(),
});
export type ProgressUpdateInput = z.infer<typeof progressUpdateSchema>;

export const ratingSchema = z.object({ score: z.number().int().min(1).max(10) });

export const reviewCreateSchema = z.object({
  mediaId: z.string().uuid(),
  title: z.string().trim().max(120).default(''),
  body: trimmed(10, 10_000),
  containsSpoilers: z.boolean().default(false),
  score: z.number().int().min(1).max(10).optional(),
});
export type ReviewCreateInput = z.infer<typeof reviewCreateSchema>;
export const reviewUpdateSchema = reviewCreateSchema.omit({ mediaId: true }).partial();

export const commentCreateSchema = z.object({ body: trimmed(1, 2000) });

export const listCreateSchema = z.object({
  title: trimmed(1, 100),
  description: z.string().trim().max(1000).default(''),
  visibility: z.enum(LIST_VISIBILITIES).default('PUBLIC'),
});
export const listUpdateSchema = listCreateSchema.partial();
export const listEntrySchema = z.object({ mediaId: z.string().uuid(), note: z.string().max(500).default('') });

export const reportCreateSchema = z.object({
  targetType: z.enum(REPORT_TARGETS),
  targetId: z.string().uuid(),
  reason: trimmed(3, 100),
  details: z.string().trim().max(2000).default(''),
});

export const reportResolveSchema = z.object({
  status: z.enum(REPORT_STATUSES),
  hideContent: z.boolean().optional(),
});

export const subtitleTrackSchema = z.object({
  lang: z.string().min(2).max(10),
  label: z.string().min(1).max(50),
  path: z.string().max(500),
});

export const sourceCreateSchema = z.object({
  mediaId: z.string().uuid(),
  episodeId: z.string().uuid().nullable().optional(),
  provider: z.enum(SOURCE_PROVIDERS),
  label: trimmed(1, 100),
  locator: trimmed(1, 4096),
  filePath: z.string().max(1024).nullable().optional(),
  quality: z.string().max(20).nullable().optional(),
  license: trimmed(2, 200),
  subtitles: z.array(subtitleTrackSchema).max(20).default([]),
  isEnabled: z.boolean().default(true),
});
export type SourceCreateInput = z.infer<typeof sourceCreateSchema>;
export const sourceUpdateSchema = sourceCreateSchema.omit({ mediaId: true, provider: true }).partial();

// ─────────────── Add-on providers ───────────────

const hostPattern = z.string().trim().toLowerCase().regex(/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$|^\d{1,3}(\.\d{1,3}){3}$/, 'Enter a host name such as media.example.org or *.example.org');

export const addonManifestUrlSchema = z.string().trim().url().max(2048)
  .refine((u) => /^https?:\/\//i.test(u), 'Only http(s) add-on URLs are supported')
  .refine((u) => { try { return new URL(u).pathname.endsWith('/manifest.json'); } catch { return false; } }, 'The URL must end in /manifest.json');

export const addonPermissionsSchema = z.object({
  catalog: z.boolean().default(true),
  meta: z.boolean().default(true),
  stream: z.boolean().default(true),
  subtitles: z.boolean().default(true),
  streamKinds: z.array(z.enum(['HTTP', 'HLS', 'TORRENT'])).max(3).default(['HTTP', 'HLS']),
  /** Accept HTTP/HLS/subtitle URLs on any public host (private/internal addresses stay blocked). Problems are handled through member reports. */
  anyStreamHost: z.boolean().default(true),
  /** Used only when anyStreamHost is false: restrict URLs to these hosts. */
  streamHosts: z.array(hostPattern).max(50).default([]),
  adminOnly: z.boolean().default(false),
});

export const addonSettingsSchema = z.object({
  timeoutMs: z.number().int().min(1000).max(30_000).default(8000),
  cacheMinutes: z.number().int().min(0).max(7 * 24 * 60).default(360),
  streamCacheMinutes: z.number().int().min(0).max(24 * 60).default(15),
  disabledCatalogs: z.array(z.string().max(200)).max(200).default([]),
});

/** Write-only credentials. pathConfig is the configuration segment some add-ons expect before /manifest.json. */
export const addonCredentialsSchema = z.object({
  pathConfig: z.string().max(2000).regex(/^[A-Za-z0-9%._~|=,:;+!*'()@$-]*$/, 'pathConfig may only contain URL-safe characters (no / ? #)').optional(),
  headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/), z.string().max(2000)).optional()
    .refine((h) => !h || Object.keys(h).length <= 10, 'At most 10 headers'),
});

export const addonPreviewSchema = z.object({ manifestUrl: addonManifestUrlSchema });

export const addonInstallSchema = z.object({
  manifestUrl: addonManifestUrlSchema,
  license: trimmed(10, 1000),
  acknowledgeAuthorization: z.literal(true, { errorMap: () => ({ message: 'Confirm that you are authorized to use the content this provider supplies' }) }),
  enabled: z.boolean().default(false),
  priority: z.number().int().min(0).max(10_000).optional(),
  permissions: addonPermissionsSchema.partial().optional(),
  settings: addonSettingsSchema.partial().optional(),
  credentials: addonCredentialsSchema.optional(),
});
export type AddonInstallInput = z.infer<typeof addonInstallSchema>;

export const addonUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(10_000).optional(),
  license: trimmed(10, 1000).optional(),
  permissions: addonPermissionsSchema.partial().optional(),
  settings: addonSettingsSchema.partial().optional(),
  /** null clears stored credentials. */
  credentials: addonCredentialsSchema.nullable().optional(),
});
export type AddonUpdateInput = z.infer<typeof addonUpdateSchema>;

export const addonReorderSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) });

export const addonCatalogQuerySchema = z.object({
  type: z.string().min(1).max(50),
  catalogId: z.string().min(1).max(200),
  search: z.string().trim().max(200).optional(),
  genre: z.string().trim().max(100).optional(),
  skip: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const addonImportSchema = z.object({
  providerId: z.string().uuid(),
  type: z.string().min(1).max(50),
  stremioId: z.string().min(1).max(300),
});

export const sourceResolveQuerySchema = z.object({
  episodeId: z.string().uuid().optional(),
  refresh: z.preprocess((v) => v === 'true' || v === '1' || v === true, z.boolean()).default(false),
});

export const streamStartSchema = z.object({ sourceId: z.string().uuid() });

export const adminUserUpdateSchema = z.object({
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  role: z.enum(['USER', 'ADMIN']).optional(),
});

export const adminMediaUpdateSchema = z.object({
  title: trimmed(1, 300).optional(),
  synopsis: z.string().max(10_000).optional(),
  posterUrl: safeUrl.nullable().optional(),
  backdropUrl: safeUrl.nullable().optional(),
  trailerUrl: safeUrl.nullable().optional(),
  status: z.enum(RELEASE_STATUSES).optional(),
});

export const syncRequestSchema = z.object({
  provider: z.enum(['TMDB', 'ANILIST']),
  kind: z.enum(['trending', 'search', 'item']),
  query: z.string().trim().max(120).optional(),
  externalId: z.string().trim().max(40).optional(),
  mediaType: z.enum(['movie', 'tv']).optional(),
});
export type SyncRequest = z.infer<typeof syncRequestSchema>;

export const metadataTypeSchema = z.enum(['movie', 'tv', 'anime']);
export type MetadataType = z.infer<typeof metadataTypeSchema>;
export const metadataSearchQuerySchema = z.object({
  q: trimmed(1, 120),
  type: metadataTypeSchema.optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
});
/** `id` is a TMDB ID for movies and TV, and an AniList ID for anime. */
export const metadataDetailsParamsSchema = z.object({ type: metadataTypeSchema, id: z.coerce.number().int().positive().max(2_147_483_647) });

/** ISO 3166-1 alpha-2 country code. */
export const watchOptionsQuerySchema = z.object({ country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a two-letter country code').default('US') });
