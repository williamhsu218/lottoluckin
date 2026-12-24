import { describe, expect, it } from 'vitest';
import { nextScheduledDrawDate, resolveTargetDrawContext } from './target-draw';
import type { HolidayClosureRange } from './holiday-closures';

describe('target draw resolution', () => {
  it('moves from a Wednesday issue to the next Saturday issue', () => {
    expect(resolveTargetDrawContext('26106', '2026-09-16')).toEqual({
      latestDrawNum: '26106',
      latestDrawDate: '2026-09-16',
      targetDrawNum: '26107',
      targetDrawDate: '2026-09-19',
    });
  });

  it('resets the issue sequence when the next scheduled draw enters a new year', () => {
    expect(resolveTargetDrawContext('26153', '2026-12-30')).toMatchObject({
      targetDrawNum: '27001',
      targetDrawDate: '2027-01-02',
    });
  });

  it('rejects malformed dates and finds Monday after Saturday', () => {
    expect(nextScheduledDrawDate('2026-09-19')).toBe('2026-09-21');
    expect(resolveTargetDrawContext('bad', '2026-09-16')).toBeNull();
    expect(resolveTargetDrawContext('26106', 'bad')).toBeNull();
  });

  it('skips built-in 2025, 2026, and 2027 Spring Festival holiday closures and reports skipped label', () => {
    expect(resolveTargetDrawContext('25011', '2025-01-25')).toEqual({
      latestDrawNum: '25011',
      latestDrawDate: '2025-01-25',
      targetDrawNum: '25012',
      targetDrawDate: '2025-02-08',
      skippedHolidayLabel: '2025年春节休市',
    });
    expect(resolveTargetDrawContext('26018', '2026-02-11')).toEqual({
      latestDrawNum: '26018',
      latestDrawDate: '2026-02-11',
      targetDrawNum: '26019',
      targetDrawDate: '2026-02-25',
      skippedHolidayLabel: '2026年春节休市',
    });
    expect(resolveTargetDrawContext('27014', '2027-02-03')).toEqual({
      latestDrawNum: '27014',
      latestDrawDate: '2027-02-03',
      targetDrawNum: '27015',
      targetDrawDate: '2027-02-15',
      skippedHolidayLabel: '2027年春节休市',
    });
  });

  it('handles disabled closures, cross-year holiday closures, and 120-day infinite-loop guard', () => {
    const disabled: HolidayClosureRange[] = [
      { id: 'c1', label: '2026年春节休市', startDate: '2026-02-14', endDate: '2026-02-23', enabled: false },
    ];
    expect(resolveTargetDrawContext('26018', '2026-02-11', disabled)).toEqual({
      latestDrawNum: '26018',
      latestDrawDate: '2026-02-11',
      targetDrawNum: '26019',
      targetDrawDate: '2026-02-14',
    });

    const newYearClosure: HolidayClosureRange[] = [
      { id: 'ny', label: '跨年临时休市', startDate: '2026-12-30', endDate: '2027-01-03', enabled: true },
    ];
    expect(resolveTargetDrawContext('26152', '2026-12-28', newYearClosure)).toEqual({
      latestDrawNum: '26152',
      latestDrawDate: '2026-12-28',
      targetDrawNum: '27001',
      targetDrawDate: '2027-01-04',
      skippedHolidayLabel: '跨年临时休市',
    });

    const endless: HolidayClosureRange[] = [
      { id: 'a', label: '长假1', startDate: '2026-01-01', endDate: '2026-03-01', enabled: true },
      { id: 'b', label: '长假2', startDate: '2026-03-02', endDate: '2026-05-01', enabled: true },
      { id: 'c', label: '长假3', startDate: '2026-05-02', endDate: '2026-06-30', enabled: true },
    ];
    expect(nextScheduledDrawDate('2026-01-01', endless)).toBeNull();
  });
});
