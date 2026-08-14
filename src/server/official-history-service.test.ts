import { describe, expect, it, vi } from 'vitest';
import type { LottoResult } from '../shared/lottery';
import officialHistoryService from './official-history-service.cjs';

const { createOfficialHistoryService } = officialHistoryService as any;

const draw = (lotteryDrawNum: string, lotteryDrawTime: string): LottoResult => ({
  lotteryDrawNum,
  lotteryDrawTime,
  lotteryDrawResult: '01 02 03 04 05 01 02',
});

describe('server official history service', () => {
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
