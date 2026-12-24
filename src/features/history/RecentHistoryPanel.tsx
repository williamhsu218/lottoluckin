import ArchivedReceipt from './ArchivedReceipt';
import { useId, type MouseEvent } from 'react';
import { format } from 'date-fns';
import { CheckCircle2, ChevronDown, Database, FlaskConical, Trash2 } from 'lucide-react';
import {
  findPackageByStoredValue,
  formatNumber,
  getHistoryPreviewDraws,
  getPackagePurchaseOptions,
  parseHistoryRecord,
  type PurchaseOption,
} from '../../shared/lottery';
import type { GeneratedBacktestAvailability } from '../../shared/custom-backtest';
import type { HistoryRecord } from './hooks/useDrawHistory';

export interface RecentHistoryPanelProps {
  history: HistoryRecord[];
  dataError: string | null;
  expandedHistoryIds: Set<string>;
  onOpenHistory: () => void;
  onToggleExpand: (id: string, event: MouseEvent) => void;
  onDeleteRecord: (id: string) => void;
  onTogglePurchased: (id: string, purchased: boolean, purchaseOption?: PurchaseOption) => void;
  onBacktestGenerated: (record: HistoryRecord) => void;
  getBacktestAvailability: (record: HistoryRecord) => GeneratedBacktestAvailability;
}

const methodLabels: Record<string, string> = {
  random: '随机漫步',
  iching: '易经理数',
  stats: '联合覆盖',
  manual: '自选录入',
};

const sourceLabels: Record<string, string> = {
  random_local: '本地随机',
  weighted_local: '本地走势',
  iching_local: '本地易经',
  local_fallback: '本地回退',
  custom_llm: '旧版 AI 推演',
  gemini: '旧版 Gemini 推演',
  coverage_engine: '联合覆盖',
  manual_entry: '自选录入',
};

const getMetadata = (rec: HistoryRecord) => {
  try {
    const m = JSON.parse(rec.excluded || '{}');
    return m as {
      mode?: string;
      package_id?: string;
      pkg?: string;
      price?: number;
      additional?: boolean;
      source?: string;
      source_detail?: string;
      purchased_at?: string;
      ticket_revision?: number;
      parent_record_id?: string;
    };
  } catch {
    return null;
  }
};

export function RecentHistoryPanel({
  history,
  dataError,
  expandedHistoryIds,
  onOpenHistory,
  onToggleExpand,
  onDeleteRecord,
  onTogglePurchased,
  onBacktestGenerated,
  getBacktestAvailability,
}: RecentHistoryPanelProps) {
  return (
    <aside className="recent-history-panel glass-panel p-4">
      <div className="mb-4 flex items-start justify-between gap-3 border-b border-[var(--border-card)] pb-4">
        <div>
          <h2 className="text-lg font-black tracking-tight text-[var(--text-main)]">最近记录</h2>
          <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">最近三张已保存票面 · 完整记录见账本</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            onClick={onOpenHistory}
            className="inline-flex h-7 items-center rounded-lg border border-[var(--border-card)] bg-[var(--surface-raised)] px-2.5 text-xs font-medium text-[var(--text-main)] transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
          >
            全部记录
          </button>
        </div>
      </div>

      {dataError ? (
        <div className="mb-4 flex flex-col gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-4 text-left">
          <p className="mb-1 flex items-center gap-1 text-xs font-bold text-red-700">
            <Database className="h-3 w-3" /> 本地数据库异常
          </p>
          <pre className="whitespace-pre-wrap break-words rounded bg-red-500/5 p-2 text-xs text-red-700">{dataError}</pre>
        </div>
      ) : null}

      <div className="recent-history-grid">
        {history.slice(0, 3).map(item => (
          <div key={item.id}>
            <RecentHistoryItem
              item={item}
              expanded={expandedHistoryIds.has(item.id)}
              onToggleExpand={onToggleExpand}
              onDeleteRecord={onDeleteRecord}
              onTogglePurchased={onTogglePurchased}
              onBacktestGenerated={onBacktestGenerated}
              getBacktestAvailability={getBacktestAvailability}
            />
          </div>
        ))}
        {history.length === 0 && (
          <div className="mt-8 rounded-lg border border-dashed border-[var(--border-card)] bg-[var(--surface-soft)] px-5 py-8 text-center text-sm leading-6 text-[var(--text-muted)]">
            暂无记录。可以生成号码，或直接录入自己的票面并存为已购。
          </div>
        )}
      </div>
    </aside>
  );
}

