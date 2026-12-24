import { describe, expect, it } from 'vitest';
import {
  cloneDefaultHolidayClosures,
  DEFAULT_HOLIDAY_CLOSURES,
  findActiveHolidayClosure,
  sanitizeHolidayClosures,
  validateHolidayClosures,
} from './holiday-closures';

describe('holiday closures validation and matching', () => {
  it('provides built-in 2025-2027 China Sports Lottery Spring Festival windows', () => {
    expect(DEFAULT_HOLIDAY_CLOSURES.map(item => [item.id, item.startDate, item.endDate])).toEqual([
      ['builtin-2025-spring-festival', '2025-01-27', '2025-02-05'],
      ['builtin-2026-spring-festival', '2026-02-14', '2026-02-23'],
      ['builtin-2027-spring-festival', '2027-02-04', '2027-02-13'],
    ]);
    const cloned = cloneDefaultHolidayClosures();
    cloned[0].enabled = false;
    expect(DEFAULT_HOLIDAY_CLOSURES[0].enabled).toBe(true);
  });

  it('normalizes and sorts valid closure lists and marks builtin status from canonical IDs', () => {
    const validated = validateHolidayClosures([
      { id: 'custom-2028', label: '  2028年春节休市  ', startDate: '2028-01-25', endDate: '2028-02-03', enabled: true, builtin: true },
      { id: 'builtin-2026-spring-festival', label: '2026年春节休市', startDate: '2026-02-14', endDate: '2026-02-23', enabled: false },
    ]);
    expect(validated).toEqual([
      { id: 'builtin-2026-spring-festival', label: '2026年春节休市', startDate: '2026-02-14', endDate: '2026-02-23', enabled: false, builtin: true },
      { id: 'custom-2028', label: '2028年春节休市', startDate: '2028-01-25', endDate: '2028-02-03', enabled: true, builtin: false },
    ]);
  });

  it('rejects malformed dates, reversed ranges, spans over 60 days, duplicate ids, empty labels, and oversized lists', () => {
    expect(() => validateHolidayClosures('bad')).toThrow('休市日历格式无效');
    expect(() => validateHolidayClosures([{ id: 'bad id!', label: 'x', startDate: '2026-02-14', endDate: '2026-02-15', enabled: true }])).toThrow('休市 ID 无效');
    expect(() => validateHolidayClosures([{ id: 'a', label: '   ', startDate: '2026-02-14', endDate: '2026-02-15', enabled: true }])).toThrow('休市名称无效');
    expect(() => validateHolidayClosures([{ id: 'a', label: 'x', startDate: '2026-02-30', endDate: '2026-03-01', enabled: true }])).toThrow('休市日期无效');
    expect(() => validateHolidayClosures([{ id: 'a', label: 'x', startDate: '2026-02-20', endDate: '2026-02-14', enabled: true }])).toThrow('结束日期不能早于开始日期');
    expect(() => validateHolidayClosures([{ id: 'a', label: 'x', startDate: '2026-01-01', endDate: '2026-03-15', enabled: true }])).toThrow('单段休市跨度不能超过 60 天');
    expect(() => validateHolidayClosures([
      { id: 'dup', label: 'A', startDate: '2026-02-14', endDate: '2026-02-15', enabled: true },
      { id: 'dup', label: 'B', startDate: '2026-02-16', endDate: '2026-02-17', enabled: true },
    ])).toThrow('休市 ID 重复');
    const tooMany = Array.from({ length: 101 }, (_, i) => ({
      id: `item-${i}`, label: `H${i}`, startDate: '2026-01-01', endDate: '2026-01-01', enabled: true,
    }));
    expect(() => validateHolidayClosures(tooMany)).toThrow('最多配置 100 条休市记录');
  });

  it('sanitizes corrupted stored values back to defaults and matches only enabled inclusive dates', () => {
    expect(sanitizeHolidayClosures({ broken: true })).toEqual(cloneDefaultHolidayClosures());
    expect(findActiveHolidayClosure('2026-02-14', DEFAULT_HOLIDAY_CLOSURES)?.id).toBe('builtin-2026-spring-festival');
    expect(findActiveHolidayClosure('2026-02-23', DEFAULT_HOLIDAY_CLOSURES)?.id).toBe('builtin-2026-spring-festival');
    expect(findActiveHolidayClosure('2026-02-24', DEFAULT_HOLIDAY_CLOSURES)).toBeNull();
    const disabled = DEFAULT_HOLIDAY_CLOSURES.map(item => ({ ...item, enabled: false }));
    expect(findActiveHolidayClosure('2026-02-14', disabled)).toBeNull();
  });
});
