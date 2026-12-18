import type { Request, Response } from 'express';
import { metadataDetailsParamsSchema, metadataSearchQuerySchema, watchOptionsQuerySchema } from '@nexus/shared';
import { ok, param, parse } from '../lib/http.js';
import { metadataDetails, searchMetadata } from '../services/metadata/lookup.js';
import { watchOptions as findWatchOptions } from '../services/metadata/watchOptions.js';

export async function search(req: Request, res: Response) {
  const { q, type, page } = parse(metadataSearchQuerySchema, req.query);
  ok(res, await searchMetadata(q, type, page));
}

export async function details(req: Request, res: Response) {
  const { type, id } = parse(metadataDetailsParamsSchema, req.params);
  ok(res, await metadataDetails(type, id));
}

export async function watchOptions(req: Request, res: Response) {
  const { country } = parse(watchOptionsQuerySchema, req.query);
  ok(res, await findWatchOptions(param(req, 'id'), country));
}
