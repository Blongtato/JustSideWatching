import rateLimit from 'express-rate-limit';
import { config } from '../lib/config.js';

const handler = (_req: unknown, res: import('express').Response) =>
  res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests, please slow down and try again shortly.' } });

const skip = () => config.RATE_LIMIT_DISABLED;

export const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: config.RATE_LIMIT_AUTH_MAX, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip });
export const sensitiveLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip });
export const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip });
export const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: config.RATE_LIMIT_API_MAX, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip });
