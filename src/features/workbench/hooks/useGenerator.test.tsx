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
const saved = (input: any, id = '00000000-0000-0000-0000-000000000001'): HistoryRecord => ({ ...input, id, created_at: '2026-09-08T01:00:00.000Z' });
const rerolledLine = { front: [10, 15, 20, 25, 30], back: [4, 11] };
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(async () => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    if (url === '/api/generate/reroll') {
      const draws = body.draws.map((draw: any, index: number) => (index === body.index ? rerolledLine : draw));
      return new Response(JSON.stringify({
        draws,
        source: 'random_engine',
        sourceDetail: `单组重抽 · 第 ${body.index + 1} 组`,
        strategyVersion: 'random-deduplicated-v2',
        probabilityReceiptInvalidated: true,
        generation: {
          strategyVersion: 'random-deduplicated-v2',
          targetDrawNum: body.targetDrawNum,
          targetDrawDate: body.targetDrawDate,
          diagnostics: { rerolledLine: body.index, probabilityReceiptInvalidated: true },
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const specs = (body.pkg?.configs || []).flatMap((config: any) =>
      Array.from({ length: config.count }, () => ({ f: config.f, b: config.b })),
    );
    const draws = specs.map((spec: any, index: number) => body.fixedDraws?.[index] || ({
      front: Array.from({ length: spec.f }, (_, offset) => ((index * 6 + offset) % 35) + 1).sort((a, b) => a - b),
      back: Array.from({ length: spec.b }, (_, offset) => ((index * 3 + offset) % 12) + 1).sort((a, b) => a - b),
    }));
    return new Response(JSON.stringify({
      draws,
      source: 'random_engine',
      generation: {
        strategyVersion: 'random-deduplicated-v2',
        targetDrawNum: '26107',
        targetDrawDate: '2026-09-19',
        objective: 'any_prize',
        diagnostics: {},
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Harness />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('saved ticket lifecycle', () => {
  it('keeps generation pending until persistence finishes and rejects duplicate actions', async () => {
    let finish!: (record: HistoryRecord) => void;
    const save = vi.fn((record: any) => new Promise<HistoryRecord>(resolve => { finish = () => resolve(saved(record)); }));
    let pending: Promise<void>;
    await act(async () => { pending = generator.generateLotto({ lotteryResults: [], localDataReady: true, onSaveRecord: save }); });
    expect(generator.isAnimating).toBe(true); expect(generator.phase).toBe('saving'); expect(generator.currentDraws).toEqual([]); expect(generator.currentRecordId).toBeNull();
    await act(async () => { await generator.generateLotto({ lotteryResults: [], localDataReady: true, onSaveRecord: save }); });
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => { finish(saved({})); await pending; });
    expect(generator.isAnimating).toBe(false); expect(generator.currentRecordId).toBe('00000000-0000-0000-0000-000000000001');
  });

  it('freezes the package, rerolls to a new record and keeps the previous purchased history intact', async () => {
    const records: HistoryRecord[] = [];
    const save = vi.fn(async (input: any) => { const record = saved(input, `00000000-0000-0000-0000-${String(records.length + 1).padStart(12, '0')}`); records.push(record); return record; });
    await act(async () => { await generator.generateLotto({ lotteryResults: [], localDataReady: true, onSaveRecord: save }); });
    const original = generator.currentTicket!;
    records[0].purchased = true;
    await act(async () => generator.setPkg(PACKAGES.find(p => p.id === 'p_88')!));
    expect(generator.currentPackage?.id).toBe('p_1'); expect(formatSavedTicket(generator.currentTicket!, true)).toContain('¥2');
    await act(async () => { await generator.rerollLine(0); });
    const generateCall = fetchMock.mock.calls.find(([url]) => url === '/api/generate');
    expect(generateCall).toBeDefined();
    expect('results' in JSON.parse(String(generateCall![1]?.body || '{}'))).toBe(false);
    const rerollCall = fetchMock.mock.calls.find(([url]) => url === '/api/generate/reroll');
    expect(rerollCall).toBeDefined();
    expect(JSON.parse(String(rerollCall![1]?.body || '{}'))).toEqual({
      packageId: 'p_1',
      draws: original.draws,
      index: 0,
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
    });
    expect(generator.currentRecordId).not.toBe(original.recordId);
    expect(generator.currentPackage?.price).toBe(2); expect(generator.currentTicket?.revision).toBe(2);
    expect(JSON.parse(records[1].excluded).parent_record_id).toBe(original.recordId);
    expect(records[0].front).toBe(JSON.stringify(original.draws)); expect(records[0].purchased).toBe(true);
    expect(generator.currentDraws).toEqual([rerolledLine]);
    expect(generator.currentDraws).toEqual(JSON.parse(records[1].front));
  });

  it('recalculates modified numbers into a child version and keeps the old receipt invalidated', async () => {
    const records: HistoryRecord[] = [];
    const save = vi.fn(async (input: any) => { const record = saved(input, `00000000-0000-0000-0000-${String(records.length + 1).padStart(12, '0')}`); records.push(record); return record; });
    const onError = vi.fn();
    await act(async () => { await generator.generateLotto({ lotteryResults: [], localDataReady: true, onSaveRecord: save, onError }); });
    await act(async () => { await generator.rerollLine(0); });
    const modified = generator.currentTicket!;
    expect(modified.generation?.diagnostics?.probabilityReceiptInvalidated).toBe(true);
    const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ generation: { ...modified.generation,
      diagnostics: { probabilityReceiptInvalidated: false, receiptRecalculated: true, coverage: { probability: { anyPrizeMethod: 'exact' } } } } })));
    vi.stubGlobal('fetch', request);
    await act(async () => { await generator.recalculateReceipt(); });
    expect(JSON.parse(request.mock.calls[0][1]?.body as string).draws).toEqual(modified.draws);
    expect(generator.currentDraws).toEqual(modified.draws);
    expect(generator.currentTicket?.parentRecordId).toBe(modified.recordId);
    expect(generator.currentTicket?.revision).toBe(3);
    expect(generator.currentTicket?.generation?.diagnostics?.probabilityReceiptInvalidated).toBe(false);
    expect(records).toHaveLength(3);
    expect(modified.generation?.diagnostics?.probabilityReceiptInvalidated).toBe(true);
    const lastSaved = generator.currentTicket;
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"target changed"}', { status: 409 })));
    await act(async () => { await generator.recalculateReceipt(); });
    expect(generator.currentTicket).toBe(lastSaved); expect(records).toHaveLength(3); expect(generator.phase).toBe('idle');
  });

  it('clears the displayed ticket only when that saved record was deleted', async () => {
    await act(async () => { await generator.generateLotto({ lotteryResults: [], localDataReady: true, onSaveRecord: async input => saved(input) }); });
    const original = generator.currentTicket;
    await act(async () => generator.clearDeletedTicket('another-record'));
    expect(generator.currentTicket).toBe(original);
    await act(async () => generator.clearDeletedTicket(original!.recordId));
    expect(generator.currentTicket).toBeNull(); expect(generator.currentDraws).toEqual([]);
  });

  it('retains a locked line in the final saved payload and disables its reroll', async () => {
    await act(async () => generator.setPkg(PACKAGES.find(p => p.id === 'p_5')!));
    const save = vi.fn(async (input: any) => saved(input));
    const generate = () => generator.generateLotto({ lotteryResults: [], localDataReady: true, onSaveRecord: save });
    await act(async () => { await generate(); });
    const line = generator.currentDraws[0];
    await act(async () => generator.toggleLockLine(0));
    await act(async () => { await generator.rerollLine(0); });
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => { await generate(); });
    expect(generator.currentDraws[0]).toEqual(line);
    expect(JSON.parse(save.mock.calls[1][0].front)[0]).toEqual(line);
  });

  it('retains the saved ticket on reroll failure and leaves no false history row on save failure', async () => {
    const save = vi.fn(async (input: any) => saved(input));
    const onError = vi.fn();
    await act(async () => { await generator.generateLotto({ lotteryResults: [], localDataReady: true, onSaveRecord: save, onError }); });
    const original = generator.currentTicket;
    save.mockRejectedValueOnce(new Error('database unavailable'));
    await act(async () => { await generator.rerollLine(0); });
    expect(generator.currentTicket).toBe(original); expect(generator.isAnimating).toBe(false); expect(onError).toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: '目标期已变化' }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
    await act(async () => { await generator.rerollLine(0); });
    expect(generator.currentTicket).toBe(original);
    expect(generator.isAnimating).toBe(false);
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('目标期已变化'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"database unavailable"}', { status: 503 })));
    await act(async () => { await expect(history.saveHistoryRecord({ front: '[]', back: '[]', excluded: '{}', purchased: false })).rejects.toThrow('database unavailable'); });
    expect(history.history).toHaveLength(0);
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
