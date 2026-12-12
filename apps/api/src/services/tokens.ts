import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../lib/config.js';

export interface AccessClaims { sub: string; role: 'USER' | 'ADMIN'; username: string; typ: 'access' }
export interface StreamClaims { sub: string; sid: string; typ: 'stream' }

export function signAccessToken(user: { id: string; role: 'USER' | 'ADMIN'; username: string }): string {
  return jwt.sign({ role: user.role, username: user.username, typ: 'access' }, config.JWT_ACCESS_SECRET, {
    subject: user.id,
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    issuer: 'nexus',
  });
}

export function verifyAccessToken(token: string): AccessClaims | null {
  try {
    const p = jwt.verify(token, config.JWT_ACCESS_SECRET, { issuer: 'nexus' }) as jwt.JwtPayload;
    if (p.typ !== 'access' || typeof p.sub !== 'string') return null;
    return { sub: p.sub, role: p.role, username: p.username, typ: 'access' };
  } catch {
    return null;
  }
}

/** Short-lived token scoped to a single streaming session, used in media URLs (video elements cannot send headers). */
export function signStreamToken(userId: string, sessionId: string): string {
  return jwt.sign({ sid: sessionId, typ: 'stream' }, config.JWT_REFRESH_SECRET, {
    subject: userId,
    expiresIn: config.STREAM_TOKEN_TTL_SECONDS,
    issuer: 'nexus',
  });
}

export function verifyStreamToken(token: string): StreamClaims | null {
  try {
    const p = jwt.verify(token, config.JWT_REFRESH_SECRET, { issuer: 'nexus' }) as jwt.JwtPayload;
    if (p.typ !== 'stream' || typeof p.sub !== 'string' || typeof p.sid !== 'string') return null;
    return { sub: p.sub, sid: p.sid, typ: 'stream' };
  } catch {
    return null;
  }
}

export const randomToken = (bytes = 48) => randomBytes(bytes).toString('base64url');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
