import { describe, expect, it } from 'vitest';
import { buildHistoricalPrizeTrendSummary } from './historical-prize-trend';

const record = (id: string, createdAt: string, front: number[], back: number[]) => ({
  id,
  created_at: createdAt,
  front: JSON.stringify([{ front, back }]),
});

const result = (drawNum: string, drawTime: string, numbers: string) => ({
  lotteryDrawNum: drawNum,
  lotteryDrawTime: drawTime,
  lotteryDrawResult: numbers,
});

describe('historical prize number trend', () => {
  it('aggregates matched ticket numbers from later first-to-fourth prize periods', () => {
    const summary = buildHistoricalPrizeTrendSummary([
      record('a', '2026-06-10T10:00:00.000Z', [1, 2, 3, 4, 5], [1, 2]),
      record('b', '2026-06-12T10:00:00.000Z', [1, 6, 7, 8, 9], [3, 4]),
    ], [
      result('26050', '2026-06-11', '01 02 03 04 05 01 03'),
      result('26051', '2026-06-13', '01 06 07 08 09 03 04'),
      result('26052', '2026-06-14', '01 02 10 11 12 05 06'),
    ]);

    expect(summary.generatedRecordCount).toBe(2);
    expect(summary.testedDrawCount).toBe(5);
    expect(summary.winningRecordCount).toBe(2);
    expect(summary.winningPeriodCount).toBe(2);
    expect(summary.winningGroupCount).toBe(2);
    expect(summary.front.slice(0, 2).map(item => [item.number, item.hitCount])).toEqual([[1, 2], [2, 1]]);
    expect(summary.back.slice(0, 2).map(item => [item.number, item.hitCount])).toEqual([[1, 1], [3, 1]]);
    expect(summary.front[0].prizeLevelCounts[2]).toBe(1);
    expect(summary.front.find(item => item.number === 6)?.prizeLevelCounts[1]).toBe(1);
  });

  it('starts strictly after the generated calendar date to avoid same-day lookahead', () => {
    const summary = buildHistoricalPrizeTrendSummary([
      record('same-day', '2026-06-10T10:00:00.000Z', [1, 2, 3, 4, 5], [1, 2]),
    ], [
      result('26049', '2026-06-10', '01 02 03 04 05 01 02'),
      result('26050', '2026-06-11', '01 02 03 04 05 01 02'),
    ]);

    expect(summary.testedDrawCount).toBe(1);
    expect(summary.winningPeriodCount).toBe(1);
  });

  it('ignores malformed records and official results without changing other data', () => {
    const summary = buildHistoricalPrizeTrendSummary([
      { id: 'bad', created_at: 'not-a-date', front: 'not-json' },
      record('valid', '2026-06-10T10:00:00.000Z', [1, 2, 3, 4, 5], [1, 2]),
    ], [
      result('bad', '2026-06-11', '01 02 03'),
      result('26050', '2026-06-11', '01 02 03 04 05 01 02'),
    ]);

    expect(summary.generatedRecordCount).toBe(1);
    expect(summary.testedDrawCount).toBe(1);
    expect(summary.front.map(item => item.number)).toEqual([1, 2, 3, 4, 5]);
  });

  it('excludes self-entered manual purchase records from generated-number analysis', () => {
    const manual = {
      ...record('manual', '2026-06-10T10:00:00.000Z', [1, 2, 3, 4, 5], [1, 2]),
      excluded: JSON.stringify({ mode: 'manual', source: 'manual_entry' }),
    };
    const summary = buildHistoricalPrizeTrendSummary([
      manual,
      record('generated', '2026-06-10T10:00:00.000Z', [6, 7, 8, 9, 10], [3, 4]),
    ], [
      result('26050', '2026-06-11', '01 02 03 04 05 01 02'),
      result('26051', '2026-06-11', '06 07 08 09 10 03 04'),
    ]);

    expect(summary.generatedRecordCount).toBe(1);
    expect(summary.testedDrawCount).toBe(2);
    expect(summary.front.map(item => item.number)).toEqual([6, 7, 8, 9, 10]);
  });
});