interface RecentHistoryItemProps {
  item: HistoryRecord;
  expanded: boolean;
  onToggleExpand: (id: string, event: MouseEvent) => void;
  onDeleteRecord: (id: string) => void;
  onTogglePurchased: (id: string, purchased: boolean, purchaseOption?: PurchaseOption) => void;
  onBacktestGenerated: (record: HistoryRecord) => void;
  getBacktestAvailability: (record: HistoryRecord) => GeneratedBacktestAvailability;
}

function RecentHistoryItem({
  item,
  expanded,
  onToggleExpand,
  onDeleteRecord,
  onTogglePurchased,
  onBacktestGenerated,
  getBacktestAvailability,
}: RecentHistoryItemProps) {
  const drawDetailsId = useId();
  const draws = parseHistoryRecord(item);
  if (draws.length === 0) return null;

  const meta = getMetadata(item);
  const genMethod = meta?.mode || '未知';
  const methodLabel = methodLabels[genMethod] || genMethod;
  const sourceLabel = meta?.source ? sourceLabels[meta.source] || meta.source : null;
  const isAiSource = meta?.source === 'custom_llm' || meta?.source === 'gemini';
  const visibleDraws = getHistoryPreviewDraws(draws, expanded);
  const hiddenDrawCount = draws.length - visibleDraws.length;
  const packageDef = findPackageByStoredValue(meta?.package_id, meta?.pkg);
  const purchaseOptions = packageDef ? getPackagePurchaseOptions(packageDef) : [];
  const hasAdditionalChoice = !item.purchased && purchaseOptions.length > 1;
  const backtestAvailability = getBacktestAvailability(item);
  const canBacktest = backtestAvailability.status === 'ready';
  const backtestLabel = backtestAvailability.status === 'pending'
    ? '待开奖'
    : backtestAvailability.status === 'unavailable'
      ? '暂不可用'
      : '从记录日期回放';

  return (
    <div className="group relative flex flex-col rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-3 transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]">
      <div className="mb-3 flex items-start justify-between gap-3 pr-24">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-[var(--border-card)] bg-[var(--surface-raised)] px-2.5 py-1 text-xs font-bold text-[var(--text-muted)]">
              {methodLabel}
            </span>
            {sourceLabel && (
              <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${
                isAiSource
                  ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}>
                {sourceLabel}
              </span>
            )}
            {item.purchased && (
              <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                已实购
              </span>
            )}
          </div>
          <div className="mt-2 text-xs text-[var(--text-subtle)]">{format(new Date(item.created_at), 'MM-dd HH:mm')} · 版本 {meta?.ticket_revision || 1} · {item.id.slice(0, 8)}</div>
        </div>

        <div className="absolute right-3 top-3 z-10 flex items-center justify-center gap-1 transition-all">
          <button
            aria-label={`删除 ${format(new Date(item.created_at), 'MM-dd HH:mm')} 的号码记录`}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-muted)] opacity-100 transition-all hover:bg-red-500/10 hover:text-red-500 lg:opacity-0 lg:group-hover:opacity-100"
            onClick={e => {
              e.stopPropagation();
              onDeleteRecord(item.id);
            }}
          >
            <Trash2 className="h-4 w-4" />
          </button>
          {!hasAdditionalChoice && (
            <button
              aria-label={item.purchased ? `取消标记 ${format(new Date(item.created_at), 'MM-dd HH:mm')} 的实购记录` : `标记 ${format(new Date(item.created_at), 'MM-dd HH:mm')} 为已购`}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-all ${
                item.purchased ? 'bg-emerald-500/10 text-emerald-700 opacity-100' : 'text-[var(--text-muted)] opacity-100 hover:bg-emerald-500/10 hover:text-emerald-600 lg:opacity-0 lg:group-hover:opacity-100'
              }`}
              onClick={e => {
                e.stopPropagation();
                onTogglePurchased(item.id, item.purchased, purchaseOptions[0]);
              }}
            >
              <CheckCircle2 className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      <div id={drawDetailsId} className="space-y-1.5">
        {visibleDraws.map((draw, drawIndex) => (
          <div key={drawIndex} className="custom-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 font-mono">
            <span className="w-5 shrink-0 text-xs font-bold text-[var(--text-subtle)]">#{formatNumber(drawIndex + 1)}</span>
            <div className="flex items-center gap-1">
              {draw.front.map((n, i) => (
                <span key={`fh-${drawIndex}-${i}`} className="inline-flex h-[21px] w-[21px] items-center justify-center rounded-full bg-red-500/12 text-xs font-bold text-red-700 dark:text-red-400">
                  {formatNumber(n)}
                </span>
              ))}
              <span className="px-0.5 text-xs font-bold text-[var(--text-subtle)]">+</span>
              {draw.back.map((n, i) => (
                <span key={`bh-${drawIndex}-${i}`} className="inline-flex h-[21px] w-[21px] items-center justify-center rounded-full bg-blue-500/12 text-xs font-bold text-blue-700 dark:text-blue-400">
                  {formatNumber(n)}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-card)] pt-3 text-xs text-[var(--text-subtle)]">
        <div className="min-w-0 truncate">
          {meta?.pkg ? meta.pkg : '未记录套票'}
          {meta?.source === 'local_fallback' && meta.source_detail && (
            <span className="ml-2 text-amber-700 dark:text-amber-300" title={meta.source_detail}>
              回退详情
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {draws.length > 1 && (
            <button
              type="button"
              className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-[var(--surface-raised)] px-2.5 text-xs font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]"
              onClick={event => onToggleExpand(item.id, event)}
              aria-expanded={expanded}
              aria-controls={drawDetailsId}
              aria-label={expanded ? `收起 ${draws.length} 组号码` : `展开其余 ${hiddenDrawCount} 组号码`}
            >
              {expanded ? `收起 ${draws.length} 组` : hiddenDrawCount > 0 ? `还有 ${hiddenDrawCount} 组` : `${draws.length} 组`}
              <ChevronDown className={`h-3 w-3 transition-transform ${expanded ? 'rotate-180' : ''}`} />
            </button>
          )}
          <button
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-all ${
              canBacktest
                ? 'border-[var(--border-card)] bg-[var(--surface-raised)] text-[var(--text-main)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                : backtestAvailability.status === 'pending'
                  ? 'cursor-not-allowed border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'cursor-not-allowed border-[var(--border-card)] bg-[var(--surface-raised)] text-[var(--text-muted)] opacity-70'
            }`}
            onClick={event => {
              event.stopPropagation();
              onBacktestGenerated(item);
            }}
            disabled={!canBacktest}
            title={backtestAvailability.status === 'pending' ? `开奖数据更新至 ${backtestAvailability.dataEndDate}，同步下一期开奖后可回测` : undefined}
            aria-label={`${backtestLabel}：${format(new Date(item.created_at), 'MM-dd HH:mm')} 的号码`}
          >
            <FlaskConical className="h-3 w-3" />{backtestLabel}
          </button>
        </div>
      </div>

      {backtestAvailability.status === 'pending' && (
        <p className="mt-2 text-right text-xs leading-4 text-amber-700 dark:text-amber-300">
          开奖更新至 {backtestAvailability.dataEndDate}；同步下一期开奖后可回测
        </p>
      )}

      {expanded && <ArchivedReceipt recordId={item.id} />}

      {hasAdditionalChoice && (
        <div className="mt-2 grid grid-cols-2 gap-2" aria-label={`${packageDef?.name}实购方式`}>
          {purchaseOptions.map(option => (
            <button
              key={option.id}
              className={`min-h-10 rounded-lg border px-2 py-1.5 text-xs font-medium transition-all ${
                option.additional
                  ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 hover:bg-amber-500/16 dark:text-amber-300'
                  : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/16 dark:text-emerald-300'
              }`}
              onClick={event => {
                event.stopPropagation();
                onTogglePurchased(item.id, false, option);
              }}
            >
              {option.label} ¥{option.price}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default RecentHistoryPanel;
