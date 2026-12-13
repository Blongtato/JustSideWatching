/**
 * Source resolution: asks every enabled stream provider for a title/episode, validates and
 * normalizes the answers into MediaSource rows (one per unique source), and reports what each
 * provider did. Playback then goes through the same provider pipeline as server-configured sources.
 */
import { createHash } from 'node:crypto';
import { prisma, type AddonProvider, type MediaSource, type Prisma } from '@nexus/database';
import type { AddonPermissions, PlaybackSourceDTO, ProviderResolutionDTO, SourceResolutionDTO } from '@nexus/shared';
import { config } from '../../lib/config.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { hostMatches } from '../../providers/netguard.js';
import { cached } from '../metadata/cache.js';
import { normalizeLang, parseCharacteristics, streamLabel } from './characteristics.js';
import { AddonRequestError } from './client.js';
import { candidateIds } from './ids.js';
import { parseItems, parseSubtitles, streamSchema, supportsResource, type AddonStream } from './protocol.js';
import { enabledProviders, manifestOf, permissionsOf, settingsOf } from './registry.js';
import { getResource } from './resources.js';

const MAX_STREAMS_PER_PROVIDER = 200;
const TRACKER_PROTOCOLS = new Set(['http:', 'https:', 'udp:', 'ws:', 'wss:']);

/** Stored in MediaSource.subtitles (server-side only). `hosts` are the hosts the URL may be fetched from. */
export interface SubtitleTrack { id?: string; lang: string; label: string; url?: string; hosts?: string[]; path?: string }

interface NormalizedSource {
  kind: 'HTTP' | 'HLS' | 'TORRENT';
  sourceKey: string;
  locator: string;
  filePath: string | null;
  label: string;
  mimeType: string | null;
  characteristics: ReturnType<typeof parseCharacteristics> & { filename: string | null; bingeGroup: string | null };
  subtitles: Array<{ lang: string; url: string; hosts: string[] }>;
}

type Classified = { ok: true; source: NormalizedSource } | { ok: false; reason: string };

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 40);

/** Hosts a provider's stream/subtitle URLs may use: any host ('*'), or the admin's restricted list. */
export const streamHostsOf = (perms: AddonPermissions) => (perms.anyStreamHost ? ['*'] : perms.streamHosts);

function urlAllowed(raw: string, perms: AddonPermissions): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    return hostMatches(u.hostname.replace(/^\[|\]$/g, ''), streamHostsOf(perms)) ? u : null;
  } catch {
    return null;
  }
}

