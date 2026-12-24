import { migrateHistoryJsonb } from './history-migration';
import { normalizeOfficialDraw, syncOfficialCatalog } from './official-catalog';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdminAuthService } from './admin-auth';
import { createLocalStore, type LocalStore } from './local-store';
import { backupDigest } from './history-backup';
import { createApp } from './app';
import { createOfficialHistoryService } from './official-history-service';
import { PACKAGES } from '../shared/lottery';
import { DEFAULT_USER_PREFERENCES } from '../shared/user-preferences';

const url = process.env.TEST_DATABASE_URL;
// Never run write tests on the production database, even if DATABASE_URL is set.
if (url && !/^lottoluck_qa(?:_|$)/.test(new URL(url).pathname.slice(1))) throw new Error('TEST_DATABASE_URL must name a dedicated lottoluck_qa database');
const suite = url ? describe : describe.skip;
const draws = [{ front: [1, 2, 3, 4, 5], back: [1, 2] }];

suite('PostgreSQL stability and failure recovery', () => {
  let adminPool: Pool, store: LocalStore, dataDir: string, schema: string;
  let httpServer: ReturnType<typeof createServer> | undefined;
  const newStore = () => {
    const parsed = new URL(url!); parsed.searchParams.set('options', `-c search_path=${schema},public`);
    return createLocalStore({ databaseUrl: parsed.toString() });
  };
  beforeEach(async () => {
    adminPool = new Pool({ connectionString: url });
    schema = `qa_${randomUUID().replaceAll('-', '')}`;
    await adminPool.query(`create schema ${schema}`);
    store = newStore(); await store.initialize();
    dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-pg-qa-'));
  });
  afterEach(async () => {
    if (httpServer) { await new Promise<void>(resolve => httpServer!.close(() => resolve())); httpServer = undefined; }
    await store?.close();
    await adminPool?.query(`drop schema if exists ${schema} cascade`);
    await adminPool?.end();
    await rm(dataDir, { recursive: true, force: true });
  });
  const query = (sql: string, args?: unknown[]) => store.pool!.query(sql, args);
  const authService = () => createAdminAuthService({ dataDir, pool: store.pool, defaultUsername: 'qa-admin', defaultPassword: 'qa-initial-password' });
  async function trigger(table: string, events: string) {
    await query(`create or replace function qa_fail_write() returns trigger language plpgsql as $$ begin raise exception 'synthetic database write failure'; end $$`);
    await query(`create trigger qa_write_failure before ${events} on ${table} for each row execute function qa_fail_write()`);
  }
  async function removeTrigger(table: string) { await query(`drop trigger qa_write_failure on ${table}`); }

  it('migrates legacy JSONB without changing raw settlement data, with idempotency and digest protection', async () => {
    const record = await store.insertHistory({front:JSON.stringify(draws), excluded:'{"actual_prize":123.45}',purchased:true});
    await query('update draw_history set draws=null, metadata=null where id=$1',[record.id]);
    const preview = await migrateHistoryJsonb(store.pool!);
    expect(preview).toMatchObject({eligible:1,applied:0});
    await expect(migrateHistoryJsonb(store.pool!,{apply:true,expectedDigest:'wrong'})).rejects.toThrow('摘要');
    const result = await migrateHistoryJsonb(store.pool!,{apply:true,expectedDigest:preview.beforeDigest});
    expect(result.applied).toBe(1); expect(result.beforeDigest).toBe(result.afterDigest);
    expect((await store.exportAllHistory())[0]).toMatchObject({purchased:true,excluded:'{"actual_prize":123.45}',metadata:{actual_prize:123.45}});
    expect((await migrateHistoryJsonb(store.pool!,{apply:true,expectedDigest:preview.beforeDigest})).applied).toBe(0);
    expect((await query("select count(*)::int as count from migration_audits where source_system='history-jsonb-v2.1.0'")).rows[0].count).toBe(1);
  });

  it('retains history events after deletion and rolls event writes back with failed generation', async () => {
    const rec = await store.saveTicket({front:JSON.stringify(draws)}, {packageId:'p_1',mode:'random',source:'random_local',draws});
    await store.updateHistory(rec.id,{purchased:true});
    await store.updateHistory(rec.id,{excluded:'{"actual_prize":0}'});
    await store.deleteHistory(rec.id);
    expect((await query('select kind from history_events where record_id=$1 order by id',[rec.id])).rows.map(row=>row.kind)).toEqual(['created','purchased','metadata_changed','deleted']);
    const before = (await query('select count(*)::int as count from history_events')).rows[0].count;
    await trigger('generation_batches','insert');
    await expect(store.saveTicket({front:JSON.stringify(draws)}, {packageId:'p_1',mode:'random',source:'random_local',draws})).rejects.toThrow();
    expect((await query('select count(*)::int as count from history_events')).rows[0].count).toBe(before);
  });

  it('preserves conflicting official numbers while enriching matching records with provenance', async () => {
    const row = {lotteryDrawNum:'26014',lotteryDrawTime:'2026-02-02',lotteryDrawResult:'01 02 03 04 05 01 02'};
    expect(await store.upsertOfficialDraws([row])).toBe(1);
    expect(await store.upsertOfficialDraws([{...row,lotteryDrawResult:'06 07 08 09 10 01 02'}])).toBe(0);
    expect(await store.upsertOfficialDraws([{...row,prizes:{1:{basic:999999}},provenance:{provider:'sporttery'}}])).toBe(1);
    expect((await store.listOfficialDraws())[0]).toMatchObject({...row,prizes:{1:{basic:999999}}});
  });

  it('enriches a legacy official page without erasing a known pool with upstream zero', async () => {
    const row = {lotteryDrawNum:'07001',lotteryDrawTime:'2007-05-30',lotteryDrawResult:'01 02 03 04 05 01 02'};
    await store.upsertOfficialDraws([{...row,poolBalanceAfterdraw:'89168335'}], 'official_snapshot');
    const normalized = normalizeOfficialDraw({...row,poolBalance:'0.00',poolBalanceAfterdraw:'0.00',prizeLevelList:[{prizeLevel:'一等奖',stakeAmountFormat:'5,000,000'}]}, 'https://webapi.sporttery.cn/');
    const progress = await syncOfficialCatalog({fetchPage:async()=>({list:[normalized],pageNo:1,pages:1,total:1,pageSize:50}),savePage:rows=>store.upsertOfficialDraws(rows,'sporttery_full_sync'),onProgress:async()=>{},pause:async()=>{}});
    expect(progress).toMatchObject({state:'completed',fetched:1,conflicts:0});
    expect((await store.listOfficialDraws())[0]).toMatchObject({...row,poolBalanceAfterdraw:'89168335',prizes:{1:{basic:5000000}},provenance:{provider:'sporttery'}});
    expect((await query('select pool_balance_after_draw from official_draws')).rows[0].pool_balance_after_draw).toBe('89168335');
  });

  it('keeps precise official pools across rounded fallback and client refreshes while accepting official corrections', async () => {
    const row = {lotteryDrawNum:'26070',lotteryDrawTime:'2026-06-24',lotteryDrawResult:'04 05 15 21 32 02 11'};
    const official = {...row,poolBalanceAfterdraw:'814894461.66',provenance:{provider:'sporttery' as const}};
    await store.upsertOfficialDraws([official]);
    await store.upsertOfficialDraws([{...row,poolBalanceAfterdraw:'814894462',provenance:{provider:'fallback'}}]);
    expect((await query('select pool_balance_after_draw, official_payload from official_draws')).rows[0])
      .toMatchObject({pool_balance_after_draw:'814894461.66',official_payload:official});
    // A compact client must also heal a previously rounded column from the retained official payload.
    await query("update official_draws set pool_balance_after_draw='814894462'");
    await store.upsertOfficialDraws([{...row,poolBalanceAfterdraw:'814894462'}]);
    expect((await store.listOfficialDraws())[0].poolBalanceAfterdraw).toBe('814894461.66');
    await store.upsertOfficialDraws([{...official,poolBalanceAfterdraw:'814894460.12'}]);
    expect((await store.listOfficialDraws())[0].poolBalanceAfterdraw).toBe('814894460.12');
    const fallbackOnly = {...row,lotteryDrawNum:'26071',lotteryDrawTime:'2026-06-27',poolBalanceAfterdraw:'800000001',provenance:{provider:'fallback' as const}};
    await store.upsertOfficialDraws([fallbackOnly]);
    expect((await store.listOfficialDraws())[0].poolBalanceAfterdraw).toBe('800000001');
  });

  it('binds the next issue and returns every active purchased portfolio for deduplication', async () => {
    await store.upsertOfficialDraws([{
      lotteryDrawNum: '26106',
      lotteryDrawTime: '2026-09-16',
      lotteryDrawResult: '14 17 21 25 28 04 06',
    }]);
    const target = await store.getTargetDrawContext();
    expect(target).toMatchObject({ targetDrawNum: '26107', targetDrawDate: '2026-09-19' });
    const compound = [{ front: [1, 2, 3, 4, 5, 6], back: [1, 2] }];
    await store.insertHistory({
      front: JSON.stringify(compound),
      excluded: JSON.stringify({ purchased_at: '2026-09-16T14:00:00.000Z' }),
      purchased: true,
      createdAt: '2026-09-16T14:00:00.000Z',
    });
    await store.insertHistory({
      front: JSON.stringify(draws),
      excluded: JSON.stringify({ target_draw_num: '26107', purchased_at: '2026-09-01T00:00:00.000Z' }),
      purchased: true,
      createdAt: '2026-09-01T00:00:00.000Z',
    });
    await store.insertHistory({
      front: JSON.stringify(draws),
      excluded: JSON.stringify({ target_draw_num: '26106', purchased_at: '2026-09-16T14:00:00.000Z' }),
      purchased: true,
      createdAt: '2026-09-16T14:00:00.000Z',
    });
    const active = await store.purchasedDrawsForTarget(target!);
    expect(active.map(draw => JSON.stringify(draw)).sort())
      .toEqual([...compound, ...draws].map(draw => JSON.stringify(draw)).sort());

    await store.saveTicket(
      { front: JSON.stringify(draws), excluded: JSON.stringify({ target_draw_num: '26107' }) },
      {
        packageId: 'p_1', mode: 'random', source: 'random_local',
        strategyVersion: 'random-deduplicated-v2', targetDrawNum: '26107', targetDrawDate: '2026-09-19', draws,
      },
    );
    expect((await query('select target_draw_num, target_draw_date::text from generation_batches')).rows[0])
      .toEqual({ target_draw_num: '26107', target_draw_date: '2026-09-19' });
  });

  it('persists and updates user preferences across store reconnects', async () => {
    expect(await store.getUserPreferences()).toEqual({ preferences: null, updatedAt: null });

    const initial = {
      ...DEFAULT_USER_PREFERENCES,
      defaultPackageId: 'p_66',
      defaultGenMode: 'iching' as const,
      backtestDefaultYears: 0,
    };
    const saved = await store.saveUserPreferences(initial);
    expect(saved.preferences).toEqual(initial);
    expect(Number.isFinite(Date.parse(saved.updatedAt))).toBe(true);

    await store.close();
    store = newStore();
    expect(await store.getUserPreferences()).toEqual(saved);

    const updated = { ...initial, backtestPageSize: 20, showMetricsBadge: false };
    const savedAgain = await store.saveUserPreferences(updated);
    expect(savedAgain.preferences).toEqual(updated);
    expect(await store.getUserPreferences()).toEqual(savedAgain);
  });

  it('round-trips v2 backup losslessly, preserves conflicts and rejects invalid batches atomically', async () => {
    const original = await store.insertHistory({ id: randomUUID(), userId: randomUUID(), front: JSON.stringify(draws), back: '[]',
      excluded: '{"actual_prize":18,"pkg":"historic"}', purchased: true, createdAt: '2024-01-02T03:04:05.678Z', sourceSystem: 'archive_fixture' });
    const records = await store.exportAllHistory();
    const digest = backupDigest(records);
    await query('delete from draw_history'); // disposable synthetic schema only
    const restored = await store.importHistoryBatch({ version: '2.0', count: records.length, records });
    expect(restored.inserted).toBe(1);
    expect(backupDigest(await store.exportAllHistory())).toBe(digest);
    expect((await store.importHistoryBatch({ version: '2.0', records })).inserted).toBe(0);
    const conflict = await store.importHistoryBatch({ records: [{ ...original, purchased: false, created_at: '2026-09-08T00:00:00.000Z' }] });
    expect(conflict.conflicts).toBe(1);
    expect(await store.exportAllHistory()).toEqual(records);
    await expect(store.importHistoryBatch({ records: [{ ...original, id: randomUUID() }, { ...original, id: randomUUID(), created_at: undefined }] })).rejects.toThrow('未导入任何记录');
    expect(await store.exportAllHistory()).toEqual(records);
  });

  it('restores v1 snake_case and camelCase without changing timestamps', async () => {
    const id = randomUUID(), userId = randomUUID();
    await store.importHistoryBatch({ version: '1.0', records: [{ id, user_id: userId, front: '[1,2,3,4,5]', back: '[1,2]', excluded: '{}', purchased: false, created_at: '2025-06-01T00:00:00Z' }] });
    const record = (await store.exportAllHistory())[0];
    expect(record.user_id).toBe(userId); expect(record.created_at).toBe('2025-06-01T00:00:00.000Z');
    await store.importHistoryBatch([{ id: randomUUID(), userId, front: 'legacy text', purchased: true, createdAt: '2024-06-01T08:00:00+08:00' }]);
    expect((await store.exportAllHistory())[1].created_at).toBe('2024-06-01T00:00:00.000Z');
  });

  it('rolls back earlier rows and migration audit when an import fails mid-batch', async () => {
    const original = await store.insertHistory({ front: JSON.stringify(draws) });
    const before = await store.exportAllHistory();
    const failingId = randomUUID();
    await query(`create function qa_fail_import() returns trigger language plpgsql as $$ begin if new.id = '${failingId}'::uuid then raise exception 'synthetic import failure'; end if; return new; end $$`);
    await query('create trigger qa_import_failure before insert on draw_history for each row execute function qa_fail_import()');
    await expect(store.importHistoryBatch([{ ...original, id: randomUUID() }, { ...original, id: failingId }])).rejects.toThrow('synthetic import failure');
    expect(await store.exportAllHistory()).toEqual(before);
    expect((await query('select count(*)::int as count from migration_audits')).rows[0].count).toBe(0);
  });

  it('commits final ticket and generation together; rejects rewrites and rolls back a failed link', async () => {
    const record = await store.saveTicket({ front: JSON.stringify(draws), excluded: '{"ticket_revision":1,"price":2}' },
      { packageId: 'p_1', mode: 'random', source: 'random_local', strategyVersion: 'random-v1', draws });
    const batch = (await query('select history_record_id, draws from generation_batches')).rows[0];
    expect(batch.history_record_id).toBe(record.id); expect(batch.draws).toEqual(JSON.parse(record.front));
    await store.updateHistory(record.id, { purchased: true });
    const changed = [{ front: [6, 7, 8, 9, 10], back: [3, 4] }];
    await store.saveTicket({ front: JSON.stringify(changed), excluded: JSON.stringify({ ticket_revision: 2, parent_record_id: record.id }) },
      { packageId: 'p_1', mode: 'random', source: 'random_local', draws: changed });
    expect((await store.exportAllHistory()).find(r => r.id === record.id)).toMatchObject({ purchased: true, front: record.front });
    await expect(store.insertHistory({ id: record.id, front: JSON.stringify(changed) })).rejects.toMatchObject({ status: 409 });
    const before = await store.exportAllHistory();
    await expect(store.saveTicket({ front: JSON.stringify(draws) }, { packageId: 'p_1', mode: 'stats', source: 'coverage_engine', strategyVersion: 'missing-fixture-version', draws })).rejects.toMatchObject({ code: '23503' });
    expect(await store.exportAllHistory()).toEqual(before);
  });

  it('generates against the target-issue purchased pool and revalidates before saving', async () => {
    await store.upsertOfficialDraws([{
      lotteryDrawNum: '26106', lotteryDrawTime: '2026-09-16',
      lotteryDrawResult: '14 17 21 25 28 04 06',
    }]);
    await store.insertHistory({
      front: JSON.stringify(draws), draws,
      excluded: JSON.stringify({ target_draw_num: '26107', target_draw_date: '2026-09-19', purchased_at: '2026-09-17T01:00:00.000Z' }),
      metadata: { target_draw_num: '26107', target_draw_date: '2026-09-19', purchased_at: '2026-09-17T01:00:00.000Z' },
      purchased: true,
    });
    const auth = authService(); await auth.initialize();
    const initialLogin = await auth.login('qa-admin', 'qa-initial-password');
    const login = await auth.changePassword(initialLogin.token, 'qa-initial-password', 'qa-changed-password');
    const historyService = createOfficialHistoryService({ fetchLotteryHistory: async () => ({ value: { list: [{
      lotteryDrawNum: '26106', lotteryDrawTime: '2026-09-16', lotteryDrawResult: '14 17 21 25 28 04 06',
    }] } }) });
    httpServer = createServer(await createApp({ adminAuth: auth, localStore: store, historyService, enableStaticOrVite: false }));
    await new Promise<void>(resolve => httpServer!.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(httpServer.address() as any).port}`;
    const cookie = `lottoluck_admin_session=${login.token}`;
    const post = (route: string, body: unknown) => fetch(origin + '/api' + route, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const get = (route: string) => fetch(origin + '/api' + route, {
      headers: { Cookie: cookie },
    });
    const put = (route: string, body: unknown) => fetch(origin + '/api' + route, {
      method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const pkg = { id: 'p_1', name: '标准1注', price: 2, desc: '1注单式，基本投注', configs: [{ f: 5, b: 2, count: 1 }] };
    const generatedResponse = await post('/generate', { mode: 'random', pkg, results: [], objective: 'any_prize' });
    expect(generatedResponse.status).toBe(200);
    const generated = await generatedResponse.json() as any;
    expect(generated.generation).toMatchObject({
      strategyVersion: 'random-deduplicated-v2', targetDrawNum: '26107', targetDrawDate: '2026-09-19', objective: 'any_prize',
    });
    expect(generated.generation.diagnostics.coverage).toMatchObject({
      standardLineCount: 1, uniqueStandardLineCount: 1, externalDuplicateLineCount: 0, excludedStandardLineCount: 1,
    });
    expect(generated.draws).not.toEqual(draws);

    const savedResponse = await post('/history', {
      front: JSON.stringify(generated.draws),
      excluded: JSON.stringify({ mode: 'random', package_id: 'p_1', ticket_revision: 1, source: 'random_local' }),
      purchased: false,
      generation: generated.generation,
    });
    expect(savedResponse.status).toBe(201);
    expect((await query("select target_draw_num from generation_batches where strategy_version='random-deduplicated-v2' order by created_at desc limit 1")).rows[0].target_draw_num).toBe('26107');

    const savedTicket = await savedResponse.json() as any;
    const archive = await fetch(`${origin}/api/history/${savedTicket.id}/generation`, { headers: { Cookie: cookie } });
    expect(archive.status).toBe(200);
    expect((await archive.json()).generation).toMatchObject({ strategyVersion: 'random-deduplicated-v2',
      targetDrawNum: '26107', diagnostics: { coverage: { probability: { anyPrizeMethod: 'exact' } } } });
    const beforeRecalculation = await store.exportAllHistory();
    const recalculated = await post('/generate/probability', { draws: generated.draws, targetDrawNum: '26107', targetDrawDate: '2026-09-19', objective: 'any_prize' });
    expect(recalculated.status).toBe(200);
    expect((await recalculated.json()).generation.diagnostics).toMatchObject({ probabilityReceiptInvalidated: false,
      coverage: { standardLineCount: 1, excludedStandardLineCount: 1, probability: { anyPrizeMethod: 'exact' } } });
    expect(await store.exportAllHistory()).toEqual(beforeRecalculation);
    expect((await post('/generate/probability', { draws: generated.draws, targetDrawNum: '26106', targetDrawDate: '2026-09-16', objective: 'any_prize' })).status).toBe(409);
    expect((await post('/generate/probability', { draws: [], objective: 'any_prize' })).status).toBe(400);
    expect((await post('/generate/probability', { draws: generated.draws, objective: 'unknown' })).status).toBe(400);
    expect((await fetch(`${origin}/api/history/${savedTicket.id}/generation`)).status).toBe(401);

    const duplicateResponse = await post('/history', {
      front: JSON.stringify(draws),
      excluded: JSON.stringify({ mode: 'random', package_id: 'p_1', ticket_revision: 1, source: 'random_local' }),
      purchased: false,
      generation: generated.generation,
    });
    expect(duplicateResponse.status).toBe(409);
    expect((await duplicateResponse.json()).error).toContain('本期已购票重复');
    for (const id of ['p_36', 'p_66']) {
      const fixed = { front: [25, 26, 27, 28, 29], back: [9, 10] };
      const response = await post('/generate', { mode: 'stats', pkg: PACKAGES.find(item => item.id === id), results: [], fixedDraws: [fixed], objective: 'any_prize' });
      expect(response.status).toBe(200);
      const ticket = await response.json() as any;
      expect(ticket.strategyVersion).toBe('coverage-objective-v4');
      expect(ticket.draws[0]).toEqual(fixed);
      expect(ticket.postProcess.coverage.probability.anyPrizeMethod).toBe('exact');
      const save = await post('/history', {
        front: JSON.stringify(ticket.draws),
        excluded: JSON.stringify({ mode: 'stats', package_id: id, ticket_revision: 1, source: 'coverage_engine' }),
        purchased: false, generation: ticket.generation,
      });
      expect(save.status).toBe(201);
    }
    expect((await query("select count(*)::int as count from generation_batches where strategy_version='coverage-objective-v4'")).rows[0].count).toBe(2);

    const fivePkg = PACKAGES.find(item => item.id === 'p_5')!;
    const fiveDraws = [
      { front: [6, 7, 8, 9, 10], back: [3, 4] },
      { front: [11, 12, 13, 14, 15], back: [5, 6] },
      { front: [16, 17, 18, 19, 20], back: [7, 8] },
      { front: [21, 22, 23, 24, 25], back: [9, 10] },
      { front: [26, 27, 28, 29, 30], back: [11, 12] },
    ];
    const rerollResponse = await post('/generate/reroll', {
      packageId: fivePkg.id,
      draws: fiveDraws,
      index: 2,
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
    });
    expect(rerollResponse.status).toBe(200);
    const rerolled = await rerollResponse.json() as {
      draws: typeof fiveDraws;
      strategyVersion: string;
      probabilityReceiptInvalidated: boolean;
      generation: {
        strategyVersion: string;
        targetDrawNum: string;
        targetDrawDate: string;
        diagnostics: { rerolledLine: number; probabilityReceiptInvalidated: boolean };
      };
    };
    expect(rerolled.strategyVersion).toBe('random-deduplicated-v2');
    expect(rerolled.probabilityReceiptInvalidated).toBe(true);
    expect(rerolled.draws).toHaveLength(5);
    expect(rerolled.draws[0]).toEqual(fiveDraws[0]);
    expect(rerolled.draws[1]).toEqual(fiveDraws[1]);
    expect(rerolled.draws[3]).toEqual(fiveDraws[3]);
    expect(rerolled.draws[4]).toEqual(fiveDraws[4]);
    expect(rerolled.draws[2]).not.toEqual(draws[0]);
    expect(new Set([draws[0], ...rerolled.draws].map(draw => JSON.stringify(draw))).size).toBe(6);
    expect(rerolled.generation).toMatchObject({
      strategyVersion: 'random-deduplicated-v2',
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
      diagnostics: { rerolledLine: 2, probabilityReceiptInvalidated: true },
    });
    const staleReroll = await post('/generate/reroll', {
      packageId: fivePkg.id,
      draws: fiveDraws,
      index: 2,
      targetDrawNum: '26106',
      targetDrawDate: '2026-09-16',
    });
    expect(staleReroll.status).toBe(409);

    const emptyPrefsResponse = await get('/data/preferences');
    expect(emptyPrefsResponse.status).toBe(200);
    expect(await emptyPrefsResponse.json()).toEqual({ preferences: null, updatedAt: null });

    const nextPrefs = {
      ...DEFAULT_USER_PREFERENCES,
      defaultPackageId: 'p_66',
      defaultGenMode: 'iching' as const,
      backtestDefaultYears: 0,
      showMetricsBadge: false,
    };
    const savePrefsResponse = await put('/data/preferences', nextPrefs);
    expect(savePrefsResponse.status).toBe(200);
    const savedPrefs = await savePrefsResponse.json() as {
      preferences: typeof nextPrefs;
      updatedAt: string;
    };
    expect(savedPrefs.preferences).toEqual(nextPrefs);
    expect(Number.isFinite(Date.parse(savedPrefs.updatedAt))).toBe(true);

    const persistedPrefsResponse = await get('/data/preferences');
    expect(persistedPrefsResponse.status).toBe(200);
    expect(await persistedPrefsResponse.json()).toEqual(savedPrefs);

    const invalidPrefsResponse = await put('/data/preferences', {
      ...nextPrefs,
      defaultPackageId: 'invalid_pkg',
    });
    expect(invalidPrefsResponse.status).toBe(400);
  }, 30_000);

  it('fails a password change when new-session insert fails and remains consistent after restart', async () => {
    const auth = authService(); await auth.initialize();
    const login = await auth.login('qa-admin', 'qa-initial-password');
    await trigger('admin_sessions', 'insert');
    await expect(auth.changePassword(login.token, 'qa-initial-password', 'qa-next-password')).rejects.toThrow('synthetic');
    expect(auth.getSession(login.token)).not.toBeNull();
    await removeTrigger('admin_sessions');
    const restarted = authService(); await restarted.initialize();
    await expect(restarted.login('qa-admin', 'qa-next-password')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((await restarted.login('qa-admin', 'qa-initial-password')).session.username).toBe('qa-admin');
    const changed = await restarted.changePassword(login.token, 'qa-initial-password', 'qa-next-password');
    const after = authService(); await after.initialize();
    expect(after.getSession(login.token)).toBeNull(); expect(after.getSession(changed.token)).not.toBeNull();
    await expect(after.login('qa-admin', 'qa-initial-password')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('does not acknowledge failed logout or login and never rehydrates stale JSON sessions', async () => {
    const auth = authService(); await auth.initialize();
    const login = await auth.login('qa-admin', 'qa-initial-password');
    await trigger('admin_sessions', 'delete');
    await expect(auth.logout(login.token)).rejects.toThrow('synthetic'); expect(auth.getSession(login.token)).not.toBeNull();
    await removeTrigger('admin_sessions'); await auth.logout(login.token);
    await writeFile(path.join(dataDir, 'sessions.json'), JSON.stringify({ version: 1, sessions: [{ tokenHash: createHash('sha256').update(login.token).digest('hex'), username: 'qa-admin', expiresAt: Date.now() + 86400000 }] }));
    const restarted = authService(); await restarted.initialize(); expect(restarted.getSession(login.token)).toBeNull();
    await trigger('admin_sessions', 'insert');
    await expect(restarted.login('qa-admin', 'qa-initial-password')).rejects.toThrow('synthetic');
    expect((await query('select count(*)::int as count from admin_sessions')).rows[0].count).toBe(0);
  });

  it('handles async failures without process exit, validates parameters, and serves offline local history', async () => {
    const auth = authService(); await auth.initialize();
    const login = await auth.login('qa-admin', 'qa-initial-password');
    const changed = await auth.changePassword(login.token, 'qa-initial-password', 'qa-next-password');
    const cookie = `lottoluck_admin_session=${changed.token}`;
    const official = { lotteryDrawNum: '26102', lotteryDrawTime: '2026-09-07', lotteryDrawResult: '01 02 03 04 05 01 02' };
    await store.upsertOfficialDraws([official]);
    const localStore = { ...store, listHistory: async () => { throw Object.assign(new Error('private SQL fixture'), { code: '08006' }); } };
    let releaseSource!: () => void;
    const pendingSource = new Promise<void>(resolve => { releaseSource = resolve; });
    const historyService = createOfficialHistoryService({ fetchLotteryHistory: async () => { await pendingSource; return { value: { list: [] } }; } });
    httpServer = createServer(await createApp({ adminAuth: auth, localStore, historyService, enableStaticOrVite: false }));
    await new Promise<void>(resolve => httpServer!.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(httpServer.address() as any).port}`;
    const request = (route: string, init: RequestInit = {}) => fetch(origin + '/api' + route, { ...init, headers: { Cookie: cookie, 'Content-Type': 'application/json', ...init.headers } });
    const unavailable = await request('/history'); expect(unavailable.status).toBe(503); expect(await unavailable.text()).not.toContain('private SQL');
    expect((await request('/health')).status).toBe(200);
    expect((await request('/history?limit=1.5')).status).toBe(400);
    expect((await request('/history/not-a-uuid', { method: 'DELETE' })).status).toBe(400);
    const offline = await (await Promise.race([request('/lottery/history'), new Promise<never>((_,reject) => { const timer = setTimeout(() => reject(new Error('local history waited on upstream')), 1000); timer.unref(); })])).json(); releaseSource(); expect(offline.value.list).toEqual([official]); expect(offline.sync.state).toBe('local');
    expect((await request('/lottery/sync-all', { method: 'POST' })).status).toBe(502);
    const large = { records: [{ id: randomUUID(), front: JSON.stringify(draws), purchased: false, created_at: '2025-01-01T00:00:00Z', excluded: JSON.stringify({ note: 'x'.repeat(300000) }) }] };
    const preview = await request('/data/import/preview', { method: 'POST', body: JSON.stringify(large) });
    expect(preview.status).toBe(200); expect((await preview.json()).added).toBe(1);
    expect((await store.exportAllHistory()).length).toBe(0);
    expect((await request('/data/import', { method: 'POST', body: JSON.stringify(large) })).status).toBe(200);
    expect((await store.exportAllHistory()).length).toBe(1);
  });
});
