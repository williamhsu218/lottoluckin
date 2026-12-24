import express from 'express';
import { createServer } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGenerationRoutes } from './generation.routes';
import { createHistoryRoutes } from './history.routes';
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

  it('atomically persists on POST /api/generate, /reroll, and /probability when persist=true and keeps persist=false unchanged', async () => {
    const persistedRecords: any[] = [];
    const saveGeneratedTicket = vi.fn(async ({ historyInput, generationInput }: any) => {
      const record = {
        id: `00000000-0000-4000-8000-${String(persistedRecords.length + 1).padStart(12, '0')}`,
        user_id: null,
        source_system: 'local',
        front: historyInput.front,
        back: historyInput.back || '[]',
        excluded: historyInput.excluded || '{}',
        purchased: false,
        created_at: '2026-12-24T00:00:00.000Z',
        draws: historyInput.draws,
        metadata: historyInput.metadata,
      };
      persistedRecords.push({ record, generationInput });
      return { record, target };
    });
    const app = express();
    app.use(express.json());
    app.use('/api/generate', createGenerationRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: {
        enabled: true,
        listOfficialDraws: async () => [localResult],
        getTargetDrawContext: async () => target,
        purchasedDrawsForTarget: async () => [],
        saveGeneratedTicket,
      } as unknown as LocalStore,
    }));
    app.use(apiErrorHandler);
    const persistServer = createServer(app);
    await new Promise<void>(resolve => persistServer.listen(0, '127.0.0.1', resolve));
    const persistBase = `http://127.0.0.1:${(persistServer.address() as any).port}`;
    try {
      const pkg = PACKAGES.find(p => p.id === 'p_5')!;
      const genRes = await fetch(`${persistBase}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'stats', pkg, objective: 'any_prize', persist: true }),
      });
      expect(genRes.status).toBe(201);
      const genBody = await genRes.json();
      expect(genBody.persistedSource).toBe('coverage_engine');
      expect(genBody.persistedSourceDetail).toBe('目标期联合覆盖优化 · 历史开奖不参与概率加权');
      expect(genBody.record.id).toBe('00000000-0000-4000-8000-000000000001');
      expect(JSON.parse(genBody.record.excluded)).toMatchObject({
        mode: 'stats',
        package_id: 'p_5',
        source: 'coverage_engine',
        ticket_revision: 1,
        target_draw_num: target.targetDrawNum,
      });

      const rerollRes = await fetch(`${persistBase}/api/generate/reroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packageId: 'p_5',
          draws: genBody.draws,
          index: 1,
          targetDrawNum: target.targetDrawNum,
          targetDrawDate: target.targetDrawDate,
          persist: true,
          mode: 'stats',
          revision: 2,
          parentRecordId: genBody.record.id,
          objective: 'any_prize',
        }),
      });
      expect(rerollRes.status).toBe(201);
      const rerollBody = await rerollRes.json();
      expect(rerollBody.source).toBe('random_engine');
      expect(rerollBody.record.id).toBe('00000000-0000-4000-8000-000000000002');
      expect(JSON.parse(rerollBody.record.excluded)).toMatchObject({
        mode: 'stats',
        source: 'random_local',
        ticket_revision: 2,
        parent_record_id: genBody.record.id,
      });

      const probRes = await fetch(`${persistBase}/api/generate/probability`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draws: rerollBody.draws,
          targetDrawNum: target.targetDrawNum,
          targetDrawDate: target.targetDrawDate,
          objective: 'any_prize',
          persist: true,
          packageId: 'p_5',
          mode: 'stats',
          source: 'random_local',
          sourceDetail: '单组重抽 · 第 2 组',
          strategyVersion: 'random-deduplicated-v2',
          revision: 3,
          parentRecordId: rerollBody.record.id,
        }),
      });
      expect(probRes.status).toBe(201);
      const probBody = await probRes.json();
      expect(probBody.generation.strategyVersion).toBe('random-deduplicated-v2');
      expect(probBody.record.id).toBe('00000000-0000-4000-8000-000000000003');
      expect(JSON.parse(probBody.record.excluded)).toMatchObject({
        ticket_revision: 3,
        parent_record_id: rerollBody.record.id,
      });
      expect(persistedRecords[2].generationInput.strategyVersion).toBe('random-deduplicated-v2');

      const nonPersistGen = await fetch(`${persistBase}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'random', pkg, persist: false }),
      });
      expect(nonPersistGen.status).toBe(200);
      const nonPersistGenBody = await nonPersistGen.json();
      expect(nonPersistGenBody.record).toBeUndefined();
      expect(nonPersistGenBody.generation.diagnostics.lockedLines).toBeUndefined();

      const badPersistFlag = await fetch(`${persistBase}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'random', pkg, persist: 'yes' }),
      });
      expect(badPersistFlag.status).toBe(400);
      expect(saveGeneratedTicket).toHaveBeenCalledTimes(3);
    } finally {
      await new Promise<void>(resolve => persistServer.close(() => resolve()));
    }
  });

  it('validates persist inputs before invoking generationExecutor and records lockedLines/sources accurately', async () => {
    const draw1 = { front: [1, 2, 3, 4, 5], back: [1, 2] };
    const draw2 = { front: [6, 7, 8, 9, 10], back: [3, 4] };
    const executor: GenerationExecutor = {
      generate: vi.fn(async () => ({
        draws: [draw1],
        source: 'random_engine' as const,
        strategyVersion: 'random-deduplicated-v2',
        postProcess: {
          requestedCount: 1,
          candidateCount: 1,
          acceptedAiCount: 0,
          supplementedCount: 0,
          relaxedOverlapCount: 0,
        },
      })),
      analyze: vi.fn(async () => ({
        standardLineCount: 1,
        uniqueStandardLineCount: 1,
        internalDuplicateLineCount: 0,
        externalDuplicateLineCount: 0,
        excludedStandardLineCount: 0,
        frontUniqueCount: 5,
        backUniqueCount: 2,
        frontOverlapPairs: 0,
        backOverlapPairs: 0,
        frontEvenDistribution: [2, 3] as [number, number],
        probability: {
          anyPrizeProbability: 0.05,
          anyPrizeMethod: 'exact' as const,
          tierProbabilities: {},
        },
      })) as unknown as GenerationExecutor['analyze'],
      reroll: vi.fn(async () => [draw2]),
      close: vi.fn(async () => {}),
    };
    const saveGeneratedTicket = vi.fn(async ({ historyInput, generationInput }: any) => ({
      record: {
        id: '00000000-0000-4000-8000-000000000099',
        user_id: null,
        source_system: 'local',
        front: historyInput.front,
        back: '[]',
        excluded: historyInput.excluded,
        purchased: false,
        created_at: '2026-12-24T00:00:00.000Z',
        draws: historyInput.draws,
        metadata: historyInput.metadata,
      },
      target,
      generationInput,
    }));
    const app = express();
    app.use(express.json());
    app.use('/api/generate', createGenerationRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: {
        enabled: true,
        listOfficialDraws: async () => [localResult],
        getTargetDrawContext: async () => target,
        purchasedDrawsForTarget: async () => [],
        saveGeneratedTicket,
      } as unknown as LocalStore,
      generationExecutor: executor,
    }));
    app.use(apiErrorHandler);
    const s = createServer(app);
    await new Promise<void>(resolve => s.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(s.address() as any).port}`;
    try {
      const pkg = PACKAGES.find(p => p.id === 'p_1')!;

      // Fail-fast before Worker on POST /api/generate
      expect((await fetch(`${url}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'random', pkg, persist: true, revision: 0 }),
      })).status).toBe(400);
      expect((await fetch(`${url}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'random', pkg, persist: true, parentRecordId: 'not-a-uuid' }),
      })).status).toBe(400);
      expect(executor.generate).not.toHaveBeenCalled();

      // Fail-fast before Worker on POST /api/generate/reroll
      for (const badBody of [
        { packageId: 'p_1', draws: [draw1], index: 0, targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, persist: 'yes' },
        { packageId: 'p_1', draws: [draw1], index: 0, targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, persist: true, mode: 'invalid' },
        { packageId: 'p_1', draws: [draw1], index: 0, targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, persist: true, revision: -1 },
        { packageId: 'p_1', draws: [draw1], index: 0, targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, persist: true, parentRecordId: 'bad' },
        { packageId: 'p_1', draws: [draw1], index: 0, targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, persist: true, objective: 'bad' },
      ]) {
        expect((await fetch(`${url}/api/generate/reroll`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(badBody),
        })).status).toBe(400);
      }
      expect(executor.reroll).not.toHaveBeenCalled();

      // Fail-fast before Worker on POST /api/generate/probability
      for (const badBody of [
        { draws: [draw1], targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, objective: 'any_prize', persist: 123 },
        { draws: [draw1], targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, objective: 'any_prize', persist: true, mode: 'random' },
        { draws: [draw1], targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, objective: 'any_prize', persist: true, packageId: 'p_5', mode: 'random' },
        { draws: [draw1], targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, objective: 'any_prize', persist: true, packageId: 'p_1', mode: 'bad' },
        { draws: [draw1], targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, objective: 'any_prize', persist: true, packageId: 'p_1', mode: 'random', strategyVersion: 'bad-v9' },
        { draws: [draw1], targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, objective: 'any_prize', persist: true, packageId: 'p_1', mode: 'random', revision: 0 },
        { draws: [draw1], targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, objective: 'any_prize', persist: true, packageId: 'p_1', mode: 'random', parentRecordId: 'bad' },
      ]) {
        expect((await fetch(`${url}/api/generate/probability`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(badBody),
        })).status).toBe(400);
      }
      expect(executor.analyze).not.toHaveBeenCalled();
      expect(saveGeneratedTicket).not.toHaveBeenCalled();

      // Valid persist=true with locked line records lockedLines & canonical source
      const lockedRes = await fetch(`${url}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'random', pkg, fixedDraws: [draw1], persist: true }),
      });
      expect(lockedRes.status).toBe(201);
      const lockedBody = await lockedRes.json();
      expect(lockedBody.persistedSource).toBe('random_local');
      expect(lockedBody.generation.diagnostics.lockedLines).toEqual([0]);

      // Probability persist=true preserves allowed GenerationSource and falls back for non-canonical sources
      const weightedProb = await fetch(`${url}/api/generate/probability`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draws: [draw1],
          targetDrawNum: target.targetDrawNum,
          targetDrawDate: target.targetDrawDate,
          objective: 'any_prize',
          persist: true,
          packageId: 'p_1',
          mode: 'stats',
          source: 'weighted_local',
          sourceDetail: '历史权重',
          strategyVersion: 'coverage-objective-v4',
        }),
      });
      expect(weightedProb.status).toBe(201);
      const weightedBody = await weightedProb.json();
      expect(JSON.parse(weightedBody.record.excluded)).toMatchObject({
        source: 'weighted_local',
        source_detail: '历史权重',
      });
      expect(weightedBody.generation.strategyVersion).toBe('coverage-objective-v4');

      const fallbackProb = await fetch(`${url}/api/generate/probability`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draws: [draw1],
          targetDrawNum: target.targetDrawNum,
          targetDrawDate: target.targetDrawDate,
          objective: 'any_prize',
          persist: true,
          packageId: 'p_1',
          mode: 'random',
          source: 'random_engine',
        }),
      });
      expect(fallbackProb.status).toBe(201);
      const fallbackBody = await fallbackProb.json();
      expect(JSON.parse(fallbackBody.record.excluded).source).toBe('random_local');
    } finally {
      await new Promise<void>(resolve => s.close(() => resolve()));
    }
  });
});

