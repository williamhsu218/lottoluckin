import { formatCalendarDate, parseCalendarDate } from './calendar';

export type TargetDrawContext = {
  latestDrawNum: string;
  latestDrawDate: string;
  targetDrawNum: string;
  targetDrawDate: string;
};

const DRAW_WEEKDAYS = new Set([1, 3, 6]); // Monday, Wednesday, Saturday in China time.

export function nextScheduledDrawDate(latestDrawDate: string): string | null {
  const parsed = parseCalendarDate(String(latestDrawDate || '').slice(0, 10));
  if (!parsed) return null;
  for (let offset = 1; offset <= 7; offset += 1) {
    const next = new Date(parsed.getTime() + offset * 86_400_000);
    if (DRAW_WEEKDAYS.has(next.getUTCDay())) return formatCalendarDate(next);
  }
  return null;
}

export function resolveTargetDrawContext(
  latestDrawNum: string,
  latestDrawDate: string,
): TargetDrawContext | null {
  const issue = String(latestDrawNum || '').match(/^(\d{2})(\d{3})$/);
  const normalizedLatestDate = String(latestDrawDate || '').slice(0, 10);
  const targetDrawDate = nextScheduledDrawDate(normalizedLatestDate);
  if (!issue || !targetDrawDate) return null;
  const targetYear = targetDrawDate.slice(2, 4);
  const sequence = Number(issue[2]);
  if (!Number.isInteger(sequence) || sequence < 1 || sequence >= 999) return null;
  const targetDrawNum = targetYear === issue[1]
    ? `${issue[1]}${String(sequence + 1).padStart(3, '0')}`
    : `${targetYear}001`;
  return {
    latestDrawNum: issue[0],
    latestDrawDate: normalizedLatestDate,
    targetDrawNum,
    targetDrawDate,
  };
}