/** Validates one stream object against the provider's permissions and converts it. */
export function classifyStream(s: AddonStream, perms: AddonPermissions): Classified {
  const texts = [s.name, s.title, s.description, s.behaviorHints?.filename];
  const characteristics = {
    ...parseCharacteristics(texts, { videoSize: s.behaviorHints?.videoSize }),
    filename: s.behaviorHints?.filename ?? null,
    bingeGroup: s.behaviorHints?.bingeGroup ?? null,
  };
  const subtitles = parseSubtitles(s.subtitles).flatMap((t) => (urlAllowed(t.url, perms) ? [{ lang: t.lang, url: t.url, hosts: streamHostsOf(perms) }] : []));
  const label = streamLabel(s.name, s.title ?? s.description);

  if (s.infoHash) {
    if (!perms.streamKinds.includes('TORRENT')) return { ok: false, reason: 'Torrent streams are not permitted for this provider' };
    if (!config.TORRENT_ENABLED) return { ok: false, reason: 'Torrent streaming is disabled on this server' };
    const params = [`xt=urn:btih:${s.infoHash}`];
    if (s.behaviorHints?.filename) params.push(`dn=${encodeURIComponent(s.behaviorHints.filename)}`);
    for (const src of s.sources ?? []) {
      if (!src.startsWith('tracker:')) continue; // "dht:" entries need no tracker
      try {
        const t = new URL(src.slice(8));
        if (TRACKER_PROTOCOLS.has(t.protocol)) params.push(`tr=${encodeURIComponent(t.toString())}`);
      } catch { /* ignore malformed tracker */ }
    }
    return {
      ok: true,
      source: {
        kind: 'TORRENT', sourceKey: `bt:${s.infoHash}:${s.fileIdx ?? ''}`, locator: `magnet:?${params.join('&')}`,
        filePath: s.fileIdx !== undefined ? `#${s.fileIdx}` : null, label, mimeType: null, characteristics, subtitles,
      },
    };
  }
  if (s.url) {
    if (s.behaviorHints?.proxyHeaders) return { ok: false, reason: 'Streams that need custom request headers are not supported' };
    let u: URL;
    try { u = new URL(s.url); } catch { return { ok: false, reason: 'Invalid stream URL' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, reason: `Unsupported stream protocol ${u.protocol.replace(':', '')}` };
    if (!urlAllowed(s.url, perms)) return { ok: false, reason: `Stream host ${u.hostname} is outside this provider's restricted host list` };
    const hls = /\.m3u8$/i.test(u.pathname) || /\bhls\b/i.test(s.name ?? '');
    const kind = hls ? 'HLS' : 'HTTP';
    if (!perms.streamKinds.includes(kind)) return { ok: false, reason: `${kind} streams are not permitted for this provider` };
    u.hash = '';
    return {
      ok: true,
      source: { kind, sourceKey: `url:${sha(u.toString())}`, locator: u.toString(), filePath: null, label, mimeType: hls ? 'application/x-mpegURL' : null, characteristics, subtitles },
    };
  }
  if (s.ytId) return { ok: false, reason: 'YouTube streams are not played inside Just Side Watching' };
  if (s.externalUrl) return { ok: false, reason: 'External links (other apps or paid services) are not played inside Just Side Watching' };
  if (s.nzbUrl) return { ok: false, reason: 'Usenet sources are not supported' };
  return { ok: false, reason: 'Unsupported stream type' };
}

interface ProviderOutcome {
  provider: AddonProvider;
  dto: ProviderResolutionDTO;
  sources: NormalizedSource[];
  videoId: string | null;
  videoType: string | null;
}

async function askProvider(p: AddonProvider, target: Awaited<ReturnType<typeof candidateIds>>): Promise<ProviderOutcome> {
  const base: ProviderResolutionDTO = { providerId: p.id, name: p.name, status: 'unsupported', sources: 0, skipped: 0, latencyMs: null, message: null };
  let manifest;
  try { manifest = manifestOf(p); } catch { return { provider: p, dto: { ...base, status: 'error', message: 'Stored manifest is invalid; run a connection test' }, sources: [], videoId: null, videoType: null }; }
  const perms = permissionsOf(p);
  const ordered = [...target.candidates.filter((c) => c.providerId === p.id), ...target.candidates.filter((c) => c.providerId !== p.id)];
  const match = ordered.find((c) => supportsResource(manifest, 'stream', c.type, c.id));
  if (!match) return { provider: p, dto: { ...base, message: 'This provider does not cover this title’s ID types' }, sources: [], videoId: null, videoType: null };
  const started = Date.now();
  try {
    const data = await getResource(p, { resource: 'stream', type: match.type, id: match.id });
    const { items, invalid } = parseItems(streamSchema, data.streams, MAX_STREAMS_PER_PROVIDER);
    const sources: NormalizedSource[] = [];
    const reasons = new Map<string, number>();
    for (const s of items) {
      const c = classifyStream(s, perms);
      if (c.ok) sources.push(c.source);
      else reasons.set(c.reason, (reasons.get(c.reason) ?? 0) + 1);
    }
    const skipped = invalid + [...reasons.values()].reduce((a, b) => a + b, 0);
    const topReason = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    return {
      provider: p, videoId: match.id, videoType: match.type, sources,
      dto: {
        ...base, status: sources.length ? 'ok' : 'empty', sources: sources.length, skipped, latencyMs: Date.now() - started,
        message: skipped ? `${skipped} skipped${topReason ? `: ${topReason}` : invalid ? ': invalid stream objects' : ''}` : sources.length ? null : 'No streams for this title',
      },
    };
  } catch (err) {
    const timeout = err instanceof AddonRequestError && err.code === 'TIMEOUT';
    const notFoundAnswer = err instanceof AddonRequestError && err.code === 'HTTP' && err.status === 404;
    return {
      provider: p, videoId: match.id, videoType: match.type, sources: [],
      dto: { ...base, status: notFoundAnswer ? 'empty' : timeout ? 'timeout' : 'error', latencyMs: Date.now() - started, message: notFoundAnswer ? 'No streams for this title' : err instanceof AddonRequestError ? err.message : 'Request failed' },
    };
  }
}

/** Subtitle tracks from subtitle-capable providers for the resolved video ID. */
async function collectSubtitles(videoType: string, videoId: string): Promise<Array<{ lang: string; url: string; providerHosts: string[] }>> {
  const providers = await enabledProviders('subtitles');
  const out: Array<{ lang: string; url: string; providerHosts: string[] }> = [];
  await Promise.all(providers.map(async (p) => {
    try {
      if (!supportsResource(manifestOf(p), 'subtitles', videoType, videoId)) return;
      const perms = permissionsOf(p);
      const data = await getResource(p, { resource: 'subtitles', type: videoType, id: videoId });
      for (const t of parseSubtitles(data.subtitles).slice(0, 30)) if (urlAllowed(t.url, perms)) out.push({ lang: t.lang, url: t.url, providerHosts: streamHostsOf(perms) });
    } catch (err) {
      logger.debug({ providerId: p.id, err: (err as Error).message }, 'Subtitle request failed');
    }
  }));
  return out;
}

const LANG_LABELS: Record<string, string> = { en: 'English', es: 'Español', ja: '日本語', fr: 'Français', de: 'Deutsch', it: 'Italiano', ko: '한국어', zh: '中文', pt: 'Português', ru: 'Русский' };
function subtitleTracks(list: Array<{ lang: string; url: string; hosts: string[] }>): SubtitleTrack[] {
  const seenUrl = new Set<string>();
  const perLang = new Map<string, number>();
  const out: SubtitleTrack[] = [];
  for (const t of list) {
    if (seenUrl.has(t.url)) continue;
    seenUrl.add(t.url);
    const lang = normalizeLang(t.lang) ?? (t.lang.toLowerCase().replace(/[^a-z-]/g, '').slice(0, 10) || 'und');
    const n = (perLang.get(lang) ?? 0) + 1;
    perLang.set(lang, n);
    const base = LANG_LABELS[lang.slice(0, 2)] ?? lang.toUpperCase();
    out.push({ id: n === 1 ? lang : `${lang}-${n}`, lang, label: n === 1 ? base : `${base} ${n}`, url: t.url, hosts: t.hosts });
    if (out.length >= 40) break;
  }
  return out;
}

async function runResolution(mediaId: string, episodeId: string | null): Promise<ProviderResolutionDTO[]> {
  const providers = (await enabledProviders('stream')).filter((p) => p.license.trim().length > 0);
  if (!providers.length) return [];
  const target = await candidateIds(mediaId, episodeId);
  const started = new Date();
  const outcomes = await Promise.all(providers.map((p) => askProvider(p, target)));
  const scopeKey = episodeId ?? 'MAIN';

  // Deduplicate identical sources across providers; the highest-priority provider keeps the row.
  const winners = new Map<string, { o: ProviderOutcome; s: NormalizedSource; alsoFrom: string[] }>();
  for (const o of outcomes) {
    for (const s of o.sources) {
      const existing = winners.get(s.sourceKey);
      if (existing) {
        if (existing.o.provider.id !== o.provider.id && !existing.alsoFrom.includes(o.provider.name)) existing.alsoFrom.push(o.provider.name);
        existing.s.subtitles.push(...s.subtitles);
      } else winners.set(s.sourceKey, { o, s, alsoFrom: [] });
    }
  }

  const resolved = outcomes.find((o) => o.videoId && o.sources.length);
  const extraSubs = resolved ? await collectSubtitles(resolved.videoType!, resolved.videoId!) : [];

  for (const { o, s, alsoFrom } of winners.values()) {
    const perms = permissionsOf(o.provider);
    const subs = subtitleTracks([...s.subtitles, ...extraSubs.map((t) => ({ lang: t.lang, url: t.url, hosts: t.providerHosts }))]);
    const c = s.characteristics;
    const data = {
      provider: s.kind, label: s.label, locator: s.locator, filePath: s.filePath, mimeType: s.mimeType, quality: c.resolution, license: o.provider.license,
      subtitles: subs as unknown as Prisma.InputJsonValue, isEnabled: true, addonProviderId: o.provider.id, allowedHosts: streamHostsOf(perms),
      resolution: c.resolution, audioLanguages: c.audioLanguages, subtitleLanguages: [...new Set([...c.subtitleLanguages, ...subs.map((t) => t.lang)])],
      sizeBytes: c.sizeBytes ? BigInt(c.sizeBytes) : null,
      characteristics: { codec: c.codec, hdr: c.hdr, seeders: c.seeders, variant: c.variant, filename: c.filename, bingeGroup: c.bingeGroup, alsoFrom } as Prisma.InputJsonValue,
      lastSeenAt: new Date(), isDemo: o.provider.isDemo,
    };
    // Note: blockedByAdmin is deliberately not part of `data`, so a re-resolution never un-blocks a source.
    const existing = await prisma.mediaSource.findUnique({ where: { mediaId_scopeKey_sourceKey: { mediaId, scopeKey, sourceKey: s.sourceKey } }, select: { blockedByAdmin: true } });
    await prisma.mediaSource.upsert({
      where: { mediaId_scopeKey_sourceKey: { mediaId, scopeKey, sourceKey: s.sourceKey } },
      create: { mediaId, episodeId, scopeKey, sourceKey: s.sourceKey, ...data },
      update: { ...data, isEnabled: !existing?.blockedByAdmin },
    });
  }

  // Sources a provider no longer returns are disabled (only for providers that answered successfully).
  const answered = outcomes.filter((o) => o.dto.status === 'ok' || o.dto.status === 'empty').map((o) => o.provider.id);
  if (answered.length) {
    await prisma.mediaSource.updateMany({
      where: { mediaId, scopeKey, addonProviderId: { in: answered }, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: started } }] },
      data: { isEnabled: false },
    });
  }
  return outcomes.map((o) => o.dto);
}

