import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAdminAuthService } from '../admin-auth';
import { createApp } from '../app';
import { createLocalStore } from '../local-store';

describe('server API routes integration', () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl: string;

  beforeAll(async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-routes-test-'));
    const adminAuth = createAdminAuthService({
      dataDir,
      defaultUsername: 'test-admin',
      defaultPassword: 'initial-test-password',
    });
    const localStore = createLocalStore({ databaseUrl: '' }); // in-memory/disabled mode

    await adminAuth.initialize();

    const app = await createApp({
      adminAuth,
      localStore,
      enableStaticOrVite: false,
    });

    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  it('GET /api/health returns health status and security headers', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('lottoluck');
  });

  it('GET /api/auth/session returns unauthenticated when no cookie', async () => {
    const res = await fetch(`${baseUrl}/api/auth/session`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ authenticated: false });
  });

  it('POST /api/auth/login rejects wrong credentials', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'test-admin', password: 'wrongpassword' }),
    });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('用户名或密码错误');
  });

  it('authenticates successfully, verifies session with cookie, and logs out', async () => {
    // 1. Login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'test-admin', password: 'initial-test-password' }),
    });
    expect(loginRes.status).toBe(200);
    const cookieHeader = loginRes.headers.get('set-cookie');
    expect(cookieHeader).toContain('lottoluck_admin_session=');

    const cookie = cookieHeader?.split(';')[0] || '';

    // 2. Session with cookie
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: cookie },
    });
    expect(sessionRes.status).toBe(200);
    const sessionBody = await sessionRes.json();
    expect(sessionBody).toEqual({
      authenticated: true,
      username: 'test-admin',
      mustChangePassword: true,
    });

    // 3. Logout
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    // 4. Session after logout
    const postLogoutSession = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: cookie },
    });
    expect(await postLogoutSession.json()).toEqual({ authenticated: false });
  });

  it('blocks unauthenticated access to number generation', async () => {
    const res = await fetch(`${baseUrl}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toContain('请先登录管理员账号');
  });

  it('no longer exposes model-provider settings or the legacy AI endpoint', async () => {
    for (const route of ['/api/settings/llm', '/api/settings/llm/test', '/api/ai/generate']) {
      const res = await fetch(`${baseUrl}${route}`, { method: route.endsWith('llm') ? 'GET' : 'POST' });
      expect(res.status).toBe(404);
    }
  });

  it('returns 404 for unknown API routes', async () => {
    const res = await fetch(`${baseUrl}/api/nonexistent-route-12345`);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe('API route not found');
  });
});
