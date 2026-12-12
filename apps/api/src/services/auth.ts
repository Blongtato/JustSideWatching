import bcrypt from 'bcrypt';
import type { Request, Response } from 'express';
import { prisma } from '@nexus/database';
import type { AuthResponse, LoginInput, RegisterInput } from '@nexus/shared';
import { config } from '../lib/config.js';
import { conflict, forbidden, unauthorized } from '../lib/errors.js';
import { randomToken, safeEqual, sha256, signAccessToken } from './tokens.js';
import { currentUserSelect, toCurrentUser } from './users.js';

export const REFRESH_COOKIE = 'nexus_rt';
export const CSRF_COOKIE = 'nexus_csrf';
export const CSRF_HEADER = 'x-csrf-token';
const REFRESH_PATH = '/api/v1/auth';

export const hashPassword = (password: string) => bcrypt.hash(password, config.BCRYPT_ROUNDS);

// A real hash at the configured cost, so failed logins for unknown users take as long as real ones.
let dummyHash: string | null = null;
const getDummyHash = () => (dummyHash ??= bcrypt.hashSync('nexus-timing-equalizer', config.BCRYPT_ROUNDS));
export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

function setAuthCookies(res: Response, refreshToken: string, csrfToken: string) {
  const maxAge = config.REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000;
  res.cookie(REFRESH_COOKIE, refreshToken, { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: config.COOKIE_SAMESITE, path: REFRESH_PATH, maxAge });
  // Double-submit CSRF token: readable by the SPA, echoed back in the X-CSRF-Token header.
  res.cookie(CSRF_COOKIE, csrfToken, { httpOnly: false, secure: config.COOKIE_SECURE, sameSite: config.COOKIE_SAMESITE, path: '/', maxAge });
}

export function clearAuthCookies(res: Response) {
  const opts = { secure: config.COOKIE_SECURE, sameSite: config.COOKIE_SAMESITE } as const;
  res.clearCookie(REFRESH_COOKIE, { ...opts, path: REFRESH_PATH });
  res.clearCookie(CSRF_COOKIE, { ...opts, path: '/' });
}

async function issueSession(req: Request, res: Response, userId: string): Promise<AuthResponse> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: currentUserSelect });
  const refreshToken = randomToken();
  const csrfToken = randomToken(24);
  await prisma.userSession.create({
    data: {
      userId,
      refreshTokenHash: sha256(refreshToken),
      csrfTokenHash: sha256(csrfToken),
      userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
      ip: req.ip ?? null,
      expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000),
    },
  });
  setAuthCookies(res, refreshToken, csrfToken);
  return { user: toCurrentUser(user), accessToken: signAccessToken(user), csrfToken, expiresIn: config.ACCESS_TOKEN_TTL_SECONDS };
}

export async function register(req: Request, res: Response, input: RegisterInput): Promise<AuthResponse> {
  const existing = await prisma.user.findFirst({ where: { OR: [{ username: input.username }, { email: input.email }] }, select: { username: true, email: true } });
  if (existing?.username === input.username) throw conflict('That username is already taken', 'USERNAME_TAKEN');
  if (existing?.email === input.email) throw conflict('An account with that email already exists', 'EMAIL_TAKEN');
  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: {
      username: input.username,
      email: input.email,
      passwordHash,
      profile: { create: { displayName: input.displayName ?? input.username } },
    },
  });
  return issueSession(req, res, user.id);
}

export async function login(req: Request, res: Response, input: LoginInput): Promise<AuthResponse> {
  const user = await prisma.user.findFirst({ where: { OR: [{ username: input.identifier }, { email: input.identifier }] } });
  // Always run bcrypt to keep timing similar for unknown users.
  const valid = await verifyPassword(input.password, user?.passwordHash ?? getDummyHash());
  if (!user || !valid) throw unauthorized('Incorrect username/email or password', 'INVALID_CREDENTIALS');
  if (user.status === 'DISABLED') throw forbidden('This account has been disabled', 'ACCOUNT_DISABLED');
  return issueSession(req, res, user.id);
}

/** Rotates the refresh token. Requires the refresh cookie plus a matching double-submit CSRF token. */
export async function refresh(req: Request, res: Response): Promise<AuthResponse> {
  const token = req.cookies?.[REFRESH_COOKIE];
  const csrfHeader = req.get(CSRF_HEADER);
  const csrfCookie = req.cookies?.[CSRF_COOKIE];
  if (!token) throw unauthorized('No active session', 'NO_SESSION');
  if (!csrfHeader || !csrfCookie || !safeEqual(csrfHeader, csrfCookie)) throw forbidden('CSRF validation failed', 'CSRF_FAILED');

  const session = await prisma.userSession.findUnique({ where: { refreshTokenHash: sha256(token) }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    clearAuthCookies(res);
    throw unauthorized('Session expired, please sign in again', 'SESSION_EXPIRED');
  }
  if (!safeEqual(session.csrfTokenHash, sha256(csrfHeader))) throw forbidden('CSRF validation failed', 'CSRF_FAILED');
  if (session.user.status === 'DISABLED') {
    await prisma.userSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    clearAuthCookies(res);
    throw forbidden('This account has been disabled', 'ACCOUNT_DISABLED');
  }
  const newRefresh = randomToken();
  const newCsrf = randomToken(24);
  await prisma.userSession.update({
    where: { id: session.id },
    data: { refreshTokenHash: sha256(newRefresh), csrfTokenHash: sha256(newCsrf), lastUsedAt: new Date() },
  });
  setAuthCookies(res, newRefresh, newCsrf);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: session.userId }, select: currentUserSelect });
  return { user: toCurrentUser(user), accessToken: signAccessToken(user), csrfToken: newCsrf, expiresIn: config.ACCESS_TOKEN_TTL_SECONDS };
}

export async function logout(req: Request, res: Response) {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (token) await prisma.userSession.updateMany({ where: { refreshTokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } });
  clearAuthCookies(res);
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string, keepSessionToken?: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw unauthorized('Current password is incorrect', 'INVALID_CREDENTIALS');
  await prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(newPassword) } });
  // Sign out every other device.
  await prisma.userSession.updateMany({
    where: { userId, revokedAt: null, ...(keepSessionToken ? { NOT: { refreshTokenHash: sha256(keepSessionToken) } } : {}) },
    data: { revokedAt: new Date() },
  });
}

export async function deleteAccount(userId: string, password: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await verifyPassword(password, user.passwordHash))) throw unauthorized('Password is incorrect', 'INVALID_CREDENTIALS');
  await prisma.user.delete({ where: { id: userId } });
}
