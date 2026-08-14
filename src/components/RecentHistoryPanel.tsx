import type { MouseEvent } from 'react';
import { format } from 'date-fns';
import { CheckCircle2, ChevronDown, Database, Trash2 } from 'lucide-react';
import {
  findPackageByStoredValue,
  formatNumber,
  getHistoryPreviewDraws,
  getPackagePurchaseOptions,
  parseHistoryRecord,
  type PurchaseOption,
} from '../shared/lottery';

interface HistoryRecord {
  id: string;
  front: string;
  back: string;
  excluded: string;
  purchased: boolean;
  created_at: string;
}

interface RecentHistoryPanelProps {
  history: HistoryRecord[];
  dataError: string | null;
  expandedHistoryIds: Set<string>;
  onOpenHistory: () => void;
  onToggleExpand: (id: string, event: MouseEvent) => void;
  onDeleteRecord: (id: string) => void;
  onTogglePurchased: (id: string, purchased: boolean, purchaseOption?: PurchaseOption) => void;
}

const methodLabels: Record<string, string> = {
  random: '随机漫步',
  iching: '易经理数',
  stats: '走势分析',
};

const sourceLabels: Record<string, string> = {
  random_local: '本地随机',
  weighted_local: '本地走势',
  iching_local: '本地易经',
  local_fallback: '本地回退',
  custom_llm: 'AI 推演',
  gemini: 'Gemini 推演',
  coverage_engine: '联合覆盖',
};

const getMetadata = (rec: HistoryRecord) => {
  try {
    const m = JSON.parse(rec.excluded || '{}');
    return m as { mode?: string; package_id?: string; pkg?: string; price?: number; additional?: boolean; source?: string; source_detail?: string; purchased_at?: string };
  } catch (e) {}
  return null;
};

export default function RecentHistoryPanel({
  history,
  dataError,
  expandedHistoryIds,
  onOpenHistory,
  onToggleExpand,
  onDeleteRecord,
  onTogglePurchased,
}: RecentHistoryPanelProps) {
  return (
    <aside className="glass-panel flex min-h-[560px] flex-col overflow-hidden rounded-[28px] p-4 transition-colors duration-300 xl:sticky xl:top-6 xl:max-h-[calc(100dvh-3rem)]">
      <div className="mb-4 flex items-start justify-between gap-3 border-b border-[var(--border-card)] pb-4">
        <div>
          <h2 className="text-lg font-black tracking-tight text-[var(--text-main)]">最近记录</h2>
          <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">默认展示多组预览，减少重复感误判。</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button onClick={onOpenHistory} className="rounded-full border border-sky-500/20 bg-sky-500/10 px-3 py-1.5 text-xs font-bold text-sky-700 transition-colors hover:bg-sky-500/16 dark:text-sky-300">
            全部
          </button>
        </div>
      </div>

      {dataError ? (
        <div className="mb-4 flex flex-col gap-2 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-left">
          <p className="mb-1 flex items-center gap-1 text-xs font-bold text-red-500">
            <Database className="h-3 w-3" /> 本地数据库异常
          </p>
          <pre className="whitespace-pre-wrap break-words rounded bg-red-500/5 p-2 text-[10px] text-red-500">{dataError}</pre>
        </div>
      ) : null}

      <div className="custom-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto pr-1">
        {history.slice(0, 10).map(item => (
          <div key={item.id}>
            <RecentHistoryItem
              item={item}
              expanded={expandedHistoryIds.has(item.id)}
              onToggleExpand={onToggleExpand}
              onDeleteRecord={onDeleteRecord}
              onTogglePurchased={onTogglePurchased}
            />
          </div>
        ))}
        {history.length === 0 && (
          <div className="mt-8 rounded-[22px] border border-dashed border-[var(--border-card)] bg-[var(--surface-soft)] px-5 py-8 text-center text-sm leading-6 text-[var(--text-muted)]">
            暂无记录。生成号码后，可以把看好的组合标记为已实购并参与回测。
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
}

function RecentHistoryItem({
  item,
  expanded,
  onToggleExpand,
  onDeleteRecord,
  onTogglePurchased,
}: RecentHistoryItemProps) {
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

  return (
    <div
      className="group relative flex cursor-pointer flex-col rounded-[20px] border border-[var(--border-card)] bg-[var(--surface-soft)] p-3 transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
      onClick={e => onToggleExpand(item.id, e)}
    >
      <div className="mb-3 flex items-start justify-between gap-3 pr-12">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-[var(--border-card)] bg-[var(--surface-raised)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-muted)]">
              {methodLabel}
            </span>
            {sourceLabel && (
              <span className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                isAiSource
                  ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}>
                {sourceLabel}
              </span>
            )}
            {item.purchased && (
              <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                已实购
              </span>
            )}
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-disabled)]">{format(new Date(item.created_at), 'MM-dd HH:mm')}</div>
        </div>

        <div className="absolute right-3 top-3 z-10 flex items-center justify-center gap-1 transition-all">
          <button
            aria-label={`删除 ${format(new Date(item.created_at), 'MM-dd HH:mm')} 的生成记录`}
            className="rounded-full p-1.5 text-[var(--text-muted)] opacity-100 transition-all hover:bg-red-500/10 hover:text-red-500 lg:opacity-0 lg:group-hover:opacity-100"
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
              className={`rounded-full p-1.5 transition-all ${item.purchased ? 'bg-emerald-500/10 text-emerald-600 opacity-100' : 'text-[var(--text-muted)] opacity-100 hover:bg-emerald-500/10 hover:text-emerald-600 lg:opacity-0 lg:group-hover:opacity-100'}`}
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

      <div className="space-y-2">
        {visibleDraws.map((draw, drawIndex) => (
          <div key={drawIndex} className="custom-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 font-mono">
            <span className="w-5 shrink-0 text-[10px] font-bold text-[var(--text-disabled)]">{formatNumber(drawIndex + 1)}</span>
            {draw.front.map((n, i) => (
              <span key={`fh-${drawIndex}-${i}`} className="font-bold text-red-500 dark:text-red-400">{formatNumber(n)}</span>
            ))}
            <span className="text-[var(--text-muted)]">+</span>
            {draw.back.map((n, i) => (
              <span key={`bh-${drawIndex}-${i}`} className="font-bold text-sky-500 dark:text-sky-400">{formatNumber(n)}</span>
            ))}
          </div>
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-card)] pt-3 text-[11px] text-[var(--text-disabled)]">
        <div className="min-w-0 truncate">
          {meta?.pkg ? meta.pkg : '未记录套票'}
          {meta?.source === 'local_fallback' && meta.source_detail && (
            <span className="ml-2 text-amber-700 dark:text-amber-300" title={meta.source_detail}>
              回退详情
            </span>
          )}
        </div>
        {draws.length > 1 && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface-raised)] px-2 py-1 text-[11px] font-bold text-[var(--text-muted)]">
            {expanded ? `收起 ${draws.length} 组` : hiddenDrawCount > 0 ? `还有 ${hiddenDrawCount} 组` : `${draws.length} 组`}
            <ChevronDown className={`h-3 w-3 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </span>
        )}
      </div>

      {hasAdditionalChoice && (
        <div className="mt-2 grid grid-cols-2 gap-2" aria-label={`${packageDef?.name}实购方式`}>
          {purchaseOptions.map(option => (
            <button
              key={option.id}
              className={`rounded-xl border px-2 py-2 text-[11px] font-black transition-colors ${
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
