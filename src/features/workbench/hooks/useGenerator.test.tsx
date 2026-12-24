// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGenerator } from './useGenerator';
import { useDrawHistory, type HistoryRecord } from '../../history/hooks/useDrawHistory';
import { PACKAGES } from '../../../shared/lottery';
import { formatSavedTicket } from '../../../shared/ticket';

vi.mock('../../../shared/clipboard', () => ({ copyToClipboard: vi.fn(async () => true) }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
let generator: ReturnType<typeof useGenerator>, history: ReturnType<typeof useDrawHistory>;
function Harness() { generator = useGenerator('random', 'p_1'); history = useDrawHistory(true); return null; }
const saved = (input: any, id = '00000000-0000-0000-0000-000000000001', createdAt = '2026-09-08T01:00:00.000Z'): HistoryRecord => ({
  ...input,
  id,
  created_at: createdAt,
});
const rerolledLine = { front: [10, 15, 20, 25, 30], back: [4, 11] };
let fetchMock: ReturnType<typeof vi.fn>;
let recordSeq = 0;
const nextRecordId = () => `00000000-0000-0000-0000-${String(++recordSeq).padStart(12, '0')}`;
const historyPostCalls = (mock: ReturnType<typeof vi.fn>) =>
  mock.mock.calls.filter(([url, init]) => url === '/api/history' && (init?.method || 'GET').toUpperCase() === 'POST');

beforeEach(async () => {
  recordSeq = 0;
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    if (url === '/api/generate/reroll') {
      const draws = body.draws.map((draw: any, index: number) => (index === body.index ? rerolledLine : draw));
      const sourceDetail = `单组重抽 · 第 ${body.index + 1} 组`;
      const generation = {
        strategyVersion: 'random-deduplicated-v2',
        targetDrawNum: body.targetDrawNum,
        targetDrawDate: body.targetDrawDate,
        ...(body.objective ? { objective: body.objective } : {}),
        diagnostics: { rerolledLine: body.index, probabilityReceiptInvalidated: true },
      };
      const base = {
        draws,
        rerolledIndex: body.index,
        source: 'random_engine',
        sourceDetail,
        strategyVersion: 'random-deduplicated-v2',
        probabilityReceiptInvalidated: true,
        generation,
      };
      if (body.persist === true) {
        const pkg = PACKAGES.find(p => p.id === body.packageId);
        const record = saved({
          front: JSON.stringify(draws),
          back: '[]',
          excluded: JSON.stringify({
            mode: body.mode,
            package_id: body.packageId,
            pkg: pkg?.name,
            price: pkg?.price,
            additional: false,
            source: 'random_local',
            source_detail: sourceDetail,
            ticket_revision: body.revision,
            target_draw_num: body.targetDrawNum,
            target_draw_date: body.targetDrawDate,
            ...(body.objective ? { coverage_objective: body.objective } : {}),
            ...(body.parentRecordId ? { parent_record_id: body.parentRecordId } : {}),
          }),
          purchased: false,
        }, nextRecordId(), '2026-09-08T01:01:00.000Z');
        return new Response(JSON.stringify({ ...base, record }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(base), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url === '/api/generate/probability') {
      const generation = {
        ...(body.strategyVersion ? { strategyVersion: body.strategyVersion } : {}),
        targetDrawNum: body.targetDrawNum,
        targetDrawDate: body.targetDrawDate,
        objective: body.objective,
        historyCutoffDrawNum: '26106',
        historySampleSize: 0,
        diagnostics: {
          probabilityReceiptInvalidated: false,
          receiptRecalculated: true,
          coverage: { probability: { anyPrizeMethod: 'exact' } },
        },
      };
      if (body.persist === true) {
        const pkg = PACKAGES.find(p => p.id === body.packageId);
        const record = saved({
          front: JSON.stringify(body.draws),
          back: '[]',
          excluded: JSON.stringify({
            mode: body.mode,
            package_id: body.packageId,
            pkg: pkg?.name,
            price: pkg?.price,
            additional: false,
            source: body.source,
            source_detail: body.sourceDetail,
            ticket_revision: body.revision,
            target_draw_num: body.targetDrawNum,
            target_draw_date: body.targetDrawDate,
            coverage_objective: body.objective,
            ...(body.parentRecordId ? { parent_record_id: body.parentRecordId } : {}),
          }),
          purchased: false,
        }, nextRecordId(), '2026-09-08T01:02:00.000Z');
        return new Response(JSON.stringify({ generation, record }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ generation }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url === '/api/generate') {
      const specs = (body.pkg?.configs || []).flatMap((config: any) =>
        Array.from({ length: config.count }, () => ({ f: config.f, b: config.b })),
      );
      const draws = specs.map((spec: any, index: number) => body.fixedDraws?.[index] || ({
        front: Array.from({ length: spec.f }, (_, offset) => ((index * 6 + offset) % 35) + 1).sort((a, b) => a - b),
        back: Array.from({ length: spec.b }, (_, offset) => ((index * 3 + offset) % 12) + 1).sort((a, b) => a - b),
      }));
      const lockedLines = Array.isArray(body.fixedDraws)
        ? body.fixedDraws.flatMap((draw: unknown, index: number) => (draw ? [index] : []))
        : [];
      const persistedSource = body.mode === 'stats'
        ? 'coverage_engine'
        : body.mode === 'iching'
          ? 'iching_local'
          : 'random_local';
      const persistedSourceDetail = persistedSource === 'coverage_engine'
        ? '目标期联合覆盖优化 · 历史开奖不参与概率加权'
        : persistedSource === 'iching_local'
          ? '起卦为种子 · 均匀随机 · 已购池去重'
          : '服务端均匀随机 · 已购池去重';
      const generation = {
        strategyVersion: 'random-deduplicated-v2',
        targetDrawNum: '26107',
        targetDrawDate: '2026-09-19',
        objective: body.objective || 'any_prize',
        diagnostics: body.persist === true ? { lockedLines } : {},
      };
      const base = {
        draws,
        source: persistedSource === 'random_local' ? 'random_engine' : persistedSource,
        sourceDetail: persistedSourceDetail,
        strategyVersion: 'random-deduplicated-v2',
        generation,
      };
      if (body.persist === true) {
        const record = saved({
          front: JSON.stringify(draws),
          back: '[]',
          excluded: JSON.stringify({
            mode: body.mode,
            package_id: body.pkg?.id,
            pkg: body.pkg?.name,
            price: body.pkg?.price,
            additional: false,
            source: persistedSource,
            source_detail: persistedSourceDetail,
            ticket_revision: body.revision ?? 1,
            target_draw_num: '26107',
            target_draw_date: '2026-09-19',
            coverage_objective: body.objective || 'any_prize',
            ...(body.parentRecordId ? { parent_record_id: body.parentRecordId } : {}),
          }),
          purchased: false,
        }, nextRecordId());
        return new Response(JSON.stringify({ ...base, persistedSource, persistedSourceDetail, record }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(base), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    return new Response(JSON.stringify({ error: `Unexpected request: ${url}` }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Harness />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('saved ticket lifecycle', () => {
  it('keeps generation pending until atomic persistence finishes and rejects duplicate actions', async () => {
    let finish!: (response: Response) => void;
    const onRecordPersisted = vi.fn();
    const record = saved({
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]),
      back: '[]',
      excluded: JSON.stringify({ mode: 'random', package_id: 'p_1', pkg: '单式体验', price: 2, source: 'random_local', ticket_revision: 1 }),
      purchased: false,
    }, '00000000-0000-0000-0000-000000000001');
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));

    let pending: Promise<void>;
    await act(async () => {
      pending = generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted });
    });
    expect(generator.isAnimating).toBe(true);
    expect(generator.phase).toBe('generating');
    expect(generator.currentDraws).toEqual([]);
    expect(generator.currentRecordId).toBeNull();

    await act(async () => {
      await generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted });
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(historyPostCalls(fetchMock)).toHaveLength(0);

    await act(async () => {
      finish(new Response(JSON.stringify({
        draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
        source: 'random_engine',
        persistedSource: 'random_local',
        persistedSourceDetail: '服务端均匀随机 · 已购池去重',
        generation: { strategyVersion: 'random-deduplicated-v2', targetDrawNum: '26107', targetDrawDate: '2026-09-19', objective: 'any_prize', diagnostics: { lockedLines: [] } },
        record,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
      await pending;
    });

    expect(generator.isAnimating).toBe(false);
    expect(generator.phase).toBe('idle');
    expect(generator.currentRecordId).toBe('00000000-0000-0000-0000-000000000001');
    expect(onRecordPersisted).toHaveBeenCalledTimes(1);
    expect(onRecordPersisted).toHaveBeenCalledWith(record);
    expect(historyPostCalls(fetchMock)).toHaveLength(0);
    const generateBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body || '{}'));
    expect(generateBody.persist).toBe(true);
    expect(generateBody.revision).toBe(1);
    expect('parentRecordId' in generateBody).toBe(false);
  });

  it('freezes the package, rerolls in a single persisted trip and keeps the previous purchased history intact', async () => {
    const records: HistoryRecord[] = [];
    const onRecordPersisted = vi.fn((record: HistoryRecord) => {
      records.push(record);
      history.prependHistoryRecord(record);
    });
    await act(async () => {
      await generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted });
    });
    const original = generator.currentTicket!;
    records[0].purchased = true;

    await act(async () => generator.setPkg(PACKAGES.find(p => p.id === 'p_88')!));
    expect(generator.currentPackage?.id).toBe('p_1');
    expect(formatSavedTicket(generator.currentTicket!, true)).toContain('¥2');

    await act(async () => { await generator.rerollLine(0); });

    expect(historyPostCalls(fetchMock)).toHaveLength(0);
    const generateCall = fetchMock.mock.calls.find(([url]) => url === '/api/generate');
    expect(generateCall).toBeDefined();
    const generateBody = JSON.parse(String(generateCall![1]?.body || '{}'));
    expect('results' in generateBody).toBe(false);
    expect(generateBody.persist).toBe(true);
    expect(generateBody.revision).toBe(1);
    expect(generateBody.fixedDraws).toEqual([]);

    const rerollCall = fetchMock.mock.calls.find(([url]) => url === '/api/generate/reroll');
    expect(rerollCall).toBeDefined();
    expect(JSON.parse(String(rerollCall![1]?.body || '{}'))).toEqual({
      packageId: 'p_1',
      draws: original.draws,
      index: 0,
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
      persist: true,
      mode: 'random',
      revision: 2,
      parentRecordId: original.recordId,
      objective: 'any_prize',
    });

    expect(onRecordPersisted).toHaveBeenCalledTimes(2);
    expect(generator.currentRecordId).toBe(records[1].id);
    expect(generator.currentRecordId).not.toBe(original.recordId);
    expect(generator.currentTicket?.createdAt).toBe(records[1].created_at);
    expect(generator.currentPackage?.price).toBe(2);
    expect(generator.currentTicket?.revision).toBe(2);
    expect(JSON.parse(records[1].excluded).ticket_revision).toBe(2);
    expect(JSON.parse(records[1].excluded).parent_record_id).toBe(original.recordId);
    expect(records[0].front).toBe(JSON.stringify(original.draws));
    expect(records[0].purchased).toBe(true);
    expect(generator.currentDraws).toEqual([rerolledLine]);
    expect(generator.currentDraws).toEqual(JSON.parse(records[1].front));
    expect(history.history.map(item => item.id)).toEqual([records[1].id, records[0].id]);
  });

  it('recalculates modified numbers in a single persisted trip and preserves previous ticket on 409', async () => {
    const records: HistoryRecord[] = [];
    const onRecordPersisted = vi.fn((record: HistoryRecord) => { records.push(record); });
    const onError = vi.fn();
    await act(async () => {
      await generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted, onError });
    });
    await act(async () => { await generator.rerollLine(0); });
    const modified = generator.currentTicket!;
    expect(modified.generation?.diagnostics?.probabilityReceiptInvalidated).toBe(true);

    await act(async () => { await generator.recalculateReceipt(); });

    const probCall = fetchMock.mock.calls.find(([url]) => url === '/api/generate/probability');
    expect(probCall).toBeDefined();
    expect(JSON.parse(String(probCall![1]?.body || '{}'))).toEqual({
      draws: modified.draws,
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
      objective: 'any_prize',
      persist: true,
      packageId: 'p_1',
      mode: 'random',
      source: 'random_local',
      sourceDetail: '单组重抽 · 第 1 组',
      strategyVersion: 'random-deduplicated-v2',
      revision: 3,
      parentRecordId: modified.recordId,
    });
    expect(historyPostCalls(fetchMock)).toHaveLength(0);
    expect(generator.currentDraws).toEqual(modified.draws);
    expect(generator.currentDraws).toEqual(JSON.parse(records[2].front));
    expect(generator.currentRecordId).toBe(records[2].id);
    expect(generator.currentTicket?.createdAt).toBe(records[2].created_at);
    expect(generator.currentTicket?.parentRecordId).toBe(modified.recordId);
    expect(generator.currentTicket?.revision).toBe(3);
    expect(generator.currentTicket?.generation?.diagnostics?.probabilityReceiptInvalidated).toBe(false);
    expect(records).toHaveLength(3);
    expect(JSON.parse(records[2].excluded).ticket_revision).toBe(3);
    expect(JSON.parse(records[2].excluded).parent_record_id).toBe(modified.recordId);
    expect(modified.generation?.diagnostics?.probabilityReceiptInvalidated).toBe(true);

    const lastSaved = generator.currentTicket;
    fetchMock.mockResolvedValueOnce(new Response('{"error":"target changed"}', {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    }));
    await act(async () => { await generator.recalculateReceipt(); });
    expect(generator.currentTicket).toBe(lastSaved);
    expect(records).toHaveLength(3);
    expect(generator.phase).toBe('idle');
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('target changed'));
  });

  it('prefers persistedSource and persistedSourceDetail returned by /api/generate', async () => {
    const onRecordPersisted = vi.fn();
    const record = saved({
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]),
      back: '[]',
      excluded: JSON.stringify({
        mode: 'stats',
        package_id: 'p_1',
        pkg: '单式体验',
        price: 2,
        source: 'coverage_engine',
        source_detail: '服务端规范化覆盖说明',
        ticket_revision: 1,
      }),
      purchased: false,
    }, '00000000-0000-0000-0000-000000000099');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      source: 'coverage_engine',
      sourceDetail: '原始覆盖说明',
      persistedSource: 'coverage_engine',
      persistedSourceDetail: '服务端规范化覆盖说明',
      generation: { strategyVersion: 'coverage-objective-v4', targetDrawNum: '26107', targetDrawDate: '2026-09-19', objective: 'any_prize', diagnostics: { lockedLines: [] } },
      record,
    }), { status: 201, headers: { 'Content-Type': 'application/json' } }));

    await act(async () => {
      await generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted });
    });

    expect(generator.currentSource).toBe('coverage_engine');
    expect(generator.currentSourceDetail).toBe('服务端规范化覆盖说明');
    expect(onRecordPersisted).toHaveBeenCalledWith(record);
  });

  it('still applies a committed 201 record and avoids save-failure error when onUpdateOfficialHistory rejects', async () => {
    const callOrder: string[] = [];
    const onRecordPersisted = vi.fn(() => { callOrder.push('onRecordPersisted'); });
    const onUpdateOfficialHistory = vi.fn(async () => {
      callOrder.push('onUpdateOfficialHistory');
      throw new Error('official history cache sync failed');
    });
    const onError = vi.fn();
    const serverHistory = [
      { lotteryDrawNum: '26106', lotteryDrawTime: '2026-09-16', lotteryDrawResult: '01 02 03 04 05 01 02' },
    ];
    const record = saved({
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]),
      back: '[]',
      excluded: JSON.stringify({
        mode: 'stats',
        package_id: 'p_1',
        pkg: '单式体验',
        price: 2,
        source: 'coverage_engine',
        source_detail: '目标期联合覆盖优化 · 历史开奖不参与概率加权',
        ticket_revision: 1,
      }),
      purchased: false,
    }, '00000000-0000-0000-0000-000000000101');
    const initialReveal = generator.revealRequest;

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      source: 'coverage_engine',
      persistedSource: 'coverage_engine',
      persistedSourceDetail: '目标期联合覆盖优化 · 历史开奖不参与概率加权',
      historyResults: serverHistory,
      generation: {
        strategyVersion: 'coverage-objective-v4',
        targetDrawNum: '26107',
        targetDrawDate: '2026-09-19',
        objective: 'any_prize',
        diagnostics: { lockedLines: [] },
      },
      record,
    }), { status: 201, headers: { 'Content-Type': 'application/json' } }));

    await act(async () => {
      await generator.generateLotto({
        lotteryResults: [],
        localDataReady: true,
        onRecordPersisted,
        onUpdateOfficialHistory,
        onError,
      });
    });

    expect(generator.currentTicket?.recordId).toBe(record.id);
    expect(generator.currentTicket?.createdAt).toBe(record.created_at);
    expect(generator.revealRequest).toBe(initialReveal + 1);
    expect(onRecordPersisted).toHaveBeenCalledTimes(1);
    expect(onRecordPersisted).toHaveBeenCalledWith(record);
    expect(onUpdateOfficialHistory).toHaveBeenCalledTimes(1);
    expect(onUpdateOfficialHistory).toHaveBeenCalledWith(serverHistory);
    expect(callOrder).toEqual(['onRecordPersisted', 'onUpdateOfficialHistory']);
    expect(onError).not.toHaveBeenCalled();
    expect(generator.phase).toBe('idle');
    expect(generator.isAnimating).toBe(false);
  });

  it('rejects a 201 record with empty created_at in applyPersistedRecord', async () => {
    const onRecordPersisted = vi.fn();
    const onError = vi.fn();
    const invalidRecord = saved({
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]),
      back: '[]',
      excluded: JSON.stringify({ mode: 'random', package_id: 'p_1', ticket_revision: 1 }),
      purchased: false,
    }, '00000000-0000-0000-0000-000000000102', '');

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      source: 'random_engine',
      persistedSource: 'random_local',
      generation: { strategyVersion: 'random-deduplicated-v2', targetDrawNum: '26107', targetDrawDate: '2026-09-19' },
      record: invalidRecord,
    }), { status: 201, headers: { 'Content-Type': 'application/json' } }));

    await act(async () => {
      await generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted, onError });
    });

    expect(generator.currentTicket).toBeNull();
    expect(onRecordPersisted).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith('生成未保存：服务端未返回已保存票面记录');
  });

  it('clears the displayed ticket only when that saved record was deleted', async () => {
    await act(async () => {
      await generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted: vi.fn() });
    });
    const original = generator.currentTicket;
    await act(async () => generator.clearDeletedTicket('another-record'));
    expect(generator.currentTicket).toBe(original);
    await act(async () => generator.clearDeletedTicket(original!.recordId));
    expect(generator.currentTicket).toBeNull();
    expect(generator.currentDraws).toEqual([]);
  });

  it('retains a locked line in the final saved payload, passes revision/parentRecordId, and disables its reroll', async () => {
    await act(async () => generator.setPkg(PACKAGES.find(p => p.id === 'p_5')!));
    const records: HistoryRecord[] = [];
    const onRecordPersisted = vi.fn((record: HistoryRecord) => { records.push(record); });
    const generate = () => generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted });

    await act(async () => { await generate(); });
    const firstRecord = records[0];
    const line = generator.currentDraws[0];

    await act(async () => generator.toggleLockLine(0));
    await act(async () => { await generator.rerollLine(0); });
    expect(onRecordPersisted).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/generate/reroll')).toHaveLength(0);

    await act(async () => { await generate(); });
    const generateCalls = fetchMock.mock.calls.filter(([url]) => url === '/api/generate');
    expect(generateCalls).toHaveLength(2);
    const secondBody = JSON.parse(String(generateCalls[1][1]?.body || '{}'));
    expect(secondBody.persist).toBe(true);
    expect(secondBody.revision).toBe(2);
    expect(secondBody.parentRecordId).toBe(firstRecord.id);
    expect(secondBody.fixedDraws).toEqual([line, null, null, null, null]);

    expect(historyPostCalls(fetchMock)).toHaveLength(0);
    expect(onRecordPersisted).toHaveBeenCalledTimes(2);
    expect(generator.currentDraws[0]).toEqual(line);
    expect(JSON.parse(records[1].front)[0]).toEqual(line);
    expect(JSON.parse(records[1].excluded).ticket_revision).toBe(2);
    expect(JSON.parse(records[1].excluded).parent_record_id).toBe(firstRecord.id);
  });

  it('retains the saved ticket on reroll failure and leaves no false history row on save failure', async () => {
    const onRecordPersisted = vi.fn();
    const onError = vi.fn();
    await act(async () => {
      await generator.generateLotto({ lotteryResults: [], localDataReady: true, onRecordPersisted, onError });
    });
    const original = generator.currentTicket;

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'database unavailable' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    }));
    await act(async () => { await generator.rerollLine(0); });
    expect(generator.currentTicket).toBe(original);
    expect(generator.isAnimating).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('database unavailable'));
    expect(onRecordPersisted).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: '目标期已变化' }), {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    }));
    await act(async () => { await generator.rerollLine(0); });
    expect(generator.currentTicket).toBe(original);
    expect(generator.isAnimating).toBe(false);
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('目标期已变化'));

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      draws: [rerolledLine],
      source: 'random_engine',
      sourceDetail: '单组重抽 · 第 1 组',
      generation: { targetDrawNum: '26107', targetDrawDate: '2026-09-19', diagnostics: { rerolledLine: 0, probabilityReceiptInvalidated: true } },
    }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
    await act(async () => { await generator.rerollLine(0); });
    expect(generator.currentTicket).toBe(original);
    expect(generator.isAnimating).toBe(false);
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('服务端未返回已保存票面记录'));

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"database unavailable"}', { status: 503 })));
    await act(async () => {
      await expect(history.saveHistoryRecord({ front: '[]', back: '[]', excluded: '{}', purchased: false })).rejects.toThrow('database unavailable');
    });
    expect(history.history).toHaveLength(0);
  });

  it('prepends persisted records, deduplicates by id, clears historyError, and supersedes stale in-flight fetchHistory', async () => {
    const oldRecord = saved({ front: '[]', back: '[]', excluded: '{}', purchased: false }, '00000000-0000-0000-0000-000000000010');
    const dupOld = saved({ front: '[]', back: '[]', excluded: '{"v":1}', purchased: false }, '00000000-0000-0000-0000-000000000020');
    const dupNew = saved({ front: '[]', back: '[]', excluded: '{"v":2}', purchased: false }, '00000000-0000-0000-0000-000000000020', '2026-09-08T02:00:00.000Z');
    const staleRecord = saved({ front: '[]', back: '[]', excluded: '{"stale":true}', purchased: false }, '00000000-0000-0000-0000-000000000030');

    await act(async () => {
      history.setHistory([oldRecord, dupOld]);
      history.setHistoryError('旧的加载错误');
    });

    let resolveFetch!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { resolveFetch = resolve; })));

    let pendingFetch: Promise<void>;
    await act(async () => { pendingFetch = history.fetchHistory(1, false, false); });
    expect(history.isFetchingHistory).toBe(true);

    await act(async () => { history.prependHistoryRecord(dupNew); });
    expect(history.isFetchingHistory).toBe(false);
    expect(history.historyError).toBeNull();
    expect(history.history).toEqual([dupNew, oldRecord]);

    await act(async () => {
      resolveFetch(new Response(JSON.stringify({ records: [staleRecord], hasMore: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));
      await pendingFetch;
    });
    expect(history.history).toEqual([dupNew, oldRecord]);
    expect(history.historyError).toBeNull();
    expect(history.isFetchingHistory).toBe(false);
  });

  it('keeps the actual prize unchanged on network failure and publishes the server result on success', async () => {
    const record = saved({ front: '[]', back: '[]', excluded: '{"actual_prize":5}', purchased: true });
    await act(async () => history.setHistory([record]));
    const request = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', request);
    await act(async () => { await expect(history.updateActualPrize(record.id, 10)).rejects.toThrow('Failed to fetch'); });
    expect(history.history[0]).toEqual(record); expect(history.historyError).toContain('实际奖金保存失败');
    const returned = { ...record, excluded: '{"actual_prize":10}' };
    request.mockResolvedValueOnce(new Response(JSON.stringify(returned)));
    await act(async () => { await history.updateActualPrize(record.id, 10); });
    expect(history.history[0]).toEqual(returned); expect(history.historyError).toBeNull();
  });

  it('keeps deletion pending and retains unrelated records added during the request', async () => {
    const record = saved({ front: '[]', back: '[]', excluded: '{}', purchased: false });
    await act(async () => history.setHistory([record]));
    let finish!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { finish = resolve; })));
    let pending: Promise<boolean>;
    await act(async () => { pending = history.deleteRecord(record.id); });
    expect(history.history).toEqual([record]);
    const another = { ...record, id: 'another' };
    await act(async () => history.setHistory(previous => [another, ...previous]));
    await act(async () => { finish(new Response('{"success":true}')); await pending; });
    expect(history.history).toEqual([another]);
  });

  it('loads every page for statistics instead of accepting the first 5000 as complete', async () => {
    const record = saved({ front: '[]', back: '[]', excluded: '{}', purchased: false });
    const request = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ records: [record], hasMore: true })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ records: [{ ...record, id: 'second' }], hasMore: false })));
    vi.stubGlobal('fetch', request);
    await act(async () => { await history.fetchHistory(1, false, true); });
    expect(history.history).toHaveLength(2); expect(history.historyComplete).toBe(true);
    expect(request.mock.calls[1][0]).toContain('offset=1');
  });
});
