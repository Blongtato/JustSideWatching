import { prisma } from '@nexus/database';
import { logger } from '../lib/logger.js';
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
  const stopMeta = startMetadataScheduler();
  return () => {
    clearInterval(cleanup);
    clearInterval(prune);
    stopMeta();
  };
}