const providerName = new Map<string, { name: string; priority: number; adminOnly: boolean; enabled: boolean }>();

export function toSourceDTO(s: Pick<MediaSource, 'id' | 'provider' | 'label' | 'quality' | 'license' | 'episodeId' | 'subtitles' | 'resolution' | 'audioLanguages' | 'subtitleLanguages' | 'sizeBytes' | 'characteristics' | 'addonProviderId'>, providerLabel: string | null = null): PlaybackSourceDTO {
  const ch = (s.characteristics ?? {}) as { codec?: string | null; hdr?: boolean; seeders?: number | null; variant?: string | null; alsoFrom?: string[] };
  const subs = Array.isArray(s.subtitles) ? (s.subtitles as unknown as SubtitleTrack[]) : [];
  const seeders = typeof ch.seeders === 'number' ? ch.seeders : null;
  const availability = s.provider === 'LOCAL' ? 'On this server'
    : s.provider === 'TORRENT' ? `Peer-to-peer${seeders !== null ? ` · ${seeders} seeder${seeders === 1 ? '' : 's'} reported` : ''}`
      : s.provider === 'HLS' ? 'Adaptive stream (HLS)' : 'Direct stream';
  return {
    id: s.id, provider: s.provider, label: s.label, quality: s.quality, license: s.license, episodeId: s.episodeId,
    subtitles: subs.map((t) => ({ lang: t.lang, label: t.label })),
    resolution: s.resolution ?? s.quality ?? null,
    audioLanguages: s.audioLanguages ?? [],
    subtitleLanguages: s.subtitleLanguages?.length ? s.subtitleLanguages : [...new Set(subs.map((t) => t.lang.slice(0, 2)))],
    sizeBytes: s.sizeBytes !== null && s.sizeBytes !== undefined ? Number(s.sizeBytes) : null,
    variant: ch.variant ?? null, codec: ch.codec ?? null, hdr: !!ch.hdr, seeders,
    providerName: providerLabel, alsoFrom: Array.isArray(ch.alsoFrom) ? ch.alsoFrom : [], availability,
  };
}

