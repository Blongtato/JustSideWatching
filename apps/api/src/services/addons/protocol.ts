/**
 * Stremio add-on protocol: response validation and URL construction.
 * Reference: https://stremio.github.io/stremio-addon-sdk/protocol.html
 *   and the object references under https://stremio.github.io/stremio-addon-sdk/api/responses/
 *
 * Every response from an add-on is untrusted input. The schemas below:
 *  - accept the documented fields (unknown fields are dropped),
 *  - bound every string and array so a hostile add-on cannot exhaust memory or the database,
 *  - drop malformed items instead of failing the whole response where the protocol allows it.
 */
import { z } from 'zod';

const str = (max: number) => z.string().max(max);
const optStr = (max: number) => z.preprocess((v) => (typeof v === 'string' ? v.slice(0, max) : undefined), z.string().optional());
const strList = (maxItems: number, maxLen: number) =>
  z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, maxItems).map((x: string) => x.slice(0, maxLen)) : []), z.array(z.string()));

/** IDs are used in URL paths and database keys; keep them printable and bounded. */
export const ADDON_ID_RE = /^[\w.:%@+\-~]{1,300}$/u;
const idString = z.string().min(1).max(300).regex(ADDON_ID_RE);

export const catalogExtraSchema = z.object({
  name: str(50),
  isRequired: z.boolean().optional(),
  options: strList(500, 100).optional(),
  optionsLimit: z.number().int().optional(),
});

export const manifestCatalogSchema = z.object({
  type: str(50).min(1),
  id: str(200).min(1),
  name: str(200).default(''),
  extra: z.preprocess((v) => (Array.isArray(v) ? v.slice(0, 20) : undefined), z.array(catalogExtraSchema).optional()),
  // Legacy manifest fields (pre-`extra`), still emitted by some add-ons.
  extraSupported: strList(20, 50).optional(),
  extraRequired: strList(20, 50).optional(),
  genres: strList(500, 100).optional(),
});

const resourceSchema = z.union([
  str(50),
  z.object({ name: str(50), types: strList(20, 50).optional(), idPrefixes: strList(50, 100).optional() }),
]);

export const manifestSchema = z.object({
  id: z.string().min(1).max(200).regex(/^[\w.\-:]+$/, 'manifest.id contains invalid characters'),
  version: str(50).min(1),
  name: str(200).min(1),
  description: optStr(2000),
  resources: z.array(resourceSchema).min(1).max(20),
  types: strList(20, 50),
  catalogs: z.preprocess((v) => (Array.isArray(v) ? v.slice(0, 100) : []), z.array(manifestCatalogSchema)),
  idPrefixes: strList(50, 100).optional(),
  logo: optStr(2048),
  background: optStr(2048),
  contactEmail: optStr(200),
  behaviorHints: z.object({
    adult: z.boolean().optional(),
    p2p: z.boolean().optional(),
    configurable: z.boolean().optional(),
    configurationRequired: z.boolean().optional(),
  }).partial().passthrough().optional(),
});
export type AddonManifest = z.infer<typeof manifestSchema>;

export interface ResourceDescriptor { name: string; types: string[]; idPrefixes: string[] | null }

/** Expands string/object resource declarations into {name, types, idPrefixes} using the manifest defaults. */
export function describeResources(m: AddonManifest): ResourceDescriptor[] {
  return m.resources.map((r) =>
    typeof r === 'string'
      ? { name: r, types: m.types, idPrefixes: m.idPrefixes?.length ? m.idPrefixes : null }
      : { name: r.name, types: r.types?.length ? r.types : m.types, idPrefixes: r.idPrefixes?.length ? r.idPrefixes : null },
  );
}

/** Whether the manifest says `resource` may be requested for this type and id (idPrefixes don't apply to catalogs). */
export function supportsResource(m: AddonManifest, resource: string, type: string, id?: string): boolean {
  return describeResources(m).some((r) =>
    r.name === resource && r.types.includes(type) && (resource === 'catalog' || !id || !r.idPrefixes || r.idPrefixes.some((p) => id.startsWith(p))),
  );
}

export function catalogExtras(c: z.infer<typeof manifestCatalogSchema>) {
  const extras = c.extra ?? [
    ...(c.extraSupported ?? []).map((name) => ({ name, isRequired: (c.extraRequired ?? []).includes(name), options: name === 'genre' ? c.genres : undefined })),
  ];
  return {
    searchable: extras.some((e) => e.name === 'search'),
    requiresExtra: extras.some((e) => e.isRequired),
    requiredNames: extras.filter((e) => e.isRequired).map((e) => e.name),
    genres: extras.find((e) => e.name === 'genre')?.options ?? c.genres ?? [],
    supports: (name: string) => extras.some((e) => e.name === name),
  };
}

const linkLikeUrl = optStr(4096);