describe('history routes atomic persistence and transactional purchase binding', () => {
  const target = {
    latestDrawNum: '26124',
    latestDrawDate: '2026-10-31',
    targetDrawNum: '26125',
    targetDrawDate: '2026-11-02',
  };
  const draw = { front: [1, 2, 3, 4, 5], back: [1, 2] };

  it('delegates generated POST /api/history to saveGeneratedTicket preserving legacy metadata, keeps manual on saveTicket, and binds target inside transaction on PATCH', async () => {
    const getTargetDrawContext = vi.fn(async () => target);
    const saveGeneratedTicket = vi.fn(async ({ historyInput }: any) => ({
      record: {
        id: '11111111-1111-4111-8111-111111111111',
        user_id: null,
        source_system: 'local',
        front: historyInput.front,
        back: '[]',
        excluded: historyInput.excluded,
        purchased: false,
        created_at: '2026-12-24T00:00:00.000Z',
        draws: historyInput.draws,
        metadata: historyInput.metadata,
      },
      target,
    }));
    const saveTicket = vi.fn(async (input: any) => ({
      id: '22222222-2222-4222-8222-222222222222',
      user_id: null,
      source_system: 'local',
      front: input.front,
      back: '[]',
      excluded: input.excluded,
      purchased: Boolean(input.purchased),
      created_at: '2026-12-24T00:00:00.000Z',
    }));
    const updateHistory = vi.fn(async (id: string, patch: any) => ({
      id,
      user_id: null,
      source_system: 'local',
      front: JSON.stringify([draw]),
      back: '[]',
      excluded: patch.excluded,
      purchased: Boolean(patch.purchased),
      created_at: '2026-12-24T00:00:00.000Z',
    }));

    const app = express();
    app.use(express.json());
    app.use('/api/history', createHistoryRoutes({
      adminAuth: { getSession: () => ({ username: 'qa', mustChangePassword: false }) } as unknown as AdminAuthService,
      localStore: {
        enabled: true,
        getTargetDrawContext,
        saveGeneratedTicket,
        saveTicket,
        updateHistory,
      } as unknown as LocalStore,
    }));
    app.use(apiErrorHandler);
    const srv = createServer(app);
    await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(srv.address() as any).port}`;

    try {
      // 1. Legacy two-step generated save goes through saveGeneratedTicket and preserves legacy metadata
      const genSave = await fetch(`${url}/api/history`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          front: JSON.stringify([draw]),
          excluded: JSON.stringify({
            mode: 'random',
            package_id: 'p_1',
            source: 'random_local',
            ticket_revision: 2,
            legacy_note: 'keep-me',
          }),
          purchased: false,
          generation: {
            targetDrawNum: target.targetDrawNum,
            targetDrawDate: target.targetDrawDate,
            strategyVersion: 'random-deduplicated-v2',
            diagnostics: 'not-a-plain-object',
          },
        }),
      });
      expect(genSave.status).toBe(201);
      expect(saveGeneratedTicket).toHaveBeenCalledTimes(1);
      expect(saveTicket).not.toHaveBeenCalled();
      const saveArg = saveGeneratedTicket.mock.calls[0][0];
      expect(saveArg.expectedTarget).toEqual(target);
      expect(saveArg.historyInput.metadata).toMatchObject({
        mode: 'random',
        package_id: 'p_1',
        legacy_note: 'keep-me',
        ticket_revision: 2,
        target_draw_num: target.targetDrawNum,
        target_draw_date: target.targetDrawDate,
      });
      expect(saveArg.generationInput.diagnostics).toEqual({
        ticketRevision: 2,
        parentRecordId: null,
      });

      // Rejects invalid ticket_revision on generated POST /api/history
      const badRev = await fetch(`${url}/api/history`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          front: JSON.stringify([draw]),
          excluded: JSON.stringify({ mode: 'random', package_id: 'p_1', ticket_revision: 0 }),
          purchased: false,
          generation: { targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate },
        }),
      });
      expect(badRev.status).toBe(400);

      // 2. Manual purchase delegates target binding to saveTicket inside the transaction
      getTargetDrawContext.mockClear();
      const manualSave = await fetch(`${url}/api/history`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          front: JSON.stringify([draw]),
          excluded: JSON.stringify({ mode: 'manual', pkg: '自选实购', price: 2 }),
          purchased: true,
        }),
      });
      expect(manualSave.status).toBe(201);
      expect(getTargetDrawContext).not.toHaveBeenCalled();
      expect(saveTicket).toHaveBeenCalledTimes(1);
      expect(saveTicket).toHaveBeenCalledWith(
        expect.objectContaining({ purchased: true }),
        undefined,
        { bindCurrentTargetWhenPurchased: true },
      );

      // 3. PATCH /:id with purchased: true binds target inside updateHistory transaction
      getTargetDrawContext.mockClear();
      const patchRes = await fetch(`${url}/api/history/11111111-1111-4111-8111-111111111111`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purchased: true,
          excluded: JSON.stringify({ mode: 'random', package_id: 'p_1', purchased_at: '2026-11-01T10:00:00.000Z' }),
        }),
      });
      expect(patchRes.status).toBe(200);
      expect(getTargetDrawContext).not.toHaveBeenCalled();
      expect(updateHistory).toHaveBeenCalledWith(
        '11111111-1111-4111-8111-111111111111',
        expect.objectContaining({
          purchased: true,
          bindCurrentTargetWhenPurchased: true,
        }),
      );
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });
});
