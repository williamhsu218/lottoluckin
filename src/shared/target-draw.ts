import { formatCalendarDate, parseCalendarDate } from './calendar';
import {
  DEFAULT_HOLIDAY_CLOSURES,
  findActiveHolidayClosure,
  type HolidayClosureRange,
} from './holiday-closures';

export type TargetDrawContext = {
  latestDrawNum: string;
  latestDrawDate: string;
  targetDrawNum: string;
  targetDrawDate: string;
  skippedHolidayLabel?: string;
};

const DRAW_WEEKDAYS = new Set([1, 3, 6]); // Monday, Wednesday, Saturday in China time.
const MAX_LOOKAHEAD_DAYS = 120;

function findNextDrawSchedule(
  latestDrawDate: string,
  closures: readonly HolidayClosureRange[] = DEFAULT_HOLIDAY_CLOSURES,
): { targetDrawDate: string; skippedHolidayLabel?: string } | null {
  const parsed = parseCalendarDate(String(latestDrawDate || '').slice(0, 10));
  if (!parsed) return null;
  let skippedHolidayLabel: string | undefined;
  for (let offset = 1; offset <= MAX_LOOKAHEAD_DAYS; offset += 1) {
    const next = new Date(parsed.getTime() + offset * 86_400_000);
    if (!DRAW_WEEKDAYS.has(next.getUTCDay())) continue;
    const candidate = formatCalendarDate(next);
    const activeClosure = findActiveHolidayClosure(candidate, closures);
    if (activeClosure) {
      if (!skippedHolidayLabel) skippedHolidayLabel = activeClosure.label;
      continue;
    }
    return skippedHolidayLabel
      ? { targetDrawDate: candidate, skippedHolidayLabel }
      : { targetDrawDate: candidate };
  }
  return null;
}

export function nextScheduledDrawDate(
  latestDrawDate: string,
  closures: readonly HolidayClosureRange[] = DEFAULT_HOLIDAY_CLOSURES,
): string | null {
  return findNextDrawSchedule(latestDrawDate, closures)?.targetDrawDate ?? null;
}

export function resolveTargetDrawContext(
  latestDrawNum: string,
  latestDrawDate: string,
  closures: readonly HolidayClosureRange[] = DEFAULT_HOLIDAY_CLOSURES,
): TargetDrawContext | null {
  const issue = String(latestDrawNum || '').match(/^(\d{2})(\d{3})$/);
  const normalizedLatestDate = String(latestDrawDate || '').slice(0, 10);
  const schedule = findNextDrawSchedule(normalizedLatestDate, closures);
  if (!issue || !schedule) return null;
  const targetYear = schedule.targetDrawDate.slice(2, 4);
  const sequence = Number(issue[2]);
  if (!Number.isInteger(sequence) || sequence < 1 || sequence >= 999) return null;
  const targetDrawNum = targetYear === issue[1]
    ? `${issue[1]}${String(sequence + 1).padStart(3, '0')}`
    : `${targetYear}001`;
  return {
    latestDrawNum: issue[0],
    latestDrawDate: normalizedLatestDate,
    targetDrawNum,
    targetDrawDate: schedule.targetDrawDate,
    ...(schedule.skippedHolidayLabel ? { skippedHolidayLabel: schedule.skippedHolidayLabel } : {}),
  };
}