const RES_ORDER = ['4320p', '2160p', '1440p', '1080p', '720p', '576p', '540p', '480p', '360p', '240p'];
const resRank = (r: string | null) => (r && RES_ORDER.includes(r) ? RES_ORDER.indexOf(r) : RES_ORDER.length);

/** Playable sources for a title or episode, visible to this viewer, best first. */
export async function listPlayableSources(mediaId: string, episodeId: string | null, isAdmin: boolean): Promise<PlaybackSourceDTO[]> {
  const rows = await prisma.mediaSource.findMany({
    where: { mediaId, episodeId, isEnabled: true, blockedByAdmin: false },
    include: { addonProvider: { select: { id: true, name: true, priority: true, enabled: true, permissions: true } } },
    take: 300,
  });
  const visible = rows.filter((r) => {
    if (!r.addonProvider) return true;
    const perms = permissionsOf(r.addonProvider);
    return r.addonProvider.enabled && perms.stream && perms.streamKinds.includes(r.provider as never) && (isAdmin || !perms.adminOnly);
  });
  visible.sort((a, b) =>
    (a.addonProvider ? 1 : 0) - (b.addonProvider ? 1 : 0) ||
    (a.addonProvider?.priority ?? 0) - (b.addonProvider?.priority ?? 0) ||
    resRank(a.resolution ?? a.quality) - resRank(b.resolution ?? b.quality) ||
    a.createdAt.getTime() - b.createdAt.getTime(),
  );
  return visible.map((r) => toSourceDTO(r, r.addonProvider?.name ?? null));
}

