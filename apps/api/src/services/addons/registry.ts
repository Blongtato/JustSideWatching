/**
 * Add-on provider registry: install (admin-approved only), configure, order, health-check and remove
 * providers that implement the Stremio add-on protocol.
 */
import { prisma, type AddonProvider, type Prisma } from '@nexus/database';
import {
  addonPermissionsSchema, addonSettingsSchema,
  type AddonInstallInput, type AddonManifestPreviewDTO, type AddonPermissions, type AddonProviderDTO, type AddonSettings, type AddonTestResultDTO, type AddonUpdateInput,
} from '@nexus/shared';
import { AppError, badRequest, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { AddonRequestError, checkAddonUrl, fetchAddonJson } from './client.js';
import { catalogExtras, describeResources, manifestSchema, metaPreviewSchema, parseItems, resourcePath, type AddonManifest } from './protocol.js';
import { decryptCredentials, encryptCredentials, type AddonCredentials } from './secrets.js';

export const SUPPORTED_RESOURCES = new Set(['catalog', 'meta', 'stream', 'subtitles']);

export function permissionsOf(p: Pick<AddonProvider, 'permissions'>): AddonPermissions {
  return addonPermissionsSchema.parse(p.permissions ?? {});
}
export function settingsOf(p: Pick<AddonProvider, 'settings'>): AddonSettings {
  return addonSettingsSchema.parse(p.settings ?? {});
}
export function manifestOf(p: Pick<AddonProvider, 'manifest'>): AddonManifest {
  return manifestSchema.parse(p.manifest);
}
export function credentialsOf(p: Pick<AddonProvider, 'credentials'>): AddonCredentials | null {
  try {
    return decryptCredentials(p.credentials);
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'Stored add-on credentials could not be decrypted (was PROVIDER_SECRET_KEY changed?)');
    return null;
  }
}
export const targetOf = (p: AddonProvider) => ({ manifestUrl: p.manifestUrl, credentials: credentialsOf(p) });

