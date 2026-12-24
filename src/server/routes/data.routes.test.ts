import express from 'express';
import { createServer } from 'node:http';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDataRoutes } from './data.routes';
import { apiErrorHandler } from '../http-errors';
import type { AdminAuthService } from '../admin-auth';
import { createLocalStore, type LocalStore } from '../local-store';
import { DEFAULT_USER_PREFERENCES } from '../../shared/user-preferences';

describe('data preferences routes', () => {
  let stored: { preferences: typeof DEFAULT_USER_PREFERENCES | null; updatedAt: string | null } = {
    preferences: null,
    updatedAt: null,
  };
  let server: ReturnType<typeof createServer>, base: string;
  let disabledServer: ReturnType<typeof createServer>, disabledBase: string;
  const getUserPreferences = vi.fn(async () => stored);
  const saveUserPreferences = vi.fn(async (preferences: typeof DEFAULT_USER_PREFERENCES) => {
    stored = { preferences, updatedAt: '2026-12-24T00:00:00.000Z' };
    return { preferences, updatedAt: '2026-12-24T00:00:00.000Z' };
  });

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/data', createDataRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: { enabled: true, getUserPreferences, saveUserPreferences } as unknown as LocalStore,
    }));
    app.use(apiErrorHandler);
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    const disabledApp = express();
    disabledApp.use(express.json());
    disabledApp.use('/api/data', createDataRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: { enabled: false, getUserPreferences, saveUserPreferences } as unknown as LocalStore,
    }));
    disabledApp.use(apiErrorHandler);
    disabledServer = createServer(disabledApp);
    await new Promise<void>(resolve => disabledServer.listen(0, '127.0.0.1', resolve));
    disabledBase = `http://127.0.0.1:${(disabledServer.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await new Promise<void>(resolve => disabledServer.close(() => resolve()));
  });

  it('returns null before first save, persists valid preferences, and rejects invalid payloads', async () => {
    const empty = await fetch(`${base}/api/data/preferences`);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ preferences: null, updatedAt: null });

    const invalid = await fetch(`${base}/api/data/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...DEFAULT_USER_PREFERENCES, defaultPackageId: 'invalid' }),
    });
    expect(invalid.status).toBe(400);

    const next = { ...DEFAULT_USER_PREFERENCES, defaultPackageId: 'p_66', backtestDefaultYears: 0 };
    const saved = await fetch(`${base}/api/data/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ preferences: next, updatedAt: '2026-12-24T00:00:00.000Z' });

    const readBack = await fetch(`${base}/api/data/preferences`);
    expect(await readBack.json()).toEqual({ preferences: next, updatedAt: '2026-12-24T00:00:00.000Z' });
  });

  it('returns 503 when localStore is disabled', async () => {
    expect((await fetch(`${disabledBase}/api/data/preferences`)).status).toBe(503);
    const put = await fetch(`${disabledBase}/api/data/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(DEFAULT_USER_PREFERENCES),
    });
    expect(put.status).toBe(503);
  });
});

describe('localStore purchasedDrawsForTarget SQL filter', () => {
  it('filters by target_draw_num = $1 with null/empty fallback and keeps databaseUrl disabled when omitted', async () => {
    expect(createLocalStore({ databaseUrl: '' }).enabled).toBe(false);

    const matchDraw = { front: [1, 2, 3, 4, 5], back: [1, 2] };
    const legacyAfterDraw = { front: [6, 7, 8, 9, 10], back: [3, 4] };
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({
      rows: [
        {
          front: JSON.stringify([matchDraw]),
          draws: [matchDraw],
          metadata: { target_draw_num: '26107' },
          created_at: '2026-09-01T00:00:00.000Z',
        },
        {
          front: JSON.stringify([legacyAfterDraw]),
          draws: [legacyAfterDraw],
          metadata: { target_draw_num: '' },
          created_at: '2026-09-16T14:00:00.000Z',
        },
        {
          front: JSON.stringify([{ front: [11, 12, 13, 14, 15], back: [5, 6] }]),
          draws: [{ front: [11, 12, 13, 14, 15], back: [5, 6] }],
          metadata: null,
          created_at: '2026-09-16T12:00:00.000Z',
        },
      ],
    }));

    const store = createLocalStore({ pool: { query } as unknown as Pool });
    expect(store.enabled).toBe(true);

    const result = await store.purchasedDrawsForTarget({
      latestDrawNum: '26106',
      latestDrawDate: '2026-09-16',
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
    });

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual(['26107']);
    expect(sql).toMatch(/metadata->>'target_draw_num'\s*=\s*\$1/i);
    expect(sql).toMatch(/metadata->>'target_draw_num'\s+is\s+null/i);
    expect(sql).toMatch(/metadata->>'target_draw_num'\s*=\s*''/i);
    expect(result).toEqual([matchDraw, legacyAfterDraw]);
  });

  it('does not call end() on an externally injected pool when close() is invoked', async () => {
    const end = vi.fn(async () => {});
    const store = createLocalStore({ pool: { query: vi.fn(), end } as unknown as Pool });

    await store.close();

    expect(end).not.toHaveBeenCalled();
  });
});
