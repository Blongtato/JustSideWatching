import request from 'supertest';
import { createApp } from '../src/app.js';

export const app = createApp();
export const http = () => request(app);

export async function login(identifier: string, password = 'NexusDemo123') {
  const res = await http().post('/api/v1/auth/login').send({ identifier, password });
  if (res.status !== 200) throw new Error(`login failed for ${identifier}: ${res.status} ${JSON.stringify(res.body)}`);
  return { token: res.body.data.accessToken as string, user: res.body.data.user, cookies: res.headers['set-cookie'] as unknown as string[] };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

let counter = 0;
export async function newUser(prefix = 'tester') {
  const username = `${prefix}_${Date.now().toString(36)}${counter++}`;
  const res = await http().post('/api/v1/auth/register').send({ username, email: `${username}@test.local`, password: 'password123' });
  if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res.body)}`);
  return { token: res.body.data.accessToken as string, user: res.body.data.user, username };
}

export async function mediaId(q: string): Promise<string> {
  const r = await http().get('/api/v1/search').query({ q });
  return r.body.data.media[0].id;
}
