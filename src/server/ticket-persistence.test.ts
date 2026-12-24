import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { PACKAGES } from '../shared/lottery';
import { DEFAULT_HOLIDAY_CLOSURES, type HolidayClosureRange } from '../shared/holiday-closures';
import {
  ALLOWED_STRATEGY_VERSIONS,
  assertDrawsMatchPackage,
  assertStrategyVersion,
  buildGeneratedPersistencePayload,
  canonicalizeGenerationSource,
  normalizeParentRecordId,
  normalizeRevision,
} from './ticket-persistence';
import { createLocalStore } from './local-store';

describe('ticket-persistence helpers', () => {
  const pkg1 = PACKAGES.find(p => p.id === 'p_1')!;
  const pkg5 = PACKAGES.find(p => p.id === 'p_5')!;
  const draw = { front: [1, 2, 3, 4, 5], back: [1, 2] };
  const otherDraw = { front: [6, 7, 8, 9, 10], back: [3, 4] };

  it('validates revision, parentRecordId, strategyVersion, and draw package shapes', () => {
    expect(normalizeRevision(undefined)).toBe(1);
    expect(normalizeRevision(null)).toBe(1);
    expect(normalizeRevision(3)).toBe(3);
    expect(() => normalizeRevision(0)).toThrow('票面版本号无效');
    expect(() => normalizeRevision(1.5)).toThrow('票面版本号无效');
    expect(() => normalizeRevision(100001)).toThrow('票面版本号无效');
    expect(() => normalizeRevision('2')).toThrow('票面版本号无效');

    const uuid = '11111111-1111-4111-8111-111111111111';
    expect(normalizeParentRecordId(undefined)).toBeUndefined();
    expect(normalizeParentRecordId('')).toBeUndefined();
    expect(normalizeParentRecordId(uuid)).toBe(uuid);
    expect(() => normalizeParentRecordId('not-a-uuid')).toThrow();

    expect(ALLOWED_STRATEGY_VERSIONS).toContain('coverage-objective-v4');
    expect(assertStrategyVersion(undefined)).toBeUndefined();
    expect(assertStrategyVersion('')).toBeUndefined();
    expect(assertStrategyVersion('coverage-objective-v4')).toBe('coverage-objective-v4');
    expect(() => assertStrategyVersion('unknown-v9')).toThrow('策略版本无效');

    expect(() => assertDrawsMatchPackage([draw], pkg1)).not.toThrow();
    expect(() => assertDrawsMatchPackage([draw, draw], pkg1)).toThrow('号码数量与套票不一致');
    expect(() => assertDrawsMatchPackage([{ front: [1, 2, 3, 4, 5, 6], back: [1, 2] }], pkg1, '结构错误')).toThrow('结构错误');
  });

  it('canonicalizes generation sources and builds history + generation payloads matching ticketRecord', () => {
    expect(canonicalizeGenerationSource('stats', 'coverage_engine', null)).toEqual({
      source: 'coverage_engine',
      sourceDetail: '目标期联合覆盖优化 · 历史开奖不参与概率加权',
    });
    expect(canonicalizeGenerationSource('iching', 'iching_local', '乾卦')).toEqual({
      source: 'iching_local',
      sourceDetail: '乾卦',
    });
    expect(canonicalizeGenerationSource('iching', 'iching_local', '   ')).toEqual({
      source: 'iching_local',
      sourceDetail: '起卦为种子 · 均匀随机 · 已购池去重',
    });
    expect(canonicalizeGenerationSource('random', 'random_engine', '单组重抽 · 第 1 组')).toEqual({
      source: 'random_local',
      sourceDetail: '单组重抽 · 第 1 组',
    });
    expect(canonicalizeGenerationSource('random', 'unknown', null)).toEqual({
      source: 'random_local',
      sourceDetail: '服务端均匀随机 · 已购池去重',
    });

    const target = {
      latestDrawNum: '26106',
      latestDrawDate: '2026-09-16',
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
    };
    const recordId = '22222222-2222-4222-8222-222222222222';
    const { historyInput, generationInput } = buildGeneratedPersistencePayload({
      id: recordId,
      pkg: pkg1,
      mode: 'stats',
      draws: [draw],
      source: 'coverage_engine',
      sourceDetail: '目标期联合覆盖优化 · 历史开奖不参与概率加权',
      revision: 2,
      parentRecordId: '11111111-1111-4111-8111-111111111111',
      target,
      generation: {
        strategyVersion: 'coverage-objective-v4',
        historyCutoffDrawNum: '26106',
        historySampleSize: 100,
        targetDrawNum: '26107',
        targetDrawDate: '2026-09-19',
        objective: 'any_prize',
        diagnostics: { lockedLines: [0] },
      },
    });

    expect(historyInput.id).toBe(recordId);
    expect(historyInput.purchased).toBe(false);
    expect(JSON.parse(historyInput.front)).toEqual([draw]);
    expect(JSON.parse(historyInput.excluded!)).toMatchObject({
      mode: 'stats',
      package_id: 'p_1',
      pkg: pkg1.name,
      price: pkg1.price,
      additional: false,
      standard_lines: 1,
      source: 'coverage_engine',
      ticket_revision: 2,
      parent_record_id: '11111111-1111-4111-8111-111111111111',
      target_draw_num: '26107',
      target_draw_date: '2026-09-19',
      coverage_objective: 'any_prize',
    });
    expect(generationInput).toMatchObject({
      packageId: 'p_1',
      mode: 'stats',
      source: 'coverage_engine',
      strategyVersion: 'coverage-objective-v4',
      historyCutoffDrawNum: '26106',
      historySampleSize: 100,
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
      diagnostics: {
        lockedLines: [0],
        ticketRevision: 2,
        parentRecordId: '11111111-1111-4111-8111-111111111111',
      },
    });
  });

  it('rejects invalid objective, sample size, or invalid draws in buildGeneratedPersistencePayload with HttpError 400', () => {
    const target = {
      latestDrawNum: '26106',
      latestDrawDate: '2026-09-16',
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
    };
    expect(() => buildGeneratedPersistencePayload({
      pkg: pkg1,
      mode: 'stats',
      draws: [],
      source: 'coverage_engine',
      sourceDetail: null,
      revision: 1,
      target,
      generation: {},
    })).toThrow(expect.objectContaining({ status: 400 }));

    expect(() => buildGeneratedPersistencePayload({
      pkg: pkg1,
      mode: 'stats',
      draws: [draw],
      source: 'coverage_engine',
      sourceDetail: null,
      revision: 1,
      target,
      generation: { objective: 'bad_objective' as never },
    })).toThrow(expect.objectContaining({ status: 400, message: '覆盖目标无效' }));

    expect(() => buildGeneratedPersistencePayload({
      pkg: pkg1,
      mode: 'stats',
      draws: [draw],
      source: 'coverage_engine',
      sourceDetail: null,
      revision: 1,
      target,
      generation: { historySampleSize: 5001 },
    })).toThrow(expect.objectContaining({ status: 400, message: '历史样本数量无效' }));
  });

  it('localStore.saveGeneratedTicket acquires advisory lock 2102027 and rejects on target drift inside transaction', async () => {
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim().toLowerCase());
        if (sql.includes('from official_draws')) {
          return { rows: [{ lottery_draw_num: '26107', lottery_draw_time: '2026-09-19' }] };
        }
        if (sql.includes('from system_settings')) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client), query: client.query } as unknown as Pool;
    const store = createLocalStore({ pool });

    await expect(store.saveGeneratedTicket({
      expectedTarget: {
        latestDrawNum: '26106',
        latestDrawDate: '2026-09-16',
        targetDrawNum: '26107',
        targetDrawDate: '2026-09-19',
      },
      draws: [draw],
      historyInput: { front: JSON.stringify([draw]), excluded: '{}' },
      generationInput: { packageId: 'p_1', mode: 'random', source: 'random_local', draws: [draw] },
    })).rejects.toMatchObject({ status: 409 });

    expect(queries[0]).toBe('begin');
    expect(queries[1]).toContain('pg_advisory_xact_lock(2102027)');
    expect(queries[queries.length - 1]).toBe('rollback');
  });

  it('localStore.saveGeneratedTicket rejects on missing target (503), internal duplicate (400), and external duplicate (409), and commits valid tickets', async () => {
    const expectedTarget = {
      latestDrawNum: '26106',
      latestDrawDate: '2026-09-16',
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
    };

    // 503 when no official draws exist
    {
      const client = {
        query: vi.fn(async () => ({ rows: [] })),
        release: vi.fn(),
      } as unknown as PoolClient;
      const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: client.query } as unknown as Pool });
      await expect(store.saveGeneratedTicket({
        expectedTarget,
        draws: [draw],
        historyInput: { front: JSON.stringify([draw]), excluded: '{}' },
        generationInput: { packageId: 'p_1', mode: 'random', source: 'random_local', draws: [draw] },
      })).rejects.toMatchObject({ status: 503 });
    }

    // 400 when internal duplicate standard line exists
    {
      const client = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('from official_draws')) return { rows: [{ lottery_draw_num: '26106', lottery_draw_time: '2026-09-16' }] };
          return { rows: [] };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: client.query } as unknown as Pool });
      await expect(store.saveGeneratedTicket({
        expectedTarget,
        draws: [draw, draw],
        historyInput: { front: JSON.stringify([draw, draw]), excluded: '{}' },
        generationInput: { packageId: pkg5.id, mode: 'random', source: 'random_local', draws: [draw, draw] },
      })).rejects.toMatchObject({ status: 400 });
    }

    // 409 when external duplicate exists in target purchased pool
    {
      const client = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('from official_draws')) return { rows: [{ lottery_draw_num: '26106', lottery_draw_time: '2026-09-16' }] };
          if (sql.includes('from draw_history')) {
            return {
              rows: [{
                front: JSON.stringify([draw]),
                draws: [draw],
                metadata: { target_draw_num: '26107' },
                created_at: '2026-09-17T00:00:00.000Z',
              }],
            };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: client.query } as unknown as Pool });
      await expect(store.saveGeneratedTicket({
        expectedTarget,
        draws: [draw],
        historyInput: { front: JSON.stringify([draw]), excluded: '{}' },
        generationInput: { packageId: 'p_1', mode: 'random', source: 'random_local', draws: [draw] },
      })).rejects.toMatchObject({ status: 409 });
    }

    // Success path commits both draw_history and generation_batches on transaction client
    {
      const queries: string[] = [];
      const insertedId = '33333333-3333-4333-8333-333333333333';
      let generationHistoryRecordId: unknown;
      const client = {
        query: vi.fn(async (sql: string, params?: unknown[]) => {
          queries.push(sql.trim().toLowerCase());
          if (sql.includes('from official_draws')) return { rows: [{ lottery_draw_num: '26106', lottery_draw_time: '2026-09-16' }] };
          if (sql.includes('insert into draw_history')) {
            return {
              rows: [{
                id: insertedId,
                source_user_id: null,
                source_system: 'local',
                front: JSON.stringify([otherDraw]),
                back: '[]',
                excluded: '{}',
                purchased: false,
                created_at: '2026-09-17T01:00:00.000Z',
                draws: [otherDraw],
                metadata: {},
              }],
            };
          }
          if (sql.includes('insert into generation_batches')) {
            generationHistoryRecordId = params?.[0];
            return { rows: [{ id: 'gen-1', created_at: '2026-09-17T01:00:00.000Z' }] };
          }
          return { rows: [] };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const poolQuery = vi.fn(async () => { throw new Error('must stay on transaction client'); });
      const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: poolQuery } as unknown as Pool });

      const result = await store.saveGeneratedTicket({
        expectedTarget,
        draws: [otherDraw],
        historyInput: { front: JSON.stringify([otherDraw]), excluded: '{}' },
        generationInput: { packageId: 'p_1', mode: 'random', source: 'random_local', draws: [otherDraw] },
      });

      expect(result.record.id).toBe(insertedId);
      expect(result.target).toEqual(expectedTarget);
      expect(generationHistoryRecordId).toBe(insertedId);
      expect(queries[0]).toBe('begin');
      expect(queries[1]).toContain('pg_advisory_xact_lock(2102027)');
      expect(queries[queries.length - 1]).toBe('commit');
      expect(poolQuery).not.toHaveBeenCalled();
    }
  });

  it('acquires advisory lock 2102027 before table locks/writes in saveTicket, upsertOfficialDraws, and importHistoryBatch', async () => {
    // saveTicket
    {
      const queries: string[] = [];
      const client = {
        query: vi.fn(async (sql: string) => {
          queries.push(sql.trim().toLowerCase());
          if (sql.includes('insert into draw_history')) {
            return {
              rows: [{
                id: '44444444-4444-4444-8444-444444444444',
                source_user_id: null,
                source_system: 'local',
                front: JSON.stringify([draw]),
                back: '[]',
                excluded: '{}',
                purchased: false,
                created_at: '2026-09-17T01:00:00.000Z',
                draws: [draw],
                metadata: {},
              }],
            };
          }
          return { rows: [{ id: 'g1', created_at: '2026-09-17T01:00:00.000Z' }] };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: client.query } as unknown as Pool });
      await store.saveTicket({ front: JSON.stringify([draw]) });
      expect(queries[0]).toBe('begin');
      expect(queries[1]).toContain('pg_advisory_xact_lock(2102027)');
      expect(queries[2]).toContain('insert into draw_history');
    }

    // upsertOfficialDraws
    {
      const queries: string[] = [];
      const client = {
        query: vi.fn(async (sql: string) => {
          queries.push(sql.trim().toLowerCase());
          return { rows: [], rowCount: 1 };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: client.query } as unknown as Pool });
      await store.upsertOfficialDraws([{
        lotteryDrawNum: '26106',
        lotteryDrawTime: '2026-09-16',
        lotteryDrawResult: '01 02 03 04 05 01 02',
      }]);
      expect(queries[0]).toBe('begin');
      expect(queries[1]).toContain('pg_advisory_xact_lock(2102027)');
      expect(queries[2]).toContain('insert into official_draws');
    }

    // importHistoryBatch: advisory lock BEFORE lock table draw_history
    {
      const queries: string[] = [];
      const id = '55555555-5555-4555-8555-555555555555';
      const client = {
        query: vi.fn(async (sql: string) => {
          queries.push(sql.trim().toLowerCase());
          if (sql.includes('where id = any')) {
            return {
              rows: [{
                id,
                source_user_id: null,
                source_system: 'local',
                front: JSON.stringify([draw]),
                back: '[]',
                excluded: '{}',
                purchased: false,
                created_at: '2026-09-17T01:00:00.000Z',
                draws: [draw],
                metadata: {},
              }],
            };
          }
          return { rows: [], rowCount: 1 };
        }),
        release: vi.fn(),
      } as unknown as PoolClient;
      const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: client.query } as unknown as Pool });
      await store.importHistoryBatch([{
        id,
        front: JSON.stringify([draw]),
        back: '[]',
        excluded: '{}',
        purchased: false,
        created_at: '2026-09-17T01:00:00.000Z',
      }]);
      expect(queries[0]).toBe('begin');
      expect(queries[1]).toContain('pg_advisory_xact_lock(2102027)');
      expect(queries[2]).toContain('lock table draw_history');
    }
  });

  it('localStore.saveTicket with bindCurrentTargetWhenPurchased acquires lock 2102027 before reading target draw, binds target on insertHistory, and rolls back with 503 when no official draws exist', async () => {
    const queries: string[] = [];
    let insertParams: unknown[] | undefined;
    const insertedId = '77777777-7777-4777-8777-777777777777';
    const client = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push(sql.trim().toLowerCase());
        if (sql.includes('from official_draws')) {
          return { rows: [{ lottery_draw_num: '26106', lottery_draw_time: '2026-09-16' }] };
        }
        if (sql.includes('from system_settings')) {
          return { rows: [] };
        }
        if (sql.includes('insert into draw_history')) {
          insertParams = params;
          return {
            rows: [{
              id: insertedId,
              source_user_id: null,
              source_system: 'local',
              front: params?.[2],
              back: params?.[3],
              excluded: params?.[4],
              purchased: params?.[5],
              created_at: '2026-09-17T01:00:00.000Z',
              draws: JSON.parse(String(params?.[8])),
              metadata: JSON.parse(String(params?.[9])),
            }],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const poolQuery = vi.fn(async () => { throw new Error('must stay on transaction client'); });
    const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: poolQuery } as unknown as Pool });

    const saved = await store.saveTicket(
      {
        front: JSON.stringify([draw]),
        back: '[]',
        excluded: JSON.stringify({ mode: 'manual', pkg: '自选实购', price: 2 }),
        purchased: true,
      },
      undefined,
      { bindCurrentTargetWhenPurchased: true },
    );

    expect(queries[0]).toBe('begin');
    expect(queries[1]).toContain('pg_advisory_xact_lock(2102027)');
    const lockIdx = queries.findIndex(sql => sql.includes('pg_advisory_xact_lock(2102027)'));
    const officialIdx = queries.findIndex(sql => sql.includes('from official_draws'));
    const settingsIdx = queries.findIndex(sql => sql.includes('from system_settings'));
    const insertIdx = queries.findIndex(sql => sql.includes('insert into draw_history'));
    expect(officialIdx).toBeGreaterThan(lockIdx);
    expect(settingsIdx).toBeGreaterThan(lockIdx);
    expect(insertIdx).toBeGreaterThan(officialIdx);
    expect(queries[queries.length - 1]).toBe('commit');
    expect(poolQuery).not.toHaveBeenCalled();

    const persistedExcluded = JSON.parse(String(insertParams?.[4]));
    const persistedMetadata = JSON.parse(String(insertParams?.[9]));
    expect(persistedExcluded).toMatchObject({
      mode: 'manual',
      pkg: '自选实购',
      price: 2,
      target_draw_num: '26107',
      target_draw_date: '2026-09-19',
    });
    expect(persistedMetadata).toEqual(persistedExcluded);
    expect(saved.metadata).toMatchObject({ target_draw_num: '26107', target_draw_date: '2026-09-19' });

    // Throws 503 and rolls back when official_draws is empty
    const emptyQueries: string[] = [];
    const emptyClient = {
      query: vi.fn(async (sql: string) => {
        emptyQueries.push(sql.trim().toLowerCase());
        return { rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const emptyStore = createLocalStore({
      pool: { connect: vi.fn(async () => emptyClient), query: emptyClient.query } as unknown as Pool,
    });
    await expect(emptyStore.saveTicket(
      {
        front: JSON.stringify([draw]),
        back: '[]',
        excluded: JSON.stringify({ mode: 'manual' }),
        purchased: true,
      },
      undefined,
      { bindCurrentTargetWhenPurchased: true },
    )).rejects.toMatchObject({ status: 503, message: '最新开奖期号不可用，无法确定投注目标期' });
    expect(emptyQueries[0]).toBe('begin');
    expect(emptyQueries[1]).toContain('pg_advisory_xact_lock(2102027)');
    expect(emptyQueries[emptyQueries.length - 1]).toBe('rollback');

    // Throws 400 before opening a transaction when excluded JSON is malformed
    const badConnect = vi.fn();
    const badStore = createLocalStore({
      pool: { connect: badConnect, query: vi.fn() } as unknown as Pool,
    });
    await expect(badStore.saveTicket(
      {
        front: JSON.stringify([draw]),
        excluded: '[]',
        purchased: true,
      },
      undefined,
      { bindCurrentTargetWhenPurchased: true },
    )).rejects.toMatchObject({ status: 400, message: '票面元数据无效' });
    expect(badConnect).not.toHaveBeenCalled();

    // Does not read official_draws when purchased is false
    const unpurchasedQueries: string[] = [];
    const unpurchasedClient = {
      query: vi.fn(async (sql: string) => {
        unpurchasedQueries.push(sql.trim().toLowerCase());
        if (sql.includes('insert into draw_history')) {
          return {
            rows: [{
              id: '88888888-8888-4888-8888-888888888888',
              source_user_id: null,
              source_system: 'local',
              front: JSON.stringify([draw]),
              back: '[]',
              excluded: JSON.stringify({ mode: 'manual' }),
              purchased: false,
              created_at: '2026-09-17T01:00:00.000Z',
              draws: [draw],
              metadata: { mode: 'manual' },
            }],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const unpurchasedStore = createLocalStore({
      pool: { connect: vi.fn(async () => unpurchasedClient), query: unpurchasedClient.query } as unknown as Pool,
    });
    await unpurchasedStore.saveTicket(
      { front: JSON.stringify([draw]), excluded: JSON.stringify({ mode: 'manual' }), purchased: false },
      undefined,
      { bindCurrentTargetWhenPurchased: true },
    );
    expect(unpurchasedQueries.some(sql => sql.includes('official_draws'))).toBe(false);
  });

  it('localStore.updateHistory locks and binds current target atomically when purchased=true and bindCurrentTargetWhenPurchased=true', async () => {
    const queries: string[] = [];
    let updateParams: unknown[] | undefined;
    const id = '66666666-6666-4666-8666-666666666666';
    const client = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push(sql.trim().toLowerCase());
        if (sql.includes('from official_draws')) {
          return { rows: [{ lottery_draw_num: '26106', lottery_draw_time: '2026-09-16' }] };
        }
        if (sql.includes('from system_settings')) {
          return { rows: [] };
        }
        if (sql.includes('update draw_history')) {
          updateParams = params;
          return {
            rows: [{
              id,
              source_user_id: null,
              source_system: 'local',
              front: JSON.stringify([draw]),
              back: '[]',
              excluded: params?.[2],
              purchased: true,
              created_at: '2026-09-17T01:00:00.000Z',
              draws: [draw],
              metadata: JSON.parse(String(params?.[3])),
            }],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const poolQuery = vi.fn(async () => { throw new Error('must use transaction client when purchased=true'); });
    const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: poolQuery } as unknown as Pool });

    const updated = await store.updateHistory(id, {
      purchased: true,
      excluded: JSON.stringify({ mode: 'stats', purchased_at: '2026-09-17T02:00:00.000Z' }),
      bindCurrentTargetWhenPurchased: true,
    });

    expect(queries[0]).toBe('begin');
    expect(queries[1]).toContain('pg_advisory_xact_lock(2102027)');
    expect(queries[queries.length - 1]).toBe('commit');
    expect(poolQuery).not.toHaveBeenCalled();

    const persistedExcluded = JSON.parse(String(updateParams?.[2]));
    const persistedMetadata = JSON.parse(String(updateParams?.[3]));
    expect(persistedExcluded).toMatchObject({
      mode: 'stats',
      purchased_at: '2026-09-17T02:00:00.000Z',
      target_draw_num: '26107',
      target_draw_date: '2026-09-19',
    });
    expect(persistedMetadata).toEqual(persistedExcluded);
    expect(updated?.metadata).toMatchObject({ target_draw_num: '26107', target_draw_date: '2026-09-19' });
  });

  it('localStore.updateHistory throws 503 when binding target on purchase and latest draw is unavailable', async () => {
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql.trim().toLowerCase());
        return { rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const store = createLocalStore({ pool: { connect: vi.fn(async () => client), query: client.query } as unknown as Pool });

    await expect(store.updateHistory('66666666-6666-4666-8666-666666666666', {
      purchased: true,
      excluded: JSON.stringify({ mode: 'random' }),
      bindCurrentTargetWhenPurchased: true,
    })).rejects.toMatchObject({ status: 503, message: '最新开奖期号不可用，无法标记实购' });

    expect(queries[0]).toBe('begin');
    expect(queries[1]).toContain('pg_advisory_xact_lock(2102027)');
    expect(queries[queries.length - 1]).toBe('rollback');

    // Invalid excluded JSON when bindCurrentTargetWhenPurchased=true fails fast with 400
    await expect(store.updateHistory('66666666-6666-4666-8666-666666666666', {
      purchased: true,
      excluded: '[]',
      bindCurrentTargetWhenPurchased: true,
    })).rejects.toMatchObject({ status: 400, message: '元数据格式无效' });

    // purchased=true without bindCurrentTargetWhenPurchased locks but does not query official_draws
    const lockOnlyQueries: string[] = [];
    const lockClient = {
      query: vi.fn(async (sql: string) => {
        lockOnlyQueries.push(sql.trim().toLowerCase());
        return { rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const lockStore = createLocalStore({ pool: { connect: vi.fn(async () => lockClient), query: lockClient.query } as unknown as Pool });
    expect(await lockStore.updateHistory('66666666-6666-4666-8666-666666666666', { purchased: true })).toBeNull();
    expect(lockOnlyQueries[0]).toBe('begin');
    expect(lockOnlyQueries[1]).toContain('pg_advisory_xact_lock(2102027)');
    expect(lockOnlyQueries.some(sql => sql.includes('official_draws'))).toBe(false);
    expect(lockOnlyQueries[lockOnlyQueries.length - 1]).toBe('commit');

    // Non-purchase update uses pool directly without transaction
    const poolQuery = vi.fn(async () => ({ rows: [] }));
    const nonTxConnect = vi.fn();
    const nonTxStore = createLocalStore({ pool: { query: poolQuery, connect: nonTxConnect } as unknown as Pool });
    expect(await nonTxStore.updateHistory('66666666-6666-4666-8666-666666666666', { purchased: false })).toBeNull();
    expect(nonTxConnect).not.toHaveBeenCalled();
    expect(poolQuery).toHaveBeenCalledTimes(1);
  });

  it('localStore.getHolidayClosures falls back to built-in closures when unset and supports save/reset/target resolution', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const store = createLocalStore({ pool: { query } as unknown as Pool });
    const res = await store.getHolidayClosures();
    expect(res).toEqual({
      closures: DEFAULT_HOLIDAY_CLOSURES.map(item => ({ ...item })),
      isCustomized: false,
      updatedAt: null,
    });

    const customClosure: HolidayClosureRange = {
      id: 'custom-autumn-2026',
      label: '2026年临时休市',
      startDate: '2026-09-18',
      endDate: '2026-09-20',
      enabled: true,
      builtin: false,
    };

    const customPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('from official_draws')) {
          return { rows: [{ lottery_draw_num: '26106', lottery_draw_time: '2026-09-16' }] };
        }
        if (sql.includes('from system_settings')) {
          return { rows: [{ value: [customClosure], updated_at: '2026-09-15T00:00:00.000Z' }] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;
    const customStore = createLocalStore({ pool: customPool });

    expect(await customStore.getHolidayClosures()).toEqual({
      closures: [customClosure],
      isCustomized: true,
      updatedAt: '2026-09-15T00:00:00.000Z',
    });

    // 2026-09-16 is Wednesday -> next Saturday 2026-09-19 is closed -> skips to Monday 2026-09-21
    const target = await customStore.getTargetDrawContext();
    expect(target).toEqual({
      latestDrawNum: '26106',
      latestDrawDate: '2026-09-16',
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-21',
      skippedHolidayLabel: '2026年临时休市',
    });

    // saveHolidayClosures & resetHolidayClosures
    const txQueries: string[] = [];
    const txClient = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        txQueries.push(sql.trim().toLowerCase());
        if (sql.includes('insert into system_settings')) {
          return {
            rows: [{
              value: JSON.parse(String(params?.[1])),
              updated_at: '2026-09-16T08:00:00.000Z',
            }],
          };
        }
        return { rows: [], rowCount: 1 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const txStore = createLocalStore({
      pool: { connect: vi.fn(async () => txClient), query: txClient.query } as unknown as Pool,
    });

    const saved = await txStore.saveHolidayClosures([customClosure]);
    expect(saved).toEqual({
      closures: [customClosure],
      isCustomized: true,
      updatedAt: '2026-09-16T08:00:00.000Z',
    });
    expect(txQueries).toContain('select pg_advisory_xact_lock(2102027)');

    const reset = await txStore.resetHolidayClosures();
    expect(reset).toEqual({
      closures: DEFAULT_HOLIDAY_CLOSURES.map(item => ({ ...item })),
      isCustomized: false,
      updatedAt: null,
    });
    expect(txQueries.some(sql => sql.includes('delete from system_settings where key = $1'))).toBe(true);
  });
});
