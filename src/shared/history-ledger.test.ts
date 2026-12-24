import { describe, expect, it } from 'vitest';
import { buildHistoryLedger, getHistoryRecordCost, groupHistoryLedgerByMonth, summarizeHistoryLedger } from './history-ledger';

const results = [{
  lotteryDrawNum: '26050',
  lotteryDrawResult: '01 02 03 04 05 06 07',
  lotteryDrawTime: '2026-07-20',
  poolBalanceBeforeDraw: '900000000', poolBalanceAfterdraw: '900000000',
}];

describe('history ledger', () => {
  it('derives package cost and estimated prize from purchased records', () => {
    const record = {
      id: 'won',
      front: JSON.stringify([{ front: [1, 2, 3, 8, 9], back: [6, 7] }]),
      back: '[]',
      excluded: JSON.stringify({ pkg: '单注体验', purchased_at: '2026-07-19T10:00:00.000Z' }),
      purchased: true,
      created_at: '2026-07-19T09:00:00.000Z',
    };

    expect(getHistoryRecordCost(record)).toBe(2);
    const entries = buildHistoryLedger([record], results);
    expect(entries[0]).toMatchObject({
      status: 'won',
      cost: 2,
      prize: 200,
      estimatedPrize: 200,
      prizeIsEstimated: false,
      net: 198,
    });
  });

  it('prefers a recorded actual prize over a floating estimate', () => {
    const record = {
      id: 'jackpot',
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [6, 7] }]),
      back: '[]',
      excluded: JSON.stringify({
        pkg: '单注体验',
        price: 2,
        purchased_at: '2026-07-19T10:00:00.000Z',
        actual_prize: 8123456,
      }),
      purchased: true,
      created_at: '2026-07-19T09:00:00.000Z',
    };

    const entries = buildHistoryLedger([record], results);
    expect(entries[0]).toMatchObject({
      status: 'won',
      prize: 8123456,
      actualPrize: 8123456,
      prizeIsEstimated: false,
      net: 8123454,
    });
  });

  it('recovers additional standard-ticket cost from metadata without a stored price', () => {
    const record = {
      id: 'additional-five',
      front: JSON.stringify([{ front: [1, 2, 3, 4, 5], back: [6, 7] }]),
      back: '[]',
      excluded: JSON.stringify({
        package_id: 'p_5',
        pkg: '标准5注·追加',
        additional: true,
        purchased_at: '2026-07-19T10:00:00.000Z',
      }),
      purchased: true,
      created_at: '2026-07-19T09:00:00.000Z',
    };

    expect(getHistoryRecordCost(record)).toBe(15);
  });

  it('summarizes spend, prize, net and monthly totals', () => {
    const records = [
      {
        id: 'won',
        front: JSON.stringify([{ front: [1, 2, 3, 8, 9], back: [6, 7] }]),
        back: '[]',
        excluded: JSON.stringify({ pkg: '单注体验', purchased_at: '2026-07-19T10:00:00.000Z' }),
        purchased: true,
        created_at: '2026-07-19T09:00:00.000Z',
      },
      {
        id: 'lost',
        front: JSON.stringify([{ front: [11, 12, 13, 14, 15], back: [1, 2] }]),
        back: '[]',
        excluded: JSON.stringify({ pkg: '标准满票', purchased_at: '2026-07-18T10:00:00.000Z' }),
        purchased: true,
        created_at: '2026-07-18T09:00:00.000Z',
      },
    ];
    const entries = buildHistoryLedger(records, results);

    expect(summarizeHistoryLedger(entries)).toMatchObject({
      purchaseCount: 2,
      winningCount: 1,
      totalCost: 12,
      totalPrize: 200,
      net: 188,
      winRate: 0.5,
    });
    expect(groupHistoryLedgerByMonth(entries)).toEqual([
      { month: '2026-07', cost: 12, prize: 200 },
    ]);
  });
});
