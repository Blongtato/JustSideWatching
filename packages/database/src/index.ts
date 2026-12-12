import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export * from './generated/prisma/client.js';

const globalForPrisma = globalThis as unknown as { __nexusPrisma?: PrismaClient };

export function createPrismaClient(connectionString = process.env.DATABASE_URL): PrismaClient {
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const adapter = new PrismaPg({ connectionString, max: Number(process.env.DATABASE_POOL_SIZE ?? 10) });
  return new PrismaClient({ adapter, log: process.env.PRISMA_LOG === 'query' ? ['query', 'warn', 'error'] : ['warn'] });
}

function client(): PrismaClient {
  globalForPrisma.__nexusPrisma ??= createPrismaClient();
  return globalForPrisma.__nexusPrisma;
}

/**
 * Lazily-initialised shared client. Creation is deferred until first use so that
 * environment files are loaded (by the API's config module) before DATABASE_URL is read.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_t, prop) {
    const c = client();
    const v = Reflect.get(c, prop, c);
    return typeof v === 'function' ? v.bind(c) : v;
  },
});
