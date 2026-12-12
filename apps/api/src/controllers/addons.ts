import type { Request, Response } from 'express';
import { z } from 'zod';
import { addonCatalogQuerySchema, addonImportSchema, addonInstallSchema, addonPreviewSchema, addonReorderSchema, addonUpdateSchema, sourceResolveQuerySchema } from '@nexus/shared';
import { created, ok, param, parse } from '../lib/http.js';
import { browseCatalog, importMeta, listCatalogs, searchProviders } from '../services/addons/catalog.js';
import * as registry from '../services/addons/registry.js';
import { resolveSources } from '../services/addons/streams.js';

// ── Public catalog discovery ──
export async function catalogs(_req: Request, res: Response) {
  ok(res, await listCatalogs());
}

export async function browse(req: Request, res: Response) {
  const q = parse(addonCatalogQuerySchema, req.query);
  ok(res, await browseCatalog(param(req, 'providerId'), q));
}

export async function search(req: Request, res: Response) {
  const { q } = parse(z.object({ q: z.string().trim().max(200).default('') }), req.query);
  ok(res, await searchProviders(q));
}

export async function importTitle(req: Request, res: Response) {
  const input = parse(addonImportSchema, req.body);
  ok(res, await importMeta(input.providerId, input.type, input.stremioId));
}

/** Resolves playable sources for a title or episode across server sources and add-on providers. */
export async function sources(req: Request, res: Response) {
  const q = parse(sourceResolveQuerySchema, req.query);
  ok(res, await resolveSources(param(req, 'id'), { episodeId: q.episodeId, refresh: q.refresh && !!req.user, isAdmin: req.user?.role === 'ADMIN' }));
}

// ── Administration ──
export async function list(_req: Request, res: Response) {
  ok(res, await registry.listProviders());
}

export async function preview(req: Request, res: Response) {
  ok(res, await registry.previewProvider(parse(addonPreviewSchema, req.body).manifestUrl));
}

export async function install(req: Request, res: Response) {
  created(res, await registry.installProvider(parse(addonInstallSchema, req.body), req.user!.id));
}

export async function update(req: Request, res: Response) {
  ok(res, await registry.updateProvider(param(req, 'id'), parse(addonUpdateSchema, req.body)));
}

export async function reorder(req: Request, res: Response) {
  ok(res, await registry.reorderProviders(parse(addonReorderSchema, req.body).ids));
}

export async function remove(req: Request, res: Response) {
  await registry.removeProvider(param(req, 'id'));
  ok(res, { removed: true });
}

export async function test(req: Request, res: Response) {
  ok(res, await registry.testProvider(param(req, 'id')));
}