/** Normalizes the manifest URL (stremio:// is the same as https://) and strips query/fragment. */
export function normalizeManifestUrl(raw: string): string {
  const u = new URL(raw.trim().replace(/^stremio:\/\//i, 'https://'));
  u.hash = '';
  u.search = '';
  return u.toString();
}

function flagsOf(m: AddonManifest) {
  const b = m.behaviorHints ?? {};
  return { p2p: !!b.p2p, adult: !!b.adult, configurable: !!b.configurable, configurationRequired: !!b.configurationRequired };
}

function warningsFor(m: AddonManifest, url: string): string[] {
  const w: string[] = [];
  const flags = flagsOf(m);
  const names = describeResources(m).map((r) => r.name);
  if (!names.some((n) => SUPPORTED_RESOURCES.has(n))) w.push('This add-on offers no resource Just Side Watching uses (catalog, meta, stream or subtitles).');
  if (flags.p2p) w.push('The add-on declares peer-to-peer content. Torrent streams stay disabled until you allow them under permissions.');
  if (flags.adult) w.push('The add-on declares adult content.');
  if (flags.configurationRequired) w.push('The add-on requires configuration. Add its configuration segment under credentials, or it may return errors.');
  if (url.startsWith('http://')) w.push('The add-on is served over plain HTTP; responses can be altered in transit.');
  w.push('Only install providers whose content you are authorized to stream. Unauthorized torrent indexes and scrapers must not be installed.');
  return w;
}

export function toProviderDTO(p: AddonProvider & { _count?: { sources: number } }, openReports = 0): AddonProviderDTO {
  let manifest: AddonManifest | null = null;
  try { manifest = manifestOf(p); } catch { /* stored manifest no longer valid */ }
  const settings = settingsOf(p);
  const creds = credentialsOf(p);
  return {
    id: p.id, addonId: p.addonId, name: p.name, description: p.description, version: p.version, manifestUrl: p.manifestUrl, logoUrl: p.logoUrl,
    types: p.types, resources: p.resources, idPrefixes: p.idPrefixes,
    catalogs: (manifest?.catalogs ?? []).map((c) => ({ type: c.type, id: c.id, name: c.name || c.id, enabled: !settings.disabledCatalogs.includes(`${c.type}/${c.id}`) })),
    enabled: p.enabled, priority: p.priority, settings, permissions: permissionsOf(p), license: p.license, isDemo: p.isDemo,
    credentials: { pathConfig: !!creds?.pathConfig, headerNames: Object.keys(creds?.headers ?? {}) },
    flags: manifest ? flagsOf(manifest) : { p2p: false, adult: false, configurable: false, configurationRequired: false },
    health: p.health, lastCheckedAt: p.lastCheckedAt?.toISOString() ?? null, lastLatencyMs: p.lastLatencyMs, lastError: p.lastError,
    failureCount: p.failureCount, sourceCount: p._count?.sources ?? 0, openReports, createdAt: p.createdAt.toISOString(),
  };
}

function describeError(err: unknown): string {
  if (err instanceof AddonRequestError) return err.message;
  if (err && typeof err === 'object' && 'issues' in err) {
    const issues = (err as { issues: Array<{ path: Array<string | number>; message: string }> }).issues.slice(0, 3);
    return `Invalid manifest: ${issues.map((i) => `${i.path.join('.') || 'manifest'} — ${i.message}`).join('; ')}`;
  }
  return 'Unexpected error while contacting the provider';
}

async function fetchManifest(manifestUrl: string, credentials?: AddonCredentials | null, timeoutMs = 8000) {
  const check = await checkAddonUrl(manifestUrl);
  if (!check.ok) throw new AppError(422, 'PROVIDER_BLOCKED', `This provider URL is not allowed: ${check.reason}`);
  try {
    const res = await fetchAddonJson({ manifestUrl, credentials }, '/manifest.json', { timeoutMs, maxBytes: 512 * 1024 });
    return { manifest: manifestSchema.parse(res.data), latencyMs: res.latencyMs };
  } catch (err) {
    throw new AppError(422, 'PROVIDER_INVALID', describeError(err));
  }
}

export async function previewProvider(rawUrl: string): Promise<AddonManifestPreviewDTO> {
  const manifestUrl = normalizeManifestUrl(rawUrl);
  const { manifest } = await fetchManifest(manifestUrl);
  const existing = await prisma.addonProvider.findUnique({ where: { manifestUrl } });
  return {
    manifestUrl, addonId: manifest.id, name: manifest.name, description: manifest.description ?? '', version: manifest.version,
    logoUrl: safeImageUrl(manifest.logo), types: manifest.types, resources: describeResources(manifest).map((r) => r.name), idPrefixes: manifest.idPrefixes ?? [],
    catalogs: manifest.catalogs.map((c) => ({ type: c.type, id: c.id, name: c.name || c.id })), flags: flagsOf(manifest),
    warnings: warningsFor(manifest, manifestUrl), alreadyInstalled: !!existing,
  };
}

/** Only absolute http(s) images (or small inline raster/SVG data URIs) are shown to users. */
export function safeImageUrl(u: string | undefined | null): string | null {
  if (!u) return null;
  if (/^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/i.test(u)) return u.length <= 64 * 1024 ? u : null;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function manifestColumns(m: AddonManifest) {
  return {
    addonId: m.id, name: m.name, description: m.description ?? '', version: m.version, manifest: m as unknown as Prisma.InputJsonValue,
    types: m.types, resources: [...new Set(describeResources(m).map((r) => r.name))], idPrefixes: m.idPrefixes ?? [], logoUrl: safeImageUrl(m.logo),
  };
}

export async function installProvider(input: AddonInstallInput, installedById: string | null, opts: { isDemo?: boolean } = {}): Promise<AddonProviderDTO> {
  const manifestUrl = normalizeManifestUrl(input.manifestUrl);
  if (await prisma.addonProvider.findUnique({ where: { manifestUrl } })) throw new AppError(409, 'PROVIDER_EXISTS', 'This provider is already installed');
  const { manifest, latencyMs } = await fetchManifest(manifestUrl, input.credentials ?? null);
  // Torrent (P2P) streams are opt-in: the default stream kinds are HTTP and HLS only. Stream URLs may
  // use any public host by default (private/internal addresses are always refused); members report
  // bad sources and administrators act on the reports instead of the server guessing up front.
  const permissions = addonPermissionsSchema.parse({ ...input.permissions });
  const settings = addonSettingsSchema.parse(input.settings ?? {});
  const last = await prisma.addonProvider.aggregate({ _max: { priority: true } });
  const p = await prisma.addonProvider.create({
    data: {
      ...manifestColumns(manifest), manifestUrl, enabled: input.enabled, priority: input.priority ?? (last._max.priority ?? 0) + 10,
      settings: settings as unknown as Prisma.InputJsonValue, permissions: permissions as unknown as Prisma.InputJsonValue,
      credentials: input.credentials && (input.credentials.pathConfig || Object.keys(input.credentials.headers ?? {}).length) ? encryptCredentials(input.credentials) : null,
      license: input.license, isDemo: !!opts.isDemo, installedById, health: 'HEALTHY', lastCheckedAt: new Date(), lastLatencyMs: latencyMs,
    },
    include: { _count: { select: { sources: true } } },
  });
  logger.info({ providerId: p.id, addonId: p.addonId }, 'Add-on provider installed');
  return toProviderDTO(p);
}

export async function getProvider(id: string) {
  const p = await prisma.addonProvider.findUnique({ where: { id }, include: { _count: { select: { sources: true } } } });
  if (!p) throw notFound('Provider');
  return p;
}

export async function listProviders(): Promise<AddonProviderDTO[]> {
  const rows = await prisma.addonProvider.findMany({ orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }], include: { _count: { select: { sources: true } } } });
  const counts = await openReportCounts();
  return rows.map((p) => toProviderDTO(p, counts.get(p.id) ?? 0));
}

/** Open member reports per provider (reports target individual sources). */
export async function openReportCounts(): Promise<Map<string, number>> {
  const reports = await prisma.report.findMany({ where: { targetType: 'SOURCE', status: 'OPEN' }, select: { targetId: true } });
  if (!reports.length) return new Map();
  const sources = await prisma.mediaSource.findMany({ where: { id: { in: reports.map((r) => r.targetId) }, addonProviderId: { not: null } }, select: { id: true, addonProviderId: true } });
  const byId = new Map(sources.map((s) => [s.id, s.addonProviderId!]));
  const out = new Map<string, number>();
  for (const r of reports) {
    const pid = byId.get(r.targetId);
    if (pid) out.set(pid, (out.get(pid) ?? 0) + 1);
  }
  return out;
}

export async function updateProvider(id: string, input: AddonUpdateInput): Promise<AddonProviderDTO> {
  const p = await getProvider(id);
  const data: Prisma.AddonProviderUpdateInput = {};
  if (input.enabled !== undefined) data.enabled = input.enabled;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.license !== undefined) data.license = input.license;
  if (input.permissions) data.permissions = addonPermissionsSchema.parse({ ...permissionsOf(p), ...input.permissions }) as unknown as Prisma.InputJsonValue;
  if (input.settings) data.settings = addonSettingsSchema.parse({ ...settingsOf(p), ...input.settings }) as unknown as Prisma.InputJsonValue;
  if (input.credentials === null) data.credentials = null;
  else if (input.credentials) {
    // Merge: omitted fields keep their stored value, empty strings clear them.
    const prev = credentialsOf(p) ?? {};
    const next: AddonCredentials = {
      pathConfig: input.credentials.pathConfig === undefined ? prev.pathConfig : input.credentials.pathConfig || undefined,
      headers: input.credentials.headers === undefined ? prev.headers : Object.fromEntries(Object.entries(input.credentials.headers).filter(([, v]) => v !== '')),
    };
    data.credentials = next.pathConfig || Object.keys(next.headers ?? {}).length ? encryptCredentials(next) : null;
  }
  const updated = await prisma.addonProvider.update({ where: { id }, data, include: { _count: { select: { sources: true } } } });
  // Permission or credential changes invalidate cached responses and resolved sources.
  if (input.permissions || input.credentials !== undefined || input.enabled === false) await invalidateProviderCache(id);
  if (input.enabled === false || input.permissions) {
    await prisma.mediaSource.updateMany({ where: { addonProviderId: id }, data: { isEnabled: false } });
  }
  return toProviderDTO(updated);
}

