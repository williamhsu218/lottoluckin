import express from 'express';
import { createServer } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGenerationRoutes } from './generation.routes';
import { apiErrorHandler } from '../http-errors';
import type { AdminAuthService } from '../admin-auth';
import type { GenerationExecutor } from '../generation-executor';
import type { LocalStore } from '../local-store';
import { createRequestRateLimiter } from '../middlewares/rate-limit.middleware';
import { PACKAGES } from '../../shared/lottery';

describe('generation remains local when upstream refresh is stalled', () => {
  const localResult = { lotteryDrawNum: '26124', lotteryDrawTime: '2026-10-31', lotteryDrawResult: '12 14 18 22 27 01 09' };
  const target = { targetDrawNum: '26125', targetDrawDate: '2026-11-02' };
  const refreshHistory = vi.fn(() => new Promise<any>(() => {}));
  const upsertOfficialDraws = vi.fn();
  const getTargetDrawContext = vi.fn().mockResolvedValue(target);
  const purchasedDrawsForTarget = vi.fn().mockResolvedValue([]);
  let server: ReturnType<typeof createServer>, base: string;
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/generate', createGenerationRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: { enabled: true, listOfficialDraws: async () => [localResult], getTargetDrawContext,
        purchasedDrawsForTarget, upsertOfficialDraws } as unknown as LocalStore,
      historyService: { refreshHistory, getCachedHistory: () => ({ value: { list: [] } }) },
    }));
    app.use(apiErrorHandler);
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  beforeEach(() => {
    vi.clearAllMocks();
    getTargetDrawContext.mockResolvedValue(target);
    purchasedDrawsForTarget.mockResolvedValue([]);
  });
  afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

  it.each(['stats', 'random', 'iching'])('%s generates from the local snapshot without refreshing or accepting client history', async mode => {
    const response = await fetch(`${base}/api/generate`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4000),
      body: JSON.stringify({ mode, pkg: PACKAGES.find(p => p.id === 'p_1'), results: [
        { ...localResult, lotteryDrawNum: '26999' },
      ] }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.draws).toHaveLength(1);
    expect(body.generation).toMatchObject({ ...target, historyCutoffDrawNum: '26124', historySampleSize: 1 });
    if (mode === 'stats') expect(body.historyResults).toEqual([localResult]);
    expect(refreshHistory).not.toHaveBeenCalled();
    expect(upsertOfficialDraws).not.toHaveBeenCalled();
  });

  it('succeeds when results is completely omitted from POST /api/generate', async () => {
    const response = await fetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'random', pkg: PACKAGES.find(p => p.id === 'p_1') }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.draws).toHaveLength(1);
    expect(body.generation).toMatchObject({ ...target, historyCutoffDrawNum: '26124', historySampleSize: 1 });
  });

  it('still fails closed when the local target issue is unavailable', async () => {
    getTargetDrawContext.mockResolvedValueOnce(null);
    const response = await fetch(`${base}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'stats', pkg: PACKAGES.find(p => p.id === 'p_1'), results: [] }),
    });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain('目标期');
    expect(refreshHistory).not.toHaveBeenCalled();
  });

  it('rerolls only the requested index and excludes remaining lines plus purchased pool', async () => {
    const purchased = [{ front: [1, 2, 3, 4, 5], back: [1, 2] }];
    const draws = [
      { front: [6, 7, 8, 9, 10], back: [3, 4] },
      { front: [11, 12, 13, 14, 15], back: [5, 6] },
      { front: [16, 17, 18, 19, 20], back: [7, 8] },
      { front: [21, 22, 23, 24, 25], back: [9, 10] },
      { front: [26, 27, 28, 29, 30], back: [11, 12] },
    ];
    purchasedDrawsForTarget.mockResolvedValueOnce(purchased);
    const response = await fetch(`${base}/api/generate/reroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packageId: 'p_5',
        draws,
        index: 2,
        targetDrawNum: target.targetDrawNum,
        targetDrawDate: target.targetDrawDate,
      }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.rerolledIndex).toBe(2);
    expect(body.strategyVersion).toBe('random-deduplicated-v2');
    expect(body.probabilityReceiptInvalidated).toBe(true);
    expect(body.draws).toHaveLength(5);
    expect(body.draws[0]).toEqual(draws[0]);
    expect(body.draws[1]).toEqual(draws[1]);
    expect(body.draws[3]).toEqual(draws[3]);
    expect(body.draws[4]).toEqual(draws[4]);
    expect(body.draws[2]).not.toEqual(purchased[0]);
    expect(body.generation).toMatchObject({
      strategyVersion: 'random-deduplicated-v2',
      targetDrawNum: target.targetDrawNum,
      targetDrawDate: target.targetDrawDate,
      diagnostics: { rerolledLine: 2, probabilityReceiptInvalidated: true },
    });
  });

  it('rejects reroll with 409 on target draw mismatch and 400 on bad index or package shape', async () => {
    const draws = [
      { front: [6, 7, 8, 9, 10], back: [3, 4] },
      { front: [11, 12, 13, 14, 15], back: [5, 6] },
      { front: [16, 17, 18, 19, 20], back: [7, 8] },
      { front: [21, 22, 23, 24, 25], back: [9, 10] },
      { front: [26, 27, 28, 29, 30], back: [11, 12] },
    ];
    const stale = await fetch(`${base}/api/generate/reroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packageId: 'p_5',
        draws,
        index: 0,
        targetDrawNum: '26124',
        targetDrawDate: '2026-10-31',
      }),
    });
    expect(stale.status).toBe(409);

    const badIndex = await fetch(`${base}/api/generate/reroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packageId: 'p_5',
        draws,
        index: 5,
        targetDrawNum: target.targetDrawNum,
        targetDrawDate: target.targetDrawDate,
      }),
    });
    expect(badIndex.status).toBe(400);

    const badShape = await fetch(`${base}/api/generate/reroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packageId: 'p_1',
        draws,
        index: 0,
        targetDrawNum: target.targetDrawNum,
        targetDrawDate: target.targetDrawDate,
      }),
    });
    expect(badShape.status).toBe(400);
  });

  it('delegates to generationExecutor, maps infeasible reroll to 409, and enforces rate limiting with Retry-After', async () => {
    const reroll = vi.fn().mockRejectedValueOnce(new Error('Unable to create a unique random portfolio'));
    const executor: GenerationExecutor = {
      generate: vi.fn(),
      analyze: vi.fn(),
      reroll,
      close: vi.fn(),
    };
    const app = express();
    app.use(express.json());
    app.use('/api/generate', createGenerationRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: {
        enabled: true,
        listOfficialDraws: async () => [localResult],
        getTargetDrawContext: async () => target,
        purchasedDrawsForTarget: async () => [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      } as unknown as LocalStore,
      generationExecutor: executor,
      generationRateLimiter: createRequestRateLimiter({
        windowMs: 60_000,
        maxRequests: 1,
        errorMessage: '号码计算请求过于频繁，请稍后再试',
      }),
    }));
    app.use(apiErrorHandler);
    const limitedServer = createServer(app);
    await new Promise<void>(resolve => limitedServer.listen(0, '127.0.0.1', resolve));
    const limitedBase = `http://127.0.0.1:${(limitedServer.address() as any).port}`;
    try {
      const first = await fetch(`${limitedBase}/api/generate/reroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packageId: 'p_1',
          draws: [{ front: [6, 7, 8, 9, 10], back: [3, 4] }],
          index: 0,
          targetDrawNum: target.targetDrawNum,
          targetDrawDate: target.targetDrawDate,
        }),
      });
      expect(first.status).toBe(409);
      expect((await first.json()).error).toBe('无法在当前约束下生成不重复替换号码，请重新生成整票');
      expect(reroll).toHaveBeenCalledWith({
        pkg: PACKAGES.find(p => p.id === 'p_1'),
        excludedDraws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
        fixedDraws: [null],
      });

      const second = await fetch(`${limitedBase}/api/generate/reroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packageId: 'p_1',
          draws: [{ front: [6, 7, 8, 9, 10], back: [3, 4] }],
          index: 0,
          targetDrawNum: target.targetDrawNum,
          targetDrawDate: target.targetDrawDate,
        }),
      });
      expect(second.status).toBe(429);
      expect(Number(second.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    } finally {
      await new Promise<void>(resolve => limitedServer.close(() => resolve()));
    }
  });
});
