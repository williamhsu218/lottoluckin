import { describe, expect, it } from 'vitest';
import {
  PACKAGES,
  checkHits,
  expandDraw,
  findPackageByStoredValue,
  getCombinations,
  
  
  getHistoryPreviewDraws,
  getPackagePurchaseOptions,
  getPackageStandardLineCount,
  getPrizeLevel,
  parseHistoryRecord,
} from './lottery';

describe('lottery rule helpers', () => {
  it('generates combinations for basic and edge cases', () => {
    expect(getCombinations([1, 2, 3], 2)).toEqual([
      [1, 2],
      [1, 3],
      [2, 3],
    ]);
    expect(getCombinations([1, 2], 0)).toEqual([[]]);
    expect(getCombinations([1, 2], 3)).toEqual([]);
  });

  it('expands multiplex draws into standard tickets', () => {
    const expanded = expandDraw({
      front: [1, 2, 3, 4, 5, 6],
      back: [1, 2, 3],
    });

    expect(expanded).toHaveLength(18);
    expect(expanded[0]).toEqual({ front: [1, 2, 3, 4, 5], back: [1, 2] });
    expect(expanded.at(-1)).toEqual({ front: [2, 3, 4, 5, 6], back: [2, 3] });
  });

  it('maps front and back hit counts to Super Lotto prize levels', () => {
    expect(getPrizeLevel(5, 2)).toBe(1);
    expect(getPrizeLevel(5, 1)).toBe(2);
    expect(getPrizeLevel(5, 0)).toBe(3);
    expect(getPrizeLevel(4, 2)).toBe(3);
    expect(getPrizeLevel(4, 1)).toBe(4);
    expect(getPrizeLevel(3, 2)).toBe(5);
    expect(getPrizeLevel(4, 0)).toBe(5);
    expect(getPrizeLevel(3, 1)).toBe(6);
    expect(getPrizeLevel(2, 2)).toBe(6);
    expect(getPrizeLevel(3, 0)).toBe(7);
    expect(getPrizeLevel(1, 2)).toBe(7);
    expect(getPrizeLevel(2, 1)).toBe(7);
    expect(getPrizeLevel(0, 2)).toBe(7);
    expect(getPrizeLevel(2, 0)).toBe(0);
  });

  it('parses stored generated history records', () => {
    expect(parseHistoryRecord({
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]),
    })).toEqual([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]);
    expect(parseHistoryRecord({ front: 'not json' })).toEqual([]);
  });

  it('previews multiple generated lines before expanding a history record', () => {
    const draws = [
      { front: [1, 2, 3, 4, 5], back: [1, 2] },
      { front: [6, 7, 8, 9, 10], back: [3, 4] },
      { front: [11, 12, 13, 14, 15], back: [5, 6] },
      { front: [16, 17, 18, 19, 20], back: [7, 8] },
    ];

    expect(getHistoryPreviewDraws(draws, false)).toEqual(draws.slice(0, 3));
    expect(getHistoryPreviewDraws(draws, true)).toEqual(draws);
  });

  it('prices standard basic and additional purchase options using official per-line fees', () => {
    expect(getPackagePurchaseOptions(PACKAGES[0])).toEqual([
      { id: 'basic', label: '普通', packageName: '标准1注', price: 2, additional: false },
      { id: 'additional', label: '追加', packageName: '标准1注·追加', price: 3, additional: true },
    ]);
    expect(getPackagePurchaseOptions(PACKAGES[1])).toEqual([
      { id: 'basic', label: '普通', packageName: '标准5注', price: 10, additional: false },
      { id: 'additional', label: '追加', packageName: '标准5注·追加', price: 15, additional: true },
    ]);
    expect(findPackageByStoredValue(undefined, '单注体验')?.id).toBe('p_1');
    expect(findPackageByStoredValue(undefined, '标准满票')?.id).toBe('p_5');
  });

  it.each([
    ['p_18', 9, 18, 27], ['p_28', 14, 28, 42], ['p_36', 18, 36, 54],
    ['p_58', 29, 58, 87], ['p_66', 33, 66, 99], ['p_88', 44, 88, 132],
  ] as const)('matches official basic and additional amounts for %s', (id, lines, basic, additional) => {
    const pkg = PACKAGES.find(item => item.id === id)!;
    expect(getPackageStandardLineCount(pkg)).toBe(lines);
    expect(getPackagePurchaseOptions(pkg).map(option => option.price)).toEqual([basic, additional]);
    expect(findPackageByStoredValue(undefined, `${pkg.name}·追加`)?.id).toBe(id);
  });

  it('checks a standard winning ticket against the next available draw', () => {
    const result = checkHits({
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]),
      excluded: '{}',
      created_at: '2026-06-13T10:00:00.000Z',
    }, [
      {
        lotteryDrawNum: '26048',
        lotteryDrawResult: '09 10 11 12 13 03 04',
        lotteryDrawTime: '2026-06-16',
        poolBalanceAfterdraw: '100000000',
      },
      {
        lotteryDrawNum: '26047',
        lotteryDrawResult: '01 02 03 04 05 01 02',
        lotteryDrawTime: '2026-06-13',
        poolBalanceAfterdraw: '900000000',
      },
    ]);

    expect(result?.drawNum).toBe('26047');
    expect(result?.winningLines).toHaveLength(1);
    expect(result?.winningLines?.[0].highestPrize).toBe(1);
    expect(result?.winningLines?.[0].hasFloating).toBe(true);
  });

  it('leaves unannounced floating prizes incomplete for an additional purchase', () => {
    const result = checkHits({
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [1, 2] }]),
      excluded: JSON.stringify({ additional: true }),
      created_at: '2026-06-13T10:00:00.000Z',
    }, [{
      lotteryDrawNum: '26047',
      lotteryDrawResult: '01 02 03 04 05 01 02',
      lotteryDrawTime: '2026-06-13',
      poolBalanceAfterdraw: '900000000',
    }]);

    expect(result?.additional).toBe(true);
    expect(result?.winningLines?.[0].totalPrizeNum).toBeNull();
  });

  it('moves purchases at or after 21:00 to the next draw date', () => {
    const result = checkHits({
      front: JSON.stringify([{ front: [9, 10, 11, 12, 13], back: [3, 4] }]),
      excluded: '{}',
      created_at: '2026-06-13T21:30:00.000Z',
    }, [
      {
        lotteryDrawNum: '26048',
        lotteryDrawResult: '09 10 11 12 13 03 04',
        lotteryDrawTime: '2026-06-16',
        poolBalanceAfterdraw: '100000000',
      },
      {
        lotteryDrawNum: '26047',
        lotteryDrawResult: '01 02 03 04 05 01 02',
        lotteryDrawTime: '2026-06-13',
        poolBalanceAfterdraw: '900000000',
      },
    ]);

    expect(result?.drawNum).toBe('26048');
    expect(result?.winningLines?.[0].highestPrize).toBe(1);
  });

  it('uses the persisted target issue instead of re-inferring it from purchase time', () => {
    const result = checkHits({
      front: JSON.stringify([{ front: [9, 10, 11, 12, 13], back: [3, 4] }]),
      excluded: JSON.stringify({ target_draw_num: '26048' }),
      created_at: '2026-06-13T10:00:00.000Z',
    }, [
      {
        lotteryDrawNum: '26048',
        lotteryDrawResult: '09 10 11 12 13 03 04',
        lotteryDrawTime: '2026-06-16',
      },
      {
        lotteryDrawNum: '26047',
        lotteryDrawResult: '01 02 03 04 05 01 02',
        lotteryDrawTime: '2026-06-13',
      },
    ]);

    expect(result?.drawNum).toBe('26048');
    expect(result?.winningLines?.[0].highestPrize).toBe(1);
  });

  it('reports best partial hits when no prize is won', () => {
    const result = checkHits({
      front: JSON.stringify([{ front: [1, 2, 8, 9, 10], back: [3, 4] }]),
      excluded: '{}',
      created_at: '2026-06-13T10:00:00.000Z',
    }, [
      {
        lotteryDrawNum: '26047',
        lotteryDrawResult: '01 02 03 04 05 01 02',
        lotteryDrawTime: '2026-06-13',
        poolBalanceAfterdraw: '900000000',
      },
    ]);

    expect(result?.winningLines).toHaveLength(0);
    expect(result?.bestNoPrizeInfo).toEqual({ fHits: [1, 2], bHits: [] });
    expect(result?.bestNoPrizeComboNum).toBe(1);
  });
});
