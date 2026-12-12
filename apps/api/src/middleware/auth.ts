import type { NextFunction, Request, Response } from 'express';
import { prisma } from '@nexus/database';
import { forbidden, unauthorized } from '../lib/errors.js';
import { verifyAccessToken } from '../services/tokens.js';

/**
 * Reads a Bearer access token if present and attaches the user. Never fails;
 * use requireAuth / requireAdmin to enforce. Disabled accounts are treated as anonymous.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const claims = verifyAccessToken(header.slice(7));
    if (claims) {
      const user = await prisma.user.findUnique({ where: { id: claims.sub }, select: { id: true, role: true, username: true, status: true } });
      if (user && user.status === 'ACTIVE') req.user = { id: user.id, role: user.role, username: user.username };
    }
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== 'ADMIN') return next(forbidden('Administrator access required'));
  next();
}
