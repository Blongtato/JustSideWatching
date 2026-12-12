import { describe, expect, it } from 'vitest';
import { auth, http, login, newUser } from './helpers.js';

const cookieValue = (cookies: string[], name: string) => cookies.find((c) => c.startsWith(`${name}=`))?.split(';')[0].split('=')[1];

describe('account registration', () => {
  it('registers a user, returns an access token and sets a secure refresh cookie', async () => {
    const res = await http().post('/api/v1/auth/register').send({ username: 'New_Viewer', email: 'new.viewer@test.local', password: 'watching123' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.username).toBe('new_viewer');
    expect(res.body.data.accessToken).toBeTypeOf('string');
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const rt = cookies.find((c) => c.startsWith('nexus_rt='))!;
    expect(rt).toMatch(/HttpOnly/i);
    expect(rt).toMatch(/SameSite=Strict/i);
    expect(res.body.data.user).not.toHaveProperty('passwordHash');
  });

  it('rejects duplicate usernames and emails', async () => {
    const a = await http().post('/api/v1/auth/register').send({ username: 'alex', email: 'other@test.local', password: 'watching123' });
    expect(a.status).toBe(409);
    expect(a.body.error.code).toBe('USERNAME_TAKEN');
    const b = await http().post('/api/v1/auth/register').send({ username: 'someone_new', email: 'alex@nexus.local', password: 'watching123' });
    expect(b.status).toBe(409);
    expect(b.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('validates input server-side', async () => {
    const res = await http().post('/api/v1/auth/register').send({ username: 'a b', email: 'nope', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['username', 'email', 'password']));
  });
});

describe('login and authentication', () => {
  it('logs in with username or email and returns the current user', async () => {
    const byName = await http().post('/api/v1/auth/login').send({ identifier: 'alex', password: 'NexusDemo123' });
    expect(byName.status).toBe(200);
    const byEmail = await http().post('/api/v1/auth/login').send({ identifier: 'ALEX@nexus.local', password: 'NexusDemo123' });
    expect(byEmail.status).toBe(200);
    const me = await http().get('/api/v1/auth/me').set(auth(byName.body.data.accessToken));
    expect(me.status).toBe(200);
    expect(me.body.data.username).toBe('alex');
  });

  it('rejects bad credentials without revealing which part was wrong', async () => {
    const res = await http().post('/api/v1/auth/login').send({ identifier: 'alex', password: 'wrong-password1' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    const unknown = await http().post('/api/v1/auth/login').send({ identifier: 'nobody_here', password: 'wrong-password1' });
    expect(unknown.body.error.message).toBe(res.body.error.message);
  });

  it('rotates refresh tokens only with a valid CSRF token, and logout revokes the session', async () => {
    const { cookies } = await login('sam');
    const csrf = cookieValue(cookies, 'nexus_csrf')!;
    const cookieHeader = cookies.map((c) => c.split(';')[0]).join('; ');
    const noCsrf = await http().post('/api/v1/auth/refresh').set('Cookie', cookieHeader);
    expect(noCsrf.status).toBe(403);
    const ok = await http().post('/api/v1/auth/refresh').set('Cookie', cookieHeader).set('X-CSRF-Token', csrf);
    expect(ok.status).toBe(200);
    expect(ok.body.data.accessToken).toBeTypeOf('string');
    // The old refresh token is no longer valid after rotation.
    const replay = await http().post('/api/v1/auth/refresh').set('Cookie', cookieHeader).set('X-CSRF-Token', csrf);
    expect(replay.status).toBe(401);
    const rotated = (ok.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
    await http().post('/api/v1/auth/logout').set('Cookie', rotated);
    const afterLogout = await http().post('/api/v1/auth/refresh').set('Cookie', rotated).set('X-CSRF-Token', cookieValue(ok.headers['set-cookie'] as unknown as string[], 'nexus_csrf')!);
    expect(afterLogout.status).toBe(401);
  });

  it('changes password and deletes accounts after re-authentication', async () => {
    const u = await newUser('pwchange');
    const bad = await http().post('/api/v1/auth/password').set(auth(u.token)).send({ currentPassword: 'nope', newPassword: 'newpassword9' });
    expect(bad.status).toBe(401);
    const good = await http().post('/api/v1/auth/password').set(auth(u.token)).send({ currentPassword: 'password123', newPassword: 'newpassword9' });
    expect(good.status).toBe(200);
    expect((await http().post('/api/v1/auth/login').send({ identifier: u.username, password: 'newpassword9' })).status).toBe(200);
    const del = await http().delete('/api/v1/auth/account').set(auth(u.token)).send({ password: 'newpassword9' });
    expect(del.status).toBe(200);
    expect((await http().get('/api/v1/auth/me').set(auth(u.token))).status).toBe(401);
  });
});

describe('protected routes and roles', () => {
  it('requires authentication for personal data', async () => {
    for (const path of ['/api/v1/library', '/api/v1/history', '/api/v1/notifications', '/api/v1/progress/continue', '/api/v1/auth/me']) {
      const res = await http().get(path);
      expect(res.status, path).toBe(401);
    }
    expect((await http().get('/api/v1/library').set(auth('not-a-token'))).status).toBe(401);
  });

  it('restricts the admin API to administrators', async () => {
    const user = await login('alex');
    expect((await http().get('/api/v1/admin/overview').set(auth(user.token))).status).toBe(403);
    const admin = await login('admin', 'NexusAdmin123');
    const res = await http().get('/api/v1/admin/overview').set(auth(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.data.users).toBeGreaterThanOrEqual(6);
  });

  it('blocks disabled accounts', async () => {
    const admin = await login('admin', 'NexusAdmin123');
    const u = await newUser('disable');
    await http().patch(`/api/v1/admin/users/${u.user.id}`).set(auth(admin.token)).send({ status: 'DISABLED' });
    expect((await http().get('/api/v1/auth/me').set(auth(u.token))).status).toBe(401);
    const login2 = await http().post('/api/v1/auth/login').send({ identifier: u.username, password: 'password123' });
    expect(login2.status).toBe(403);
    expect(login2.body.error.code).toBe('ACCOUNT_DISABLED');
  });
});
