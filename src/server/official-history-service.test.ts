import { describe, expect, it, vi } from 'vitest';
import type { LottoResult } from '../shared/lottery';
import { createOfficialHistoryService } from './official-history-service';

const draw = (lotteryDrawNum: string, lotteryDrawTime: string): LottoResult => ({
  lotteryDrawNum,
  lotteryDrawTime,
  lotteryDrawResult: '01 02 03 04 05 01 02',
});

describe('server official history service', () => {
  it('releases a stalled shared refresh, preserves local rows and permits a new flight', async () => {
    vi.useFakeTimers();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      let finishOld: (value: any) => void;
      let finishNew: (value: any) => void;
      const fetchLotteryHistory = vi.fn()
        .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
        .mockImplementationOnce(() => new Promise(resolve => { finishNew = resolve; }));
      const service = createOfficialHistoryService({ fetchLotteryHistory, refreshTimeoutMs: 100 });
      const local = draw('26124', '2026-10-31');
      const first = service.refreshHistory({ existingResults: [local], force: true });
      const shared = service.refreshHistory({ existingResults: [local], force: true });
      await vi.advanceTimersByTimeAsync(100);
      for (const response of await Promise.all([first, shared])) {
        expect(response).toMatchObject({ value: { list: [local] }, sync: { state: 'unavailable' } });
      }
      expect(fetchLotteryHistory).toHaveBeenCalledTimes(1);

      const retry = service.refreshHistory({ force: true });
      await vi.advanceTimersByTimeAsync(0);
      // The late first fetch cannot clear/replace the newer in-flight refresh.
      finishOld!({ value: { list: [draw('26123', '2026-10-28')] } });
      await vi.advanceTimersByTimeAsync(0);
      const joinedRetry = service.refreshHistory({ force: true });
      expect(fetchLotteryHistory).toHaveBeenCalledTimes(2);
      finishNew!({ value: { list: [draw('26125', '2026-11-02')] } });
      for (const response of await Promise.all([retry, joinedRetry])) {
        expect(response.sync?.state).toBe('updated');
        expect(response.value.list[0].lotteryDrawNum).toBe('26125');
      }
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      warning.mockRestore();
      vi.useRealTimers();
    }
  });

  it('refreshes official history and merges it ahead of stale local results', async () => {
    const fetchLotteryHistory = vi.fn().mockResolvedValue({
      value: { list: [draw('26049', '2026-06-20')] },
    });
    const service = createOfficialHistoryService({ fetchLotteryHistory, ttlMs: 0 });

    const history = await service.refreshHistory({
      existingResults: [draw('26047', '2026-06-13')],
    });

    expect(history.value.list.map((item: LottoResult) => item.lotteryDrawNum)).toEqual(['26049', '26047']);
    expect(fetchLotteryHistory).toHaveBeenCalledTimes(1);
  });

  it('falls back to cached or provided results when the upstream source returns no usable rows', async () => {
    const fetchLotteryHistory = vi
      .fn()
      .mockResolvedValueOnce({ value: { list: [draw('26049', '2026-06-20')] } })
      .mockResolvedValueOnce({ value: { list: [] } });
    const service = createOfficialHistoryService({ fetchLotteryHistory, ttlMs: 0 });

    await service.refreshHistory();
    const history = await service.refreshHistory({
      existingResults: [draw('26047', '2026-06-13')],
    });

    expect(history.value.list.map((item: LottoResult) => item.lotteryDrawNum)).toEqual(['26049', '26047']);
  });
});
