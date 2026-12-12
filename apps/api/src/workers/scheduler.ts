import { prisma } from '@nexus/database';
import { logger } from '../lib/logger.js';
import { config } from '../lib/config.js';
import { checkAllProviders } from '../services/addons/registry.js';
import { startMetadataScheduler } from '../services/metadata/sync.js';
import { cleanupStreams } from '../stream/manager.js';

/** Controlled background jobs: stream/cache cleanup every minute, session pruning hourly, metadata sync on its own interval. */
export function startScheduler(): () => void {
  const cleanup = setInterval(() => {
    cleanupStreams().catch((err) => logger.warn({ err }, 'Stream cleanup failed'));
  }, 60_000);
  const prune = setInterval(async () => {
    try {
      const r = await prisma.userSession.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: new Date(Date.now() - 7 * 24 * 3600 * 1000) } }] } });
      if (r.count) logger.info({ count: r.count }, 'Pruned expired auth sessions');
    } catch (err) {
      logger.warn({ err }, 'Session pruning failed');
    }
  }, 60 * 60_000);
  cleanup.unref();
  prune.unref();
  // Add-on provider health checks (also refreshes stored manifests). First run shortly after start-up.
  const healthMs = config.PROVIDER_HEALTH_INTERVAL_MINUTES * 60_000;
  const runHealth = () => checkAllProviders().catch((err) => logger.warn({ err }, 'Provider health checks failed'));
  const firstHealth = healthMs ? setTimeout(runHealth, 15_000) : null;
  const health = healthMs ? setInterval(runHealth, healthMs) : null;
  firstHealth?.unref();
  health?.unref();
  const stopMeta = startMetadataScheduler();
  return () => {
    clearInterval(cleanup);
    clearInterval(prune);
    if (firstHealth) clearTimeout(firstHealth);
    if (health) clearInterval(health);
    stopMeta();
  };
}
