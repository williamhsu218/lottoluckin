import { describe, expect, it } from 'vitest';
import {
  formatCalendarDate,
  getCalendarMonthDays,
  isCalendarDateInRange,
  parseCalendarDate,
  shiftCalendarMonth,
  shiftCalendarYear,
} from './calendar';

describe('backtest calendar helpers', () => {
  it('builds a six-week Monday-first month grid', () => {
    const days = getCalendarMonthDays(parseCalendarDate('2010-01-01')!);
    expect(days).toHaveLength(42);
    expect(days[0]).toMatchObject({ value: '2009-12-28', inCurrentMonth: false });
    expect(days[4]).toMatchObject({ value: '2010-01-01', day: 1, inCurrentMonth: true });
    expect(days[41].value).toBe('2010-02-07');
  });

  it('shifts months without leaking the selected day', () => {
    const shifted = shiftCalendarMonth(parseCalendarDate('2024-01-31')!, 1);
    expect(formatCalendarDate(shifted)).toBe('2024-02-01');
  });

  it('shifts whole years while preserving the visible month', () => {
    const shifted = shiftCalendarYear(parseCalendarDate('2024-02-29')!, 1);
    expect(formatCalendarDate(shifted)).toBe('2025-02-01');
  });

  it('validates exact calendar dates and inclusive bounds', () => {
    expect(parseCalendarDate('2026-02-31')).toBeNull();
    expect(isCalendarDateInRange('2007-05-30', '2007-05-30', '2026-08-12')).toBe(true);
    expect(isCalendarDateInRange('2007-05-29', '2007-05-30', '2026-08-12')).toBe(false);
  });
});