export async function reorderProviders(ids: string[]) {
  const existing = await prisma.addonProvider.findMany({ select: { id: true } });
  const known = new Set(existing.map((e) => e.id));
  if (ids.some((i) => !known.has(i))) throw badRequest('Unknown provider id in ordering');
  await prisma.$transaction(ids.map((id, i) => prisma.addonProvider.update({ where: { id }, data: { priority: (i + 1) * 10 } })));
  return listProviders();
}

export async function removeProvider(id: string) {
  await getProvider(id);
  // Cascades remove the provider's resolved sources and ID links; their streaming sessions go with them.
  await prisma.addonProvider.delete({ where: { id } });
  await invalidateProviderCache(id);
}

export async function invalidateProviderCache(id: string) {
  await prisma.metadataCache.deleteMany({ where: { key: { startsWith: `addon:${id}:` } } });
  await prisma.metadataCache.deleteMany({ where: { key: { startsWith: 'addon-resolve:' } } });
}

/** Re-reads the manifest (picking up new versions/catalogs) and probes one catalog. */
export async function testProvider(id: string): Promise<AddonTestResultDTO> {
  const p = await getProvider(id);
  const settings = settingsOf(p);
  const checks: AddonTestResultDTO['checks'] = [];
  let manifest: AddonManifest | null = null;
  let latencyMs: number | null = null;
  try {
    const r = await fetchManifest(p.manifestUrl, credentialsOf(p), settings.timeoutMs);
    manifest = r.manifest;
    latencyMs = r.latencyMs;
    checks.push({ name: 'Manifest', ok: true, detail: `${manifest.name} v${manifest.version} (${r.latencyMs} ms)` });
    if (manifest.id !== p.addonId) checks.push({ name: 'Identity', ok: false, detail: `Manifest id changed from ${p.addonId} to ${manifest.id}` });
  } catch (err) {
    checks.push({ name: 'Manifest', ok: false, detail: (err as Error).message });
  }
  if (manifest && manifest.id === p.addonId) {
    const catalog = manifest.catalogs.find((c) => !catalogExtras(c).requiresExtra);
    if (catalog && describeResources(manifest).some((r) => r.name === 'catalog')) {
      try {
        const r = await fetchAddonJson(targetOf(p), resourcePath('catalog', catalog.type, catalog.id), { timeoutMs: settings.timeoutMs });
        const { items, invalid } = parseItems(metaPreviewSchema, (r.data as { metas?: unknown }).metas, 1000);
        checks.push({ name: `Catalog “${catalog.name || catalog.id}”`, ok: true, detail: `${items.length} items${invalid ? `, ${invalid} invalid dropped` : ''} (${r.latencyMs} ms)` });
      } catch (err) {
        checks.push({ name: `Catalog “${catalog.name || catalog.id}”`, ok: false, detail: describeError(err) });
      }
    }
  }
  const manifestOk = checks[0]?.ok === true && !checks.some((c) => c.name === 'Identity');
  const allOk = checks.every((c) => c.ok);
  const health = !manifestOk ? 'DOWN' : allOk && (latencyMs ?? 0) < 4000 ? 'HEALTHY' : 'DEGRADED';
  const message = checks.find((c) => !c.ok)?.detail ?? null;
  await prisma.addonProvider.update({
    where: { id },
    data: {
      health, lastCheckedAt: new Date(), lastLatencyMs: latencyMs, lastError: message, failureCount: allOk ? 0 : { increment: 1 },
      // Keep the stored manifest current (same add-on id only — a changed id needs re-approval).
      ...(manifest && manifestOk ? manifestColumns(manifest) : {}),
    },
  });
  return { ok: allOk, health, latencyMs, message, manifestVersion: manifest?.version ?? null, checks };
}

