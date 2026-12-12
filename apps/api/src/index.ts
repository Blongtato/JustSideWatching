import { prisma } from '@nexus/database';
import { createApp } from './app.js';
import { config } from './lib/config.js';
import { logger } from './lib/logger.js';
import { startScheduler } from './workers/scheduler.js';
import { closeAddonClient } from './services/addons/client.js';
import { initStreaming, shutdownStreaming } from './stream/manager.js';

// Third-party streaming libraries can throw from internal callbacks. Log instead of taking every
// viewer's stream down; the affected session surfaces as an error through its status endpoint.
process.on('uncaughtException', (err) => logger.error({ err }, 'Uncaught exception'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'Unhandled rejection'));

async function main() {
  await prisma.$queryRaw`SELECT 1`;
  await initStreaming();
  const stopScheduler = config.BACKGROUND_JOBS_ENABLED ? startScheduler() : () => {};
  const server = createApp().listen(config.PORT, config.HOST, () => {
    logger.info(`Nexus API listening on http://${config.HOST}:${config.PORT} (docs at /api/docs)`);
  });
  server.requestTimeout = 0; // long-lived media responses
  server.keepAliveTimeout = 65_000;

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    stopScheduler();
    server.close();
    await shutdownStreaming().catch(() => {});
    await closeAddonClient();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start API');
  process.exit(1);
});
