import express from 'express';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createGenerationRoutes } from './generation.routes';
import { apiErrorHandler } from '../http-errors';
import type { AdminAuthService } from '../admin-auth';
import type { LocalStore } from '../local-store';
import { PACKAGES } from '../../shared/lottery';

describe('generation remains local when upstream refresh is stalled', () => {
  const localResult = { lotteryDrawNum: '26124', lotteryDrawTime: '2026-10-31', lotteryDrawResult: '12 14 18 22 27 01 09' };
  const target = { targetDrawNum: '26125', targetDrawDate: '2026-11-02' };
  const refreshHistory = vi.fn(() => new Promise<any>(() => {}));
  const upsertOfficialDraws = vi.fn();
  const getTargetDrawContext = vi.fn().mockResolvedValue(target);
  let server: ReturnType<typeof createServer>, base: string;
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/generate', createGenerationRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: { enabled: true, listOfficialDraws: async () => [localResult], getTargetDrawContext,
        purchasedDrawsForTarget: async () => [], upsertOfficialDraws } as unknown as LocalStore,
      historyService: { refreshHistory, getCachedHistory: () => ({ value: { list: [] } }) },
    }));
    app.use(apiErrorHandler);
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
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

  it('still fails closed when the local target issue is unavailable', async () => {
    getTargetDrawContext.mockResolvedValueOnce(null);
    const response = await fetch(`${base}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'stats', pkg: PACKAGES.find(p => p.id === 'p_1'), results: [] }),
    });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain('目标期');
    expect(refreshHistory).not.toHaveBeenCalled();
  });
});
