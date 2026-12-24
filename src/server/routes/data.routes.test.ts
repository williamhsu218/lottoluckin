import express from 'express';
import { createServer } from 'node:http';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDataRoutes } from './data.routes';
import { createLotteryRoutes } from './lottery.routes';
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

describe('data holiday closures routes', () => {
  const targetPreview = {
    latestDrawNum: '26018',
    latestDrawDate: '2026-02-11',
    targetDrawNum: '26019',
    targetDrawDate: '2026-02-25',
    skippedHolidayLabel: '2026年春节休市',
  };
  let closuresState: { closures: any[]; isCustomized: boolean; updatedAt: string | null } = {
    closures: [{ id: 'builtin-2026-spring-festival', label: '2026年春节休市', startDate: '2026-02-14', endDate: '2026-02-23', enabled: true, builtin: true }],
    isCustomized: false,
    updatedAt: null,
  };
  let server: ReturnType<typeof createServer>, base: string;
  let disabledServer: ReturnType<typeof createServer>, disabledBase: string;
  const getHolidayClosures = vi.fn(async () => closuresState);
  const saveHolidayClosures = vi.fn(async (closures: any[]) => {
    closuresState = { closures, isCustomized: true, updatedAt: '2026-12-24T00:00:00.000Z' };
    return closuresState;
  });
  const resetHolidayClosures = vi.fn(async () => {
    closuresState = {
      closures: [{ id: 'builtin-2026-spring-festival', label: '2026年春节休市', startDate: '2026-02-14', endDate: '2026-02-23', enabled: true, builtin: true }],
      isCustomized: false,
      updatedAt: null,
    };
    return closuresState;
  });
  const getTargetDrawContext = vi.fn(async () => targetPreview);

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/data', createDataRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: {
        enabled: true,
        getHolidayClosures,
        saveHolidayClosures,
        resetHolidayClosures,
        getTargetDrawContext,
      } as unknown as LocalStore,
    }));
    app.use(apiErrorHandler);
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    const disabledApp = express();
    disabledApp.use(express.json());
    disabledApp.use('/api/data', createDataRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: {
        enabled: false,
        getHolidayClosures,
        saveHolidayClosures,
        resetHolidayClosures,
        getTargetDrawContext,
      } as unknown as LocalStore,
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

  it('reads, validates, saves, and resets holiday closures with targetPreview', async () => {
    const initial = await fetch(`${base}/api/data/holiday-closures`);
    expect(initial.status).toBe(200);
    expect(initial.headers.get('cache-control')).toBe('no-store');
    expect(await initial.json()).toEqual({ ...closuresState, targetPreview });

    const bad = await fetch(`${base}/api/data/holiday-closures`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ closures: [{ id: 'bad', label: 'x', startDate: '2026-03-10', endDate: '2026-03-01', enabled: true }] }),
    });
    expect(bad.status).toBe(400);

    const next = [{ id: 'custom-1', label: '自定义休市', startDate: '2026-05-01', endDate: '2026-05-05', enabled: true, builtin: false }];
    const put = await fetch(`${base}/api/data/holiday-closures`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ closures: next }),
    });
    expect(put.status).toBe(200);
    expect(put.headers.get('cache-control')).toBe('no-store');
    expect(await put.json()).toMatchObject({ closures: next, isCustomized: true, targetPreview });

    const reset = await fetch(`${base}/api/data/holiday-closures/reset`, { method: 'POST' });
    expect(reset.status).toBe(200);
    expect(reset.headers.get('cache-control')).toBe('no-store');
    expect(await reset.json()).toMatchObject({ isCustomized: false, updatedAt: null, targetPreview });
  });

  it('returns 503 for holiday closures routes when localStore is disabled', async () => {
    expect((await fetch(`${disabledBase}/api/data/holiday-closures`)).status).toBe(503);
    expect((await fetch(`${disabledBase}/api/data/holiday-closures`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ closures: [] }),
    })).status).toBe(503);
    expect((await fetch(`${disabledBase}/api/data/holiday-closures/reset`, { method: 'POST' })).status).toBe(503);
  });
});

describe('lottery routes DISABLE_UPSTREAM_LOTTERY_REFRESH flag', () => {
  it('skips background upstream refresh when DISABLE_UPSTREAM_LOTTERY_REFRESH=true', async () => {
    const previous = process.env.DISABLE_UPSTREAM_LOTTERY_REFRESH;
    const refreshHistory = vi.fn(async () => ({ value: { list: [] }, sync: { state: 'cached' as const, fetched: 0 } }));
    const localDraw = { lotteryDrawNum: '26124', lotteryDrawTime: '2026-10-31', lotteryDrawResult: '01 02 03 04 05 01 02' };
    const app = express();
    app.use(express.json());
    app.use('/api/lottery', createLotteryRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: {
        enabled: true,
        listOfficialDraws: async () => [localDraw],
        upsertOfficialDraws: vi.fn(),
      } as unknown as LocalStore,
      historyService: { refreshHistory, getCachedHistory: () => ({ value: { list: [] } }) },
    }));
    app.use(apiErrorHandler);
    const srv = createServer(app);
    await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    try {
      process.env.DISABLE_UPSTREAM_LOTTERY_REFRESH = 'true';
      const offlineRes = await fetch(`${url}/api/lottery/history`);
      expect(offlineRes.status).toBe(200);
      expect((await offlineRes.json()).value.list).toEqual([localDraw]);
      expect(refreshHistory).not.toHaveBeenCalled();

      delete process.env.DISABLE_UPSTREAM_LOTTERY_REFRESH;
      const onlineRes = await fetch(`${url}/api/lottery/history`);
      expect(onlineRes.status).toBe(200);
      expect(refreshHistory).toHaveBeenCalledTimes(1);
    } finally {
      if (previous === undefined) delete process.env.DISABLE_UPSTREAM_LOTTERY_REFRESH;
      else process.env.DISABLE_UPSTREAM_LOTTERY_REFRESH = previous;
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });
});
