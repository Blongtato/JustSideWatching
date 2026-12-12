import type { AddonProvider } from '@nexus/database';
import { cached } from '../metadata/cache.js';
import { AddonRequestError, fetchAddonJson } from './client.js';
import { resourcePath } from './protocol.js';
import { recordOutcome, settingsOf, targetOf } from './registry.js';

export interface ResourceRequest {
  resource: 'catalog' | 'meta' | 'stream' | 'subtitles';
  type: string;
  id: string;
  extra?: Record<string, string | number | undefined>;
}

/**
 * Fetches one protocol resource from a provider, cached in PostgreSQL (MetadataCache) for the
 * provider's configured TTL, and records the outcome for passive health tracking.
 */
export async function getResource(p: AddonProvider, req: ResourceRequest): Promise<Record<string, unknown>> {
  const settings = settingsOf(p);
  const path = resourcePath(req.resource, req.type, req.id, req.extra);
  const minutes = req.resource === 'stream' ? settings.streamCacheMinutes : settings.cacheMinutes;
  const key = `addon:${p.id}:${p.version}:${path}`.slice(0, 1000);
  try {
    return await cached(key, async () => {
      const res = await fetchAddonJson(targetOf(p), path, { timeoutMs: settings.timeoutMs });
      void recordOutcome(p.id, { ok: true, latencyMs: res.latencyMs }).catch(() => {});
      return res.data as Record<string, unknown>;
    }, minutes / 60);
  } catch (err) {
    const message = err instanceof AddonRequestError ? err.message : 'Unexpected provider error';
    // A 404 for a resource is a normal "nothing here" answer for many add-ons.
    if (!(err instanceof AddonRequestError && err.code === 'HTTP' && err.status === 404)) {
      void recordOutcome(p.id, { ok: false, error: message }).catch(() => {});
    }
    throw err;
  }
}
