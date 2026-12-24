import express from 'express';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSecurityHeadersMiddleware } from './security-headers.middleware';

describe('security headers middleware', () => {
  let prodServer: ReturnType<typeof createServer>, prodUrl: string;
  let devServer: ReturnType<typeof createServer>, devUrl: string;

  beforeAll(async () => {
    const prodApp = express();
    prodApp.disable('x-powered-by');
    prodApp.use(createSecurityHeadersMiddleware({ isProduction: true }));
    prodApp.get('/ping', (_req, res) => res.json({ ok: true }));
    prodServer = createServer(prodApp);
    await new Promise<void>(resolve => prodServer.listen(0, '127.0.0.1', resolve));
    prodUrl = `http://127.0.0.1:${(prodServer.address() as { port: number }).port}`;

    const devApp = express();
    devApp.disable('x-powered-by');
    devApp.use(createSecurityHeadersMiddleware({ isProduction: false }));
    devApp.get('/ping', (_req, res) => res.json({ ok: true }));
    devServer = createServer(devApp);
    await new Promise<void>(resolve => devServer.listen(0, '127.0.0.1', resolve));
    devUrl = `http://127.0.0.1:${(devServer.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => prodServer.close(() => resolve()));
    await new Promise<void>(resolve => devServer.close(() => resolve()));
  });

  it('sets strict production security headers and omits X-Powered-By', async () => {
    const res = await fetch(`${prodUrl}/ping`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()');
    const csp = res.headers.get('content-security-policy') || '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('relaxes CSP for Vite HMR in development mode', async () => {
    const res = await fetch(`${devUrl}/ping`);
    const csp = res.headers.get('content-security-policy') || '';
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain('ws:');
  });
});
