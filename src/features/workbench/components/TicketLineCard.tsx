import { memo } from 'react';
import { Lock, RotateCw, Unlock } from 'lucide-react';
import { formatNumber, type DrawSet } from '../../../shared/lottery';
export function getLineMetrics(draw: DrawSet) {
  const sum = [...draw.front, ...draw.back].reduce((a, b) => a + b, 0);
  const odd = draw.front.filter(n => n % 2 !== 0).length;
  return { sum, oddEven: `${odd}:${draw.front.length - odd}` };
}
export const TicketLineCard = memo(function TicketLineCard({ index, draw, isLocked, showMetrics, disabled, onToggleLock, onReroll }: {
  index: number; draw: DrawSet; isLocked: boolean; showMetrics: boolean; disabled?: boolean;
  onToggleLock: (i: number) => void; onReroll: (i: number) => void;
}) {
  const metrics = getLineMetrics(draw);
  return <div className={`ticket-line${isLocked ? ' is-locked' : ''}`}>
    <div className="ticket-numbers"><span className="ticket-index">{formatNumber(index + 1)}</span>
      <span className="ticket-number-group" aria-label={`前区 ${draw.front.map(formatNumber).join(' ')}`}>{draw.front.map(n => <span className="ball-front ticket-ball" key={n}>{formatNumber(n)}</span>)}</span>
      <span aria-hidden="true">+</span>
      <span className="ticket-number-group" aria-label={`后区 ${draw.back.map(formatNumber).join(' ')}`}>{draw.back.map(n => <span className="ball-back ticket-ball" key={n}>{formatNumber(n)}</span>)}</span>
    </div>
    <div className="ticket-line-actions">
      {showMetrics && <small>和值 {metrics.sum} · 奇偶 {metrics.oddEven}</small>}
      <button aria-label={`${isLocked ? '解锁' : '锁定'}第 ${index + 1} 组`} aria-pressed={isLocked} disabled={disabled} onClick={() => onToggleLock(index)}>{isLocked ? <Lock /> : <Unlock />}{isLocked ? '已锁' : '锁定'}</button>
      <button aria-label={`换注第 ${index + 1} 组`} disabled={disabled || isLocked} onClick={() => onReroll(index)}><RotateCw />换注</button>
    </div>
  </div>;
});