/** Passive health tracking from regular resource requests. */
export async function recordOutcome(id: string, outcome: { ok: true; latencyMs: number } | { ok: false; error: string }) {
  if (outcome.ok) {
    await prisma.addonProvider.updateMany({ where: { id, OR: [{ failureCount: { gt: 0 } }, { health: { not: 'HEALTHY' } }] }, data: { failureCount: 0, health: 'HEALTHY', lastError: null } });
    await prisma.addonProvider.updateMany({ where: { id }, data: { lastLatencyMs: outcome.latencyMs } });
  } else {
    const p = await prisma.addonProvider.update({ where: { id }, data: { failureCount: { increment: 1 }, lastError: outcome.error.slice(0, 500) } }).catch(() => null);
    if (p && p.failureCount >= 3 && p.health !== 'DOWN') await prisma.addonProvider.update({ where: { id }, data: { health: p.failureCount >= 6 ? 'DOWN' : 'DEGRADED' } });
  }
}

export async function checkAllProviders() {
  const rows = await prisma.addonProvider.findMany({ where: { enabled: true }, select: { id: true } });
  for (const r of rows) await testProvider(r.id).catch((err) => logger.warn({ err: (err as Error).message, providerId: r.id }, 'Provider health check failed'));
  return rows.length;
}

/** Enabled providers (sorted by priority) whose permissions allow `resource`. */
export async function enabledProviders(resource: 'catalog' | 'meta' | 'stream' | 'subtitles') {
  const rows = await prisma.addonProvider.findMany({ where: { enabled: true, resources: { has: resource } }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] });
  return rows.filter((p) => permissionsOf(p)[resource]);
}
