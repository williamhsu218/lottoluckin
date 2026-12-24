import { describe, expect, it } from 'vitest';
import {
  getBacktestDateBounds,
  getGeneratedBacktestAvailability,
  getPortfolioLineCount,
  paginateBacktestItems,
  parseBacktestNumbers,
  resolveBacktestStart,
  runCustomBacktest,
} from './custom-backtest';

const results = [
  { lotteryDrawNum: '26003', lotteryDrawTime: '2026-01-08', lotteryDrawResult: '01 02 03 04 05 01 02', poolBalanceAfterdraw: '900000000' },
  { lotteryDrawNum: '26002', lotteryDrawTime: '2026-01-05', lotteryDrawResult: '01 02 03 08 09 01 07', poolBalanceAfterdraw: '900000000' },
  { lotteryDrawNum: '26001', lotteryDrawTime: '2026-01-01', lotteryDrawResult: '10 11 12 13 14 08 09', poolBalanceAfterdraw: '700000000' },
];

describe('custom number backtest', () => {
  it('parses mixed separators, sorts values, and removes duplicates', () => {
    expect(parseBacktestNumbers('05, 01 03、05', 35)).toEqual([1, 3, 5]);
    expect(() => parseBacktestNumbers('01 36', 35)).toThrow('1-35');
  });

  it('counts standard lines for single and compound selections', () => {
    expect(getPortfolioLineCount([
      { front: [1, 2, 3, 4, 5], back: [1, 2] },
      { front: [1, 2, 3, 4, 5, 6], back: [1, 2, 3] },
    ])).toBe(19);
  });

  it('replays the same purchase from an arbitrary date through the latest draw', () => {
    const summary = runCustomBacktest({
      draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      results,
      purchaseDate: '2026-01-01',
      majorPrizeMaxLevel: 2,
    });

    expect(summary.testedPeriodCount).toBe(3);
    expect(summary.standardLinesPerPeriod).toBe(1);
    expect(summary.totalCost).toBe(6);
    expect(summary.winningPeriodCount).toBe(2);
    expect(summary.bestLevel).toBe(1);
    expect(summary.levelCounts[1]).toBe(1);
    expect(summary.levelCounts[8]).toBe(1);
    expect(summary.firstWin).toMatchObject({ drawNum: '26002', purchaseNumber: 2, waitPeriods: 1 });
    expect(summary.firstMajor).toMatchObject({ drawNum: '26003', purchaseNumber: 3, waitPeriods: 2, prizeLevel: 1 });
    expect(summary.firstMajor).toMatchObject({
      officialFront: [1, 2, 3, 4, 5],
      officialBack: [1, 2],
      winningTicketLines: [{ lineNumber: 1, frontHits: [1, 2, 3, 4, 5], backHits: [1, 2], prizeLevel: 1 }],
    });
    expect(summary.outcomes.find(outcome => outcome.drawNum === '26002')).toMatchObject({
      bestLevel: 8,
      officialFront: [1, 2, 3, 8, 9],
      officialBack: [1, 7],
      winningTicketLines: [{
        ticketFront: [1, 2, 3, 4, 5],
        ticketBack: [1, 2],
        frontHits: [1, 2, 3],
        backHits: [1],
        prizeLevel: 8,
      }],
    });
  });

  it('maps a non-draw purchase date to the first draw on or after that date', () => {
    const bounds = getBacktestDateBounds(results);
    expect(bounds).toEqual({ startDate: '2026-01-01', endDate: '2026-01-08' });
    expect(getGeneratedBacktestAvailability('2026-01-03', bounds)).toMatchObject({
      status: 'ready',
      dataEndDate: '2026-01-08',
    });
    expect(resolveBacktestStart(results, '2026-01-03')).toMatchObject({
      purchaseDate: '2026-01-03',
      startDrawNum: '26002',
      startDrawTime: '2026-01-05',
    });

    const summary = runCustomBacktest({
      draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      results,
      purchaseDate: '2026-01-03',
    });
    expect(summary.testedPeriodCount).toBe(2);
    expect(summary.startDrawNum).toBe('26002');
    expect(summary.firstWin).toMatchObject({ drawNum: '26002', purchaseNumber: 1, waitPeriods: 0, waitDays: 2 });
  });

  it('keeps a generated record pending until an official draw reaches its date', () => {
    const bounds = getBacktestDateBounds(results);
    expect(getGeneratedBacktestAvailability('2026-01-09', bounds)).toEqual({
      status: 'pending',
      purchaseDate: '2026-01-09',
      dataStartDate: '2026-01-01',
      dataEndDate: '2026-01-08',
    });
    expect(getGeneratedBacktestAvailability('2026-01-09', {
      startDate: '2026-01-01',
      endDate: '2026-01-12',
    })).toMatchObject({ status: 'ready' });
    expect(getGeneratedBacktestAvailability('not-a-date', bounds)).toMatchObject({ status: 'unavailable' });
    expect(getGeneratedBacktestAvailability('2026-01-03', null)).toMatchObject({ status: 'unavailable' });
  });

  it('includes a draw held on the selected purchase date', () => {
    expect(resolveBacktestStart(results, '2026-01-05')).toMatchObject({ startDrawNum: '26002' });
  });

  it('counts every winning sub-line in a compound selection without expanding it', () => {
    const summary = runCustomBacktest({
      draws: [{ front: [1, 2, 3, 4, 5, 6], back: [1, 2, 3] }],
      results,
      purchaseDate: '2026-01-08',
      additional: true,
    });

    expect(summary.standardLinesPerPeriod).toBe(18);
    expect(summary.costPerPeriod).toBe(54);
    expect(summary.levelCounts[1]).toBe(1);
    expect(summary.levelCounts[2]).toBe(2);
    expect(summary.levelCounts[4]).toBe(5);
    expect(summary.totalWinningLines).toBeGreaterThan(4);
    expect(summary.estimatedPrize).toBe(18000);
    expect(summary.unknownPrizeCount).toBe(3);
  });

  it('rejects invalid ticket shapes and purchase dates outside the data range', () => {
    expect(() => runCustomBacktest({
      draws: [{ front: [1, 2, 3, 4], back: [1, 2] }],
      results,
      purchaseDate: '2026-01-01',
    })).toThrow('前区至少选择 5 个号码');
    expect(() => runCustomBacktest({
      draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      results,
      purchaseDate: '2025-12-31',
    })).toThrow('首次购买日期须在 2026-01-01 至 2026-01-08 之间');
    expect(() => resolveBacktestStart(results, '2026-02-31')).toThrow('请选择有效的首次购买日期');
  });
  it('paginates all winning details in fixed groups of 50', () => {
    const items = Array.from({ length: 121 }, (_, index) => index + 1);

    expect(paginateBacktestItems(items, 1)).toMatchObject({
      page: 1, totalItems: 121, totalPages: 3, startNumber: 1, endNumber: 50,
    });
    expect(paginateBacktestItems(items, 1).items).toEqual(items.slice(0, 50));
    expect(paginateBacktestItems(items, 2).items).toEqual(items.slice(50, 100));
    expect(paginateBacktestItems(items, 3)).toMatchObject({
      page: 3, totalPages: 3, startNumber: 101, endNumber: 121,
    });
    expect(paginateBacktestItems(items, 99).page).toBe(3);
    expect(paginateBacktestItems([], 1)).toMatchObject({
      page: 1, totalItems: 0, totalPages: 1, startNumber: 0, endNumber: 0,
    });
  });
});
