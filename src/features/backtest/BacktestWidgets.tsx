import type { TicketCheck } from 'lucide-react';
import { formatNumber } from '../../shared/lottery';
export function PrizeBalls({ values, tone, highlighted = [] }: { values: number[]; tone: 'front' | 'back'; highlighted?: number[] }) {
  const highlightedSet = new Set(highlighted);
  const hasHighlights = highlighted.length > 0;
  return (
    <div className="flex items-center gap-1 shrink-0">
      {values.map(number => {
        const isHit = highlightedSet.has(number);
        const isMiss = hasHighlights && !isHit;
        return (
          <span
            key={`${tone}-${number}`}
            className={`${tone === 'front' ? 'ball-front' : 'ball-back'} ${isHit ? 'is-hit' : isMiss ? 'is-miss' : ''} flex h-7 w-7 sm:h-7.5 sm:w-7.5 items-center justify-center rounded-full border text-xs font-bold shrink-0`}
          >
            {formatNumber(number)}
          </span>
        );
      })}
    </div>
  );
}

export function CompactDrawNumbers({
  front,
  back,
  highlightedFront = [],
  highlightedBack = [],
}: {
  front: number[];
  back: number[];
  highlightedFront?: number[];
  highlightedBack?: number[];
}) {
  const highlightedFrontSet = new Set(highlightedFront);
  const highlightedBackSet = new Set(highlightedBack);
  const hasHighlights = highlightedFront.length > 0 || highlightedBack.length > 0;

  return (
    <span
      className="flex min-w-0 items-center gap-1.5 overflow-x-auto custom-scrollbar py-0.5"
      aria-label={`票面号码 前区 ${front.map(formatNumber).join('、')}，后区 ${back.map(formatNumber).join('、')}`}
      title={`票面号码：前区 ${front.map(formatNumber).join(' ')} + 后区 ${back.map(formatNumber).join(' ')}`}
    >
      <span className="flex items-center gap-1 shrink-0">
        {front.map(number => {
          const isHit = highlightedFrontSet.has(number);
          const isMiss = hasHighlights && !isHit;
          return (
            <span
              key={`draw-front-${number}`}
              className={`ball-front ${isHit ? 'is-hit' : isMiss ? 'is-miss' : ''} flex h-6 w-6 items-center justify-center rounded-full border text-xs font-bold shrink-0`}
            >
              {formatNumber(number)}
            </span>
          );
        })}
      </span>
      <span className="px-0.5 text-xs font-bold text-[var(--text-disabled)] shrink-0">+</span>
      <span className="flex items-center gap-1 shrink-0">
        {back.map(number => {
          const isHit = highlightedBackSet.has(number);
          const isMiss = hasHighlights && !isHit;
          return (
            <span
              key={`draw-back-${number}`}
              className={`ball-back ${isHit ? 'is-hit' : isMiss ? 'is-miss' : ''} flex h-6 w-6 items-center justify-center rounded-full border text-xs font-bold shrink-0`}
            >
              {formatNumber(number)}
            </span>
          );
        })}
      </span>
    </span>
  );
}

export function SummaryCard({
  icon: Icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: typeof TicketCheck;
  label: string;
  value: string;
  detail: string;
  tone: 'red' | 'blue' | 'green' | 'amber';
}) {
  const tones = {
    red: 'bg-red-500/10 text-red-700',
    blue: 'bg-blue-500/10 text-blue-700',
    green: 'bg-emerald-500/10 text-emerald-700',
    amber: 'bg-amber-500/10 text-amber-700',
  };
  return (
    <div className="flex min-h-[116px] items-center gap-4 border-b border-[var(--border-card)] p-4 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] ${tones[tone]}`}>
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0">
        <small className="block text-xs font-bold text-[var(--text-muted)]">{label}</small>
        <strong className="mt-1 block truncate text-xl font-bold tabular-nums text-[var(--text-main)]" title={value}>{value}</strong>
        <small className="mt-1 block text-xs leading-4 text-[var(--text-subtle)]">{detail}</small>
      </span>
    </div>
  );
}

