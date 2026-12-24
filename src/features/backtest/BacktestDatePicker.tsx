import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Info, X } from 'lucide-react';
import {
  formatCalendarDate,
  getCalendarMonthDays,
  isCalendarDateInRange,
  parseCalendarDate,
  shiftCalendarMonth,
  shiftCalendarYear,
  startOfCalendarMonth,
} from '../../shared/calendar';

type BacktestDatePickerProps = {
  value: string;
  minimum?: string;
  maximum?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

const weekdayLabels = ['一', '二', '三', '四', '五', '六', '日'];

function getLocalToday() {
  const date = new Date();
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function initialMonth(value: string, minimum?: string, maximum?: string) {
  return startOfCalendarMonth(
    parseCalendarDate(value)
    || parseCalendarDate(maximum || '')
    || parseCalendarDate(minimum || '')
    || new Date(),
  );
}

export default function BacktestDatePicker({
  value,
  minimum,
  maximum,
  disabled,
  onChange,
}: BacktestDatePickerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draftValue, setDraftValue] = useState(value);
  const [viewMonth, setViewMonth] = useState(() => initialMonth(value, minimum, maximum));
  const monthDays = useMemo(() => getCalendarMonthDays(viewMonth), [viewMonth]);
  const today = getLocalToday();
  const todayAvailable = isCalendarDateInRange(today, minimum, maximum);

  const minimumMonth = parseCalendarDate(minimum || '');
  const maximumMonth = parseCalendarDate(maximum || '');
  const previousMonth = shiftCalendarMonth(viewMonth, -1);
  const nextMonth = shiftCalendarMonth(viewMonth, 1);
  const previousYear = shiftCalendarYear(viewMonth, -1);
  const nextYear = shiftCalendarYear(viewMonth, 1);
  const canMovePrevious = !minimumMonth || formatCalendarDate(previousMonth).slice(0, 7) >= minimum!.slice(0, 7);
  const canMoveNext = !maximumMonth || formatCalendarDate(nextMonth).slice(0, 7) <= maximum!.slice(0, 7);
  const canMovePreviousYear = !minimumMonth || formatCalendarDate(previousYear).slice(0, 7) >= minimum!.slice(0, 7);
  const canMoveNextYear = !maximumMonth || formatCalendarDate(nextYear).slice(0, 7) <= maximum!.slice(0, 7);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    document.body.classList.add('backtest-calendar-is-open');
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.body.classList.remove('backtest-calendar-is-open');
    };
  }, [open]);

  const openPicker = () => {
    if (disabled) return;
    setDraftValue(value);
    setViewMonth(initialMonth(value, minimum, maximum));
    setOpen(true);
  };

  const closePicker = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) window.setTimeout(() => triggerRef.current?.focus(), 0);
  };

  const chooseDate = (nextValue: string) => {
    if (!isCalendarDateInRange(nextValue, minimum, maximum)) return;
    setDraftValue(nextValue);
    const date = parseCalendarDate(nextValue);
    if (date) setViewMonth(startOfCalendarMonth(date));
  };

  const confirm = () => {
    if (!isCalendarDateInRange(draftValue, minimum, maximum)) return;
    onChange(draftValue);
    closePicker();
  };

  return (
    <div className="backtest-date-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="backtest-date-trigger"
        onClick={openPicker}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span className={value ? 'is-selected' : ''}>{value ? value.replaceAll('-', '/') : '选择购买日期'}</span>
        <CalendarDays aria-hidden="true" />
      </button>

      {open && (
        <>
          <button className="backtest-calendar-overlay" type="button" onClick={() => closePicker()} aria-label="关闭日期选择器" />
          <div className="backtest-calendar-popover" role="dialog" aria-modal="true" aria-label="选择首次购买日期">
            <div className="backtest-calendar-mobile-handle" aria-hidden="true" />
            <div className="backtest-calendar-header">
              <div className="backtest-calendar-nav-group" aria-label="向前调整日期">
                <button
                  className="backtest-calendar-year-button"
                  type="button"
                  onClick={() => setViewMonth(previousYear)}
                  disabled={!canMovePreviousYear}
                  aria-label="上一年"
                  title="上一年"
                ><ChevronsLeft /></button>
                <button
                  type="button"
                  onClick={() => setViewMonth(previousMonth)}
                  disabled={!canMovePrevious}
                  aria-label="上一个月"
                  title="上一个月"
                ><ChevronLeft /></button>
              </div>
              <strong>{viewMonth.getUTCFullYear()}年{String(viewMonth.getUTCMonth() + 1).padStart(2, '0')}月</strong>
              <div className="backtest-calendar-nav-group" aria-label="向后调整日期">
                <button
                  type="button"
                  onClick={() => setViewMonth(nextMonth)}
                  disabled={!canMoveNext}
                  aria-label="下一个月"
                  title="下一个月"
                ><ChevronRight /></button>
                <button
                  className="backtest-calendar-year-button"
                  type="button"
                  onClick={() => setViewMonth(nextYear)}
                  disabled={!canMoveNextYear}
                  aria-label="下一年"
                  title="下一年"
                ><ChevronsRight /></button>
              </div>
              <button className="backtest-calendar-close" type="button" onClick={() => closePicker()} aria-label="关闭日期选择器"><X /></button>
            </div>

            <div className="backtest-calendar-weekdays" aria-hidden="true">
              {weekdayLabels.map(label => <span key={label}>{label}</span>)}
            </div>
            <div className="backtest-calendar-grid" role="grid" aria-label={`${viewMonth.getUTCFullYear()}年${viewMonth.getUTCMonth() + 1}月`}>
              {monthDays.map(day => {
                const available = isCalendarDateInRange(day.value, minimum, maximum);
                const selected = day.value === draftValue;
                return (
                  <button
                    key={day.value}
                    type="button"
                    className={`${day.inCurrentMonth ? '' : 'is-adjacent'} ${selected ? 'is-selected' : ''} ${day.value === today ? 'is-today' : ''}`}
                    onClick={() => chooseDate(day.value)}
                    disabled={!available}
                    role="gridcell"
                    aria-selected={selected}
                    aria-label={day.value}
                  >{day.day}</button>
                );
              })}
            </div>

            <div className="backtest-calendar-hint">
              <Info aria-hidden="true" />
              <span>选择非开奖日时，将从下一期开奖开始回测。</span>
            </div>
            <div className="backtest-calendar-actions">
              <button type="button" className="backtest-calendar-today" onClick={() => chooseDate(today)} disabled={!todayAvailable}>今天</button>
              <span />
              <button type="button" className="backtest-calendar-cancel" onClick={() => closePicker()}>取消</button>
              <button type="button" className="backtest-calendar-confirm" onClick={confirm} disabled={!draftValue}>确定</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
