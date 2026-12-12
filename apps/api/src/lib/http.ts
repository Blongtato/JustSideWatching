import type { Request, Response } from 'express';
import type { ZodTypeAny, z } from 'zod';
import type { PaginationMeta } from '@nexus/shared';
import { unauthorized } from './errors.js';

export function ok<T>(res: Response, data: T, meta?: PaginationMeta, status = 200) {
  return res.status(status).json(meta ? { data, meta } : { data });
}

export function created<T>(res: Response, data: T) {
  return ok(res, data, undefined, 201);
}

export function paginationMeta(page: number, pageSize: number, total: number): PaginationMeta {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return { page, pageSize, total, totalPages, hasMore: page < totalPages };
}

/** Parses input with a Zod schema; ZodErrors are turned into 400 responses by the error handler. */
export function parse<S extends ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  return schema.parse(input);
}

export function userId(req: Request): string {
  if (!req.user) throw unauthorized();
  return req.user.id;
}

export function param(req: Request, name: string): string {
  const v = req.params[name];
  return Array.isArray(v) ? v[0] : String(v ?? '');
}
