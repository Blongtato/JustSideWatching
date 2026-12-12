import type { Request, Response } from 'express';
import { changePasswordSchema, deleteAccountSchema, loginSchema, registerSchema } from '@nexus/shared';
import { created, ok, parse, userId } from '../lib/http.js';
import * as auth from '../services/auth.js';
import { getCurrentUser } from '../services/users.js';

export async function register(req: Request, res: Response) {
  const input = parse(registerSchema, req.body);
  created(res, await auth.register(req, res, input));
}

export async function login(req: Request, res: Response) {
  ok(res, await auth.login(req, res, parse(loginSchema, req.body)));
}

export async function refresh(req: Request, res: Response) {
  ok(res, await auth.refresh(req, res));
}

export async function logout(req: Request, res: Response) {
  await auth.logout(req, res);
  ok(res, { success: true });
}

export async function me(req: Request, res: Response) {
  ok(res, await getCurrentUser(userId(req)));
}

export async function changePassword(req: Request, res: Response) {
  const input = parse(changePasswordSchema, req.body);
  await auth.changePassword(userId(req), input.currentPassword, input.newPassword, req.cookies?.[auth.REFRESH_COOKIE]);
  ok(res, { success: true });
}

export async function deleteAccount(req: Request, res: Response) {
  const input = parse(deleteAccountSchema, req.body);
  await auth.deleteAccount(userId(req), input.password);
  auth.clearAuthCookies(res);
  ok(res, { success: true });
}
