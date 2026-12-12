import { readFile } from 'node:fs/promises';
import type { SourceProvider } from '@nexus/shared';
import { config } from '../lib/config.js';
import { logger } from '../lib/logger.js';
import type { SourceSearchResult } from './types.js';

/**
 * Optional administrator-maintained catalog of pre-approved sources (SOURCE_CATALOG_FILE).
 * Format: [{ "provider": "TORRENT", "name": "...", "locator": "magnet:?...", "license": "CC-BY 3.0", "filePath": "..." }]
 */
export async function loadSourceCatalog(): Promise<SourceSearchResult[]> {
  if (!config.SOURCE_CATALOG_FILE) return [];
  try {
    const raw = JSON.parse(await readFile(config.SOURCE_CATALOG_FILE, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((r): r is SourceSearchResult => !!r && typeof r === 'object' && typeof (r as SourceSearchResult).locator === 'string')
      .map((r) => ({ ...r, provider: r.provider as SourceProvider }));
  } catch (err) {
    logger.warn({ err }, 'Could not read SOURCE_CATALOG_FILE');
    return [];
  }
}

export async function searchCatalog(kind: SourceProvider, query: string): Promise<SourceSearchResult[]> {
  const q = query.trim().toLowerCase();
  return (await loadSourceCatalog()).filter((r) => r.provider === kind && (!q || r.name.toLowerCase().includes(q)));
}