export async function resolveSources(mediaId: string, opts: { episodeId?: string | null; refresh?: boolean; isAdmin?: boolean } = {}): Promise<SourceResolutionDTO> {
  const media = await prisma.media.findUnique({ where: { id: mediaId }, select: { id: true } });
  if (!media) throw notFound('Title');
  const episodeId = opts.episodeId ?? null;
  if (episodeId) {
    const ep = await prisma.episode.findUnique({ where: { id: episodeId }, select: { mediaId: true } });
    if (!ep || ep.mediaId !== mediaId) throw badRequest('Episode does not belong to this title');
  }
  const providers = (await enabledProviders('stream')).filter((p) => p.license.trim().length > 0);
  let diagnostics: ProviderResolutionDTO[] = [];
  if (providers.length) {
    const ttlMinutes = Math.min(...providers.map((p) => settingsOf(p).streamCacheMinutes));
    const key = `addon-resolve:${mediaId}:${episodeId ?? 'MAIN'}:${providers.map((p) => `${p.id}@${p.updatedAt.getTime()}`).join(',')}`;
    if (opts.refresh) {
      await prisma.metadataCache.deleteMany({ where: { OR: [{ key }, ...providers.map((p) => ({ key: { startsWith: `addon:${p.id}:${p.version}:/stream/` } }))] } });
    }
    diagnostics = await cached(key, () => runResolution(mediaId, episodeId), ttlMinutes / 60);
  }
  for (const p of providers) providerName.set(p.id, { name: p.name, priority: p.priority, adminOnly: permissionsOf(p).adminOnly, enabled: p.enabled });
  if (!opts.isAdmin) diagnostics = diagnostics.filter((d) => !providerName.get(d.providerId)?.adminOnly);
  return {
    sources: await listPlayableSources(mediaId, episodeId, !!opts.isAdmin),
    providers: diagnostics,
    providersConfigured: providers.length > 0,
    resolvedAt: new Date().toISOString(),
  };
}

/**
 * Re-checks an add-on source right before playback: the provider must still be enabled, permitted
 * to supply this kind of stream, and (for URLs) the host must still be approved.
 * Returns the source with its current host allow-list.
 */
export async function authorizeAddonSource(source: MediaSource, userId: string): Promise<{ ok: true; source: MediaSource } | { ok: false; reason: string }> {
  if (source.blockedByAdmin) return { ok: false, reason: 'An administrator blocked this source' };
  if (!source.addonProviderId) return { ok: true, source };
  const p = await prisma.addonProvider.findUnique({ where: { id: source.addonProviderId } });
  if (!p || !p.enabled) return { ok: false, reason: 'The provider for this source is disabled' };
  const perms = permissionsOf(p);
  if (!perms.stream) return { ok: false, reason: 'The provider is not permitted to supply streams' };
  if (!perms.streamKinds.includes(source.provider as never)) return { ok: false, reason: `${source.provider} streams are not permitted for this provider` };
  if (!p.license.trim() || !source.license.trim()) return { ok: false, reason: 'The provider has no recorded license or authorization' };
  if (perms.adminOnly) {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (u?.role !== 'ADMIN') return { ok: false, reason: 'This provider is limited to administrators' };
  }
  if (source.provider === 'HTTP' || source.provider === 'HLS') {
    if (!urlAllowed(source.locator, perms)) return { ok: false, reason: 'The stream host is no longer allowed for this provider' };
  }
  return { ok: true, source: { ...source, allowedHosts: streamHostsOf(perms) } };
}
