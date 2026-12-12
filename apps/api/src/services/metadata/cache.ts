import { prisma, type Prisma } from '@nexus/database';
import { config } from '../../lib/config.js';

/** Caches external API responses in PostgreSQL so repeated syncs and searches don't refetch. */
export async function cached<T>(key: string, fetcher: () => Promise<T>, ttlHours = config.METADATA_CACHE_TTL_HOURS): Promise<T> {
  if (ttlHours > 0) {
    const hit = await prisma.metadataCache.findUnique({ where: { key } });
    if (hit && hit.expiresAt > new Date()) return hit.payload as T;
  }
  const value = await fetcher();
  if (ttlHours > 0) {
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);
    await prisma.metadataCache.upsert({ where: { key }, create: { key, payload: value as Prisma.InputJsonValue, expiresAt }, update: { payload: value as Prisma.InputJsonValue, expiresAt } });
  }
  return value;
}

export async function purgeExpiredCache() {
  const r = await prisma.metadataCache.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return r.count;
}
