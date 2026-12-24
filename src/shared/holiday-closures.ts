import { formatCalendarDate, parseCalendarDate } from './calendar';

export type HolidayClosureRange = {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
  enabled: boolean;
  builtin?: boolean;
};

export const MAX_HOLIDAY_CLOSURE_COUNT = 100;
export const MAX_HOLIDAY_CLOSURE_SPAN_DAYS = 60;
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const DAY_MS = 86_400_000;

// Official China Sports Lottery statutory Spring Festival market closures
// published by the Ministry of Finance of the People's Republic of China.
export const DEFAULT_HOLIDAY_CLOSURES: readonly HolidayClosureRange[] = Object.freeze([
  Object.freeze({
    id: 'builtin-2025-spring-festival',
    label: '2025年春节休市',
    startDate: '2025-01-27',
    endDate: '2025-02-05',
    enabled: true,
    builtin: true,
  }),
  Object.freeze({
    id: 'builtin-2026-spring-festival',
    label: '2026年春节休市',
    startDate: '2026-02-14',
    endDate: '2026-02-23',
    enabled: true,
    builtin: true,
  }),
  Object.freeze({
    id: 'builtin-2027-spring-festival',
    label: '2027年春节休市',
    startDate: '2027-02-04',
    endDate: '2027-02-13',
    enabled: true,
    builtin: true,
  }),
]);

const BUILTIN_IDS = new Set(DEFAULT_HOLIDAY_CLOSURES.map(item => item.id));

export function cloneDefaultHolidayClosures(): HolidayClosureRange[] {
  return DEFAULT_HOLIDAY_CLOSURES.map(item => ({ ...item }));
}

function normalizeDateString(value: unknown): { normalized: string; timeMs: number } {
  if (typeof value !== 'string') throw new Error('休市日期无效');
  const trimmed = value.trim();
  const parsed = parseCalendarDate(trimmed);
  if (!parsed || formatCalendarDate(parsed) !== trimmed) {
    throw new Error('休市日期无效');
  }
  return { normalized: trimmed, timeMs: parsed.getTime() };
}

export function validateHolidayClosures(input: unknown): HolidayClosureRange[] {
  if (!Array.isArray(input)) throw new Error('休市日历格式无效');
  if (input.length > MAX_HOLIDAY_CLOSURE_COUNT) {
    throw new Error(`最多配置 ${MAX_HOLIDAY_CLOSURE_COUNT} 条休市记录`);
  }

  const seenIds = new Set<string>();
  const validated = input.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('休市日历格式无效');
    }
    const candidate = raw as Record<string, unknown>;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    if (!ID_PATTERN.test(id)) throw new Error('休市 ID 无效');
    if (seenIds.has(id)) throw new Error('休市 ID 重复');
    seenIds.add(id);

    const label = typeof candidate.label === 'string' ? candidate.label.trim() : '';
    if (!label || label.length > 60) throw new Error('休市名称无效');

    const start = normalizeDateString(candidate.startDate);
    const end = normalizeDateString(candidate.endDate);
    if (end.timeMs < start.timeMs) throw new Error('结束日期不能早于开始日期');
    const spanDays = Math.round((end.timeMs - start.timeMs) / DAY_MS) + 1;
    if (spanDays > MAX_HOLIDAY_CLOSURE_SPAN_DAYS) {
      throw new Error(`单段休市跨度不能超过 ${MAX_HOLIDAY_CLOSURE_SPAN_DAYS} 天`);
    }
    if (typeof candidate.enabled !== 'boolean') throw new Error('休市启用状态无效');

    return {
      id,
      label,
      startDate: start.normalized,
      endDate: end.normalized,
      enabled: candidate.enabled,
      builtin: BUILTIN_IDS.has(id),
    } satisfies HolidayClosureRange;
  });

  return validated.sort((a, b) =>
    a.startDate.localeCompare(b.startDate)
    || a.endDate.localeCompare(b.endDate)
    || a.id.localeCompare(b.id),
  );
}

export function sanitizeHolidayClosures(stored: unknown): HolidayClosureRange[] {
  try {
    return validateHolidayClosures(stored);
  } catch {
    return cloneDefaultHolidayClosures();
  }
}

export function findActiveHolidayClosure(
  dateStr: string,
  closures: readonly HolidayClosureRange[] = DEFAULT_HOLIDAY_CLOSURES,
): HolidayClosureRange | null {
  for (const range of closures) {
    if (!range.enabled) continue;
    if (dateStr >= range.startDate && dateStr <= range.endDate) {
      return range;
    }
  }
  return null;
}
