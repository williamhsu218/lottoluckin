export type CalendarDay = {
  value: string;
  day: number;
  inCurrentMonth: boolean;
};

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseCalendarDate(value: string) {
  const match = String(value || '').match(CALENDAR_DATE);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (formatCalendarDate(date) !== value) return null;
  return date;
}

export function formatCalendarDate(date: Date) {
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

export function startOfCalendarMonth(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

export function shiftCalendarMonth(date: Date, offset: number) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
}

export function shiftCalendarYear(date: Date, offset: number) {
  return shiftCalendarMonth(date, offset * 12);
}

export function getCalendarMonthDays(month: Date): CalendarDay[] {
  const firstDay = startOfCalendarMonth(month);
  const mondayOffset = (firstDay.getUTCDay() + 6) % 7;
  const gridStart = new Date(firstDay);
  gridStart.setUTCDate(firstDay.getUTCDate() - mondayOffset);

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart);
    date.setUTCDate(gridStart.getUTCDate() + index);
    return {
      value: formatCalendarDate(date),
      day: date.getUTCDate(),
      inCurrentMonth: date.getUTCMonth() === firstDay.getUTCMonth(),
    };
  });
}

export function isCalendarDateInRange(value: string, minimum?: string, maximum?: string) {
  return Boolean(
    parseCalendarDate(value)
    && (!minimum || value >= minimum)
    && (!maximum || value <= maximum),
  );
}
