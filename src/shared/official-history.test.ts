import { describe, expect, it } from 'vitest';
import { extractCompleteOfficialResultList, extractOfficialResultList, mergeOfficialResults, readStoredOfficialResults } from './official-history';
import type { LottoResult } from './lottery';

const draw = (lotteryDrawNum: string, lotteryDrawTime: string): LottoResult => ({
  lotteryDrawNum,
  lotteryDrawTime,
  lotteryDrawResult: '01 02 03 04 05 01 02',
});

describe('official lottery history persistence helpers', () => {
  it('keeps newer local cached draws ahead of stale cloud data', () => {
    const local = [draw('26048', '2026-06-16')];
    const staleCloud = [draw('26046', '2026-06-10')];

    const merged = mergeOfficialResults(local, staleCloud);

    expect(merged.map(item => item.lotteryDrawNum)).toEqual(['26048', '26046']);
  });

  it('deduplicates by draw number and keeps existing pool info', () => {
    const cached = [{ ...draw('26048', '2026-06-16'), poolBalanceAfterdraw: '900000000' }];
    const refreshed = [draw('26048', '2026-06-16')];

    expect(mergeOfficialResults(cached, refreshed)).toEqual(cached);
  });

  it('reads valid stored official history and drops malformed rows', () => {
    const storage = {
      length: 1,
      clear: () => undefined,
      getItem: () => JSON.stringify([
        draw('26047', '2026-06-13'),
        { lotteryDrawNum: 'broken' },
      ]),
      key: () => null,
      removeItem: () => undefined,
      setItem: () => undefined,
    } as unknown as Storage;

    expect(readStoredOfficialResults(storage).map(item => item.lotteryDrawNum)).toEqual(['26047']);
  });

  it('extracts official result lists from supported backend response shapes', () => {
    const latest = draw('26049', '2026-06-20');
    const older = draw('26048', '2026-06-17');

    expect(extractOfficialResultList({ value: { list: [latest] } })).toEqual([latest]);
    expect(extractOfficialResultList({ data: { list: [older] } })).toEqual([older]);
    expect(extractOfficialResultList([older, { lotteryDrawNum: 'broken' }])).toEqual([older]);
  });

  it('keeps the complete list for historical backtests while the standard helper remains capped', () => {
    const results = Array.from({ length: 75 }, (_, index) =>
      draw(String(27000 - index), '2026-01-01'),
    );

    expect(extractOfficialResultList({ value: { list: results } })).toHaveLength(50);
    expect(extractCompleteOfficialResultList({ value: { list: results } })).toHaveLength(75);
  });
});