export const metaPreviewSchema = z.object({
  id: idString,
  type: str(50).min(1),
  name: str(500).min(1),
  poster: linkLikeUrl,
  background: linkLikeUrl,
  logo: linkLikeUrl,
  description: optStr(5000),
  releaseInfo: z.preprocess((v) => (typeof v === 'number' ? String(v) : v), optStr(50)),
  genres: strList(30, 60).optional(),
  imdbRating: z.preprocess((v) => (typeof v === 'number' ? String(v) : v), optStr(10)),
  posterShape: optStr(20),
});

export const videoSchema = z.object({
  id: idString,
  title: optStr(500),
  name: optStr(500),
  released: optStr(40),
  season: z.coerce.number().int().min(0).max(10_000).optional(),
  episode: z.coerce.number().int().min(0).max(100_000).optional(),
  thumbnail: linkLikeUrl,
  overview: optStr(5000),
  description: optStr(5000),
});

export const metaSchema = metaPreviewSchema.extend({
  released: optStr(40),
  runtime: optStr(40),
  language: optStr(100),
  country: optStr(100),
  website: linkLikeUrl,
  cast: strList(50, 200).optional(),
  director: strList(20, 200).optional(),
  writer: strList(20, 200).optional(),
  trailers: z.preprocess((v) => (Array.isArray(v) ? v.slice(0, 5) : undefined), z.array(z.object({ source: str(100), type: optStr(30) })).optional()),
  videos: z.preprocess((v) => (Array.isArray(v) ? v.slice(0, 5000) : undefined), z.array(z.unknown()).optional()),
  // Cross-references some add-ons include (e.g. Cinemeta, Kitsu).
  imdb_id: optStr(20),
  moviedb_id: z.preprocess((v) => (typeof v === 'number' ? String(v) : v), optStr(20)),
  kitsu_id: z.preprocess((v) => (typeof v === 'number' ? String(v) : v), optStr(20)),
  // Non-standard but common: alternative and original-language titles.
  aliases: strList(30, 300).optional(),
  originalName: optStr(500),
  status: optStr(40),
});
export type AddonMeta = z.infer<typeof metaSchema>;
export type AddonVideo = z.infer<typeof videoSchema>;

const subtitleItemSchema = z.object({ id: optStr(200), url: str(4096).min(1), lang: str(20).min(1) });

export const streamSchema = z.object({
  url: optStr(8192),
  ytId: optStr(50),
  infoHash: z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase() : v), z.string().regex(/^[a-f0-9]{40}$/).optional()),
  fileIdx: z.number().int().min(0).max(100_000).optional(),
  externalUrl: optStr(4096),
  nzbUrl: optStr(4096),
  name: optStr(300),
  title: optStr(2000),
  description: optStr(2000),
  subtitles: z.preprocess((v) => (Array.isArray(v) ? v.slice(0, 50) : undefined), z.array(z.unknown()).optional()),
  sources: strList(50, 500).optional(),
  behaviorHints: z.object({
    notWebReady: z.boolean().optional(),
    bingeGroup: optStr(200),
    countryWhitelist: strList(300, 3).optional(),
    videoSize: z.number().int().min(0).optional(),
    filename: optStr(500),
    videoHash: optStr(64),
    proxyHeaders: z.unknown().optional(),
  }).partial().passthrough().optional(),
});
export type AddonStream = z.infer<typeof streamSchema>;

/** Parses an array leniently: invalid items are dropped and counted. */
export function parseItems<S extends z.ZodTypeAny>(schema: S, raw: unknown, max: number): { items: Array<z.output<S>>; invalid: number } {
  if (!Array.isArray(raw)) return { items: [], invalid: 0 };
  const items: Array<z.output<S>> = [];
  let invalid = 0;
  for (const r of raw.slice(0, max)) {
    const p = schema.safeParse(r);
    if (p.success) items.push(p.data);
    else invalid++;
  }
  return { items, invalid: invalid + Math.max(0, raw.length - max) };
}

export const parseSubtitles = (raw: unknown) => parseItems(subtitleItemSchema, raw, 100).items;

/** Encodes extra arguments the way the protocol describes: query-string style, inside the path. */
export function encodeExtra(extra: Record<string, string | number | undefined>): string {
  const parts = Object.entries(extra)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.join('&');
}

/** /{resource}/{type}/{id}[/{extra}].json */
export function resourcePath(resource: string, type: string, id: string, extra?: Record<string, string | number | undefined>): string {
  const e = extra ? encodeExtra(extra) : '';
  // Colons stay literal: Stremio clients send series IDs as "tt0123456:1:2".
  const encId = encodeURIComponent(id).replace(/%3A/gi, ':');
  return `/${encodeURIComponent(resource)}/${encodeURIComponent(type)}/${encId}${e ? `/${e}` : ''}.json`;
}
