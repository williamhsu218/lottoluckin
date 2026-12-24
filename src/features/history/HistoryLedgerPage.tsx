import ArchivedReceipt from './ArchivedReceipt';
import HistoryEventTrail from './HistoryEventTrail';
import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  CalendarDays,
  ChevronDown,
  CircleDollarSign,
  FlaskConical,
  Info,
  LoaderCircle,
  RefreshCw,
  Save,
  TicketCheck,
  Trophy,
  WalletCards,
  X,
} from 'lucide-react';
import {
  buildHistoryLedger,
  groupHistoryLedgerByMonth,
  summarizeHistoryLedger,
  type LedgerEntry,
  type LedgerHistoryRecord,
  type LedgerStatus,
} from '../../shared/history-ledger';
import { formatNumber, parseHistoryRecord, type LottoResult } from '../../shared/lottery';
import type { GeneratedBacktestAvailability } from '../../shared/custom-backtest';

type Filter = 'all' | 'won' | 'lost' | 'waiting';
type Range = 'all' | '30' | '90';

type HistoryLedgerPageProps = {
  history: LedgerHistoryRecord[];
  lotteryResults: LottoResult[];
  isFetchingResults: boolean;
  isFetchingHistory: boolean;
  hasMoreHistory: boolean;
  onRefresh: () => void;
  onLoadMore: () => void;
  onSaveActualPrize: (recordId: string, amount: number | null) => Promise<void>;
  onBacktestGenerated: (record: LedgerHistoryRecord) => void;
  getBacktestAvailability: (record: LedgerHistoryRecord) => GeneratedBacktestAvailability;
};

const money = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const filters: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'won', label: '中奖' },
  { id: 'lost', label: '未中奖' },
  { id: 'waiting', label: '待开奖' },
];

const statusLabels: Record<LedgerStatus, string> = {
  won: '中奖',
  lost: '未中奖',
  waiting: '待开奖',
  unmatched: '开奖数据不足',
};

function MoneyValue({ value, muted = false, signed = false }: { value: number | null; muted?: boolean; signed?: boolean }) {
  if (value == null) return <span className="ledger-money is-muted">—</span>;
  const prefix = signed && value > 0 ? '+' : '';
  return <span className={`ledger-money ${muted ? 'is-muted' : value > 0 && signed ? 'is-positive' : value < 0 ? 'is-negative' : ''}`}>¥ {prefix}{money.format(value)}</span>;
}

function NumberBalls({ values, tone }: { values: number[]; tone: 'front' | 'back' }) {
  return (
    <div className="ledger-balls">
      {values.map((number, index) => (
        <span key={`${tone}-${index}-${number}`} className={tone === 'front' ? 'ball-front' : 'ball-back'}>
          {formatNumber(number)}
        </span>
      ))}
    </div>
  );
}

export default function HistoryLedgerPage({
  history,
  lotteryResults,
  isFetchingResults,
  isFetchingHistory,
  hasMoreHistory,
  onRefresh,
  onLoadMore,
  onSaveActualPrize,
  onBacktestGenerated,
  getBacktestAvailability,
}: HistoryLedgerPageProps) {
  const [view, setView] = useState<'ledger' | 'generated'>('ledger');
  const [filter, setFilter] = useState<Filter>('all');
  const [range, setRange] = useState<Range>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [actualPrizeInput, setActualPrizeInput] = useState('');
  const [savingPrize, setSavingPrize] = useState(false);

  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);

  const ledger = useMemo(() => buildHistoryLedger(history, lotteryResults), [history, lotteryResults]);
  const rangedLedger = useMemo(() => {
    if (range === 'all') return ledger;
    const cutoff = Date.now() - Number(range) * 24 * 60 * 60 * 1000;
    return ledger.filter(entry => new Date(entry.purchasedAt).getTime() >= cutoff);
  }, [ledger, range]);
  const summary = useMemo(() => summarizeHistoryLedger(rangedLedger), [rangedLedger]);
  const monthly = useMemo(() => groupHistoryLedgerByMonth(rangedLedger), [rangedLedger]);
  const filtered = rangedLedger.filter(entry => {
    if (selectedMonth && !entry.purchasedAt.startsWith(selectedMonth)) return false;
    if (filter === 'all') return true;
    if (filter === 'waiting') return entry.status === 'waiting' || entry.status === 'unmatched';
    return entry.status === filter;
  });
  const generatedRecords = useMemo(() => history
    .filter(record => parseHistoryRecord(record).length > 0)
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at)), [history]);
  const maxMonthlyAmount = Math.max(1, ...monthly.flatMap(item => [item.cost, item.prize]));

  const beginPrizeEdit = (entry: LedgerEntry) => {
    setEditingId(entry.record.id);
    setActualPrizeInput(entry.actualPrize == null ? '' : String(entry.actualPrize));
  };

  const saveActualPrize = async (recordId: string) => {
    const parsed = actualPrizeInput.trim() === '' ? null : Number(actualPrizeInput);
    if (parsed != null && (!Number.isFinite(parsed) || parsed < 0)) return;
    setSavingPrize(true);
    try {
      await onSaveActualPrize(recordId, parsed);
      setEditingId(null);
      setActualPrizeInput('');
    } catch {
      // The history hook displays the error; keep the editor open for retry.
    } finally {
      setSavingPrize(false);
    }
  };

  return (
    <div className="ledger-page">
      <header className="page-toolbar">
        <div>
          <h1>{view === 'generated' ? '号码记录' : '历史账本'}</h1>
          <p>{view === 'generated' ? '查看每次生成或自选录入的号码，并一键回放真实开奖。' : '基于实购记录与官方开奖匹配，统一查看中奖、奖金与费用。'}</p>
        </div>
        <div className="page-toolbar-actions">
          <div className="ledger-view-switch" role="tablist" aria-label="历史记录视图">
            <button className={view === 'ledger' ? 'is-active' : ''} onClick={() => setView('ledger')} role="tab" aria-selected={view === 'ledger'}>
              实购账本
            </button>
            <button className={view === 'generated' ? 'is-active' : ''} onClick={() => setView('generated')} role="tab" aria-selected={view === 'generated'}>
              号码记录 <span>{generatedRecords.length}</span>
            </button>
          </div>
          <label className="range-select">
            <CalendarDays className="h-4 w-4" />
            <select value={range} onChange={event => setRange(event.target.value as Range)} aria-label="选择统计范围">
              <option value="all">全部记录</option>
              <option value="30">近 30 天</option>
              <option value="90">近 90 天</option>
            </select>
          </label>
          <button className="toolbar-button" onClick={onRefresh} disabled={isFetchingResults}>
            <RefreshCw className={`h-4 w-4 ${isFetchingResults ? 'animate-spin' : ''}`} />
            {isFetchingResults ? '更新中' : '刷新开奖'}
          </button>
        </div>
      </header>

      {view === 'generated' ? (
        <GeneratedRecordsView records={generatedRecords} onBacktest={onBacktestGenerated} getBacktestAvailability={getBacktestAvailability} />
      ) : (
        <>

      <section className="ledger-summary" aria-label="历史汇总">
        <SummaryItem icon={TicketCheck} label="实购次数" value={`${summary.purchaseCount} 次`} detail={`${summary.winningCount} 次中奖 · ${summary.waitingCount} 次待开奖`} tone="blue" />
        <SummaryItem icon={WalletCards} label="累计费用" value={`¥ ${money.format(summary.totalCost)}`} detail="按实购套票价格统计" tone="red" />
        <SummaryItem icon={Trophy} label={summary.unknownPrizeCount ? "已知奖金（未齐）" : "累计奖金"} value={`¥ ${money.format(summary.totalPrize)}`} detail="人工金额优先，其余按当期规则与公告" tone="blue" />
        <SummaryItem icon={CircleDollarSign} label="净收益" value={summary.unknownPrizeCount ? "金额待补齐" : `${summary.net > 0 ? '+' : ''}¥ ${money.format(summary.net)}`} detail={`中奖率 ${(summary.winRate * 100).toFixed(1)}%`} tone={summary.net >= 0 ? 'green' : 'red'} />
      </section>

      <div className="ledger-content">
        <section className="ledger-table-panel">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-card)] p-3">
            <div className="ledger-filters" role="tablist" aria-label="历史状态筛选">
              {filters.map(item => (
                <button
                  key={item.id}
                  className={filter === item.id ? 'is-active' : ''}
                  onClick={() => setFilter(item.id)}
                  role="tab"
                  aria-selected={filter === item.id}
                >
                  {item.label}
                  <span>{item.id === 'all'
                    ? rangedLedger.length
                    : item.id === 'waiting'
                      ? rangedLedger.filter(entry => entry.status === 'waiting' || entry.status === 'unmatched').length
                      : rangedLedger.filter(entry => entry.status === item.id).length}</span>
                </button>
              ))}
            </div>

            {selectedMonth && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 text-xs font-bold text-blue-700 dark:text-blue-300">
                <span>筛选月份: {selectedMonth}</span>
                <button
                  type="button"
                  onClick={() => setSelectedMonth(null)}
                  className="rounded p-0.5 hover:bg-blue-500/20"
                  title="清除月份筛选"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          <div className="ledger-records-viewport">
            <div className="ledger-table-header" aria-hidden="true">
              <span>购买时间 / 套票</span>
              <span>对应开奖</span>
              <span>状态</span>
              <span>费用</span>
              <span>奖金</span>
              <span>净收益</span>
              <span>操作</span>
            </div>

            <div className="ledger-rows">
              {filtered.map(entry => {
                const expanded = expandedId === entry.record.id;
                return (
                  <div key={entry.record.id}>
                    <HistoryRow
                      entry={entry}
                      lotteryResults={lotteryResults}
                      expanded={expanded}
                      editing={editingId === entry.record.id}
                      actualPrizeInput={actualPrizeInput}
                      savingPrize={savingPrize}
                      onToggle={() => setExpandedId(expanded ? null : entry.record.id)}
                      onBeginPrizeEdit={() => beginPrizeEdit(entry)}
                      onActualPrizeInput={setActualPrizeInput}
                      onCancelPrizeEdit={() => setEditingId(null)}
                      onSaveActualPrize={() => saveActualPrize(entry.record.id)}
                    />
                  </div>
                );
              })}
            </div>

            {isFetchingHistory && filtered.length === 0 && (
              <div className="ledger-empty" role="status">
                {isFetchingHistory && <LoaderCircle className="h-4 w-4 animate-spin" />}
                <strong>正在加载全部历史记录</strong>
                <span>记录会自动分页载入，无需手动点击加载更多。</span>
              </div>
            )}

            {!isFetchingHistory && filtered.length === 0 && (
              <div className="ledger-empty">
                <TicketCheck className="h-8 w-8" />
                <strong>{ledger.length === 0 ? '还没有实购记录' : '这个筛选条件下没有记录'}</strong>
                <span>{ledger.length === 0 ? '在推演工作台生成号码后标记为“已实购”，这里会自动形成账本。' : '切换状态或时间范围查看其他记录。'}</span>
              </div>
            )}

            {hasMoreHistory && (
              <div className="ledger-load-more">
                <button onClick={onLoadMore} disabled={isFetchingHistory}>
                  {isFetchingHistory && <LoaderCircle className="h-4 w-4 animate-spin" />}
                  {isFetchingHistory ? '加载中' : '加载更多云端记录'}
                </button>
              </div>
            )}
          </div>
        </section>

        <aside className="ledger-monthly">
          <div className="ledger-monthly-heading">
            <div>
              <h2>月度收支</h2>
              <p>点击月份柱图可联动筛选</p>
            </div>
            <div className="ledger-legend">
              <span><i className="is-cost" />费用</span>
              <span><i className="is-prize" />奖金</span>
            </div>
          </div>

          {monthly.length > 0 ? (
            <div className="monthly-chart" aria-label="月度费用与奖金图表">
              {monthly.map(item => {
                const isSelected = selectedMonth === item.month;
                return (
                  <button
                    type="button"
                    className={`monthly-chart-item cursor-pointer rounded-xl border-0 bg-transparent p-1 transition-all ${
                      isSelected ? 'bg-blue-500/15  ' : 'hover:bg-[var(--bg-hover)]'
                    }`}
                    key={item.month}
                    onClick={() => setSelectedMonth(isSelected ? null : item.month)}
                    title={`点击${isSelected ? '取消' : ''}筛选 ${item.month} 记录`}
                    aria-pressed={isSelected}
                    aria-label={`${item.month}：费用 ¥${money.format(item.cost)}，奖金 ¥${money.format(item.prize)}；${isSelected ? '取消筛选' : '按此月份筛选'}`}
                  >
                    <div className="monthly-bars">
                      <span className="is-cost" style={{ height: `${Math.max(4, item.cost / maxMonthlyAmount * 120)}px` }} title={`${item.month} 费用 ¥${money.format(item.cost)}`} />
                      <span className="is-prize" style={{ height: `${Math.max(4, item.prize / maxMonthlyAmount * 120)}px` }} title={`${item.month} 奖金 ¥${money.format(item.prize)}`} />
                    </div>
                    <small className={`font-bold ${isSelected ? 'text-blue-700 dark:text-blue-400' : ''}`}>{item.month.slice(5)}月</small>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="monthly-empty">暂无可统计的月度数据</div>
          )}

          <dl className="monthly-breakdown">
                        <div><dt>已结算实购</dt><dd>{summary.purchaseCount - summary.waitingCount - summary.unmatchedCount} 次</dd></div>
            <div><dt>中奖次数</dt><dd>{summary.winningCount} 次</dd></div>
          </dl>

          <div className="ledger-note">
            <Info className="h-4 w-4" />
            <p>未录入实得金额时，按开奖当期规则和公告计算，不含额外派奖；浮动奖金或奖池依据缺失时显示待补齐。人工金额优先，已有实得金额不会被同步覆盖。</p>
          </div>
        </aside>
      </div>
        </>
      )}
    </div>
  );
}

function SummaryItem({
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
  tone: 'blue' | 'red' | 'green';
}) {
  return (
    <div className="ledger-summary-item">
      <span className={`ledger-summary-icon is-${tone}`}><Icon className="h-5 w-5" /></span>
      <span>
        <small>{label}</small>
        <strong className={label === '净收益' ? `is-${tone}` : ''}>{value}</strong>
        <em>{detail}</em>
      </span>
    </div>
  );
}

const generatedMethodLabels: Record<string, string> = {
  random: '随机漫步',
  iching: '易经理数',
  stats: '联合覆盖',
  manual: '自选录入',
};

const generatedSourceLabels: Record<string, string> = {
  random_local: '本地随机',
  weighted_local: '本地走势',
  iching_local: '本地易经',
  local_fallback: '本地回退',
  custom_llm: '旧版 AI 推演',
  gemini: '旧版 Gemini 推演',
  coverage_engine: '联合覆盖',
  manual_entry: '自选录入',
};

function readGeneratedMetadata(record: LedgerHistoryRecord) {
  try {
    const parsed = JSON.parse(record.excluded || '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function GeneratedRecordsView({
  records,
  onBacktest,
  getBacktestAvailability,
}: {
  records: LedgerHistoryRecord[];
  onBacktest: (record: LedgerHistoryRecord) => void;
  getBacktestAvailability: (record: LedgerHistoryRecord) => GeneratedBacktestAvailability;
}) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const totalGroups = records.reduce((sum, record) => sum + parseHistoryRecord(record).length, 0);
  const purchasedCount = records.filter(record => record.purchased).length;

  return (
    <div className="generated-records grid min-w-0 grid-cols-1 gap-4">
      <section className="ledger-summary" aria-label="号码记录汇总">
        <SummaryItem icon={FlaskConical} label="号码批次" value={`${records.length} 次`} detail="含生成与自选录入记录" tone="blue" />
        <SummaryItem icon={TicketCheck} label="号码组数" value={`${totalGroups} 组`} detail="按每批票面号码组统计" tone="red" />
        <SummaryItem icon={Trophy} label="已标记实购" value={`${purchasedCount} 批`} detail="可继续查看真实账本" tone="green" />
      </section>

      <section className="glass-panel rounded-lg p-4 sm:p-5" aria-label="历史号码记录">
        <div className="flex flex-col gap-2 border-b border-[var(--border-card)] pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-black text-[var(--text-main)]">历史号码记录</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">点击“一键回测”可带入整批号码，再选择需要的回测起点。</p>
          </div>
          <span className="text-xs font-bold text-[var(--text-subtle)]">共 {records.length} 批</span>
        </div>

        {records.length > 0 ? (
          <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
            {records.map(record => {
              const draws = parseHistoryRecord(record);
              const metadata = readGeneratedMetadata(record);
              const expanded = expandedIds.has(record.id);
              const visibleDraws = expanded ? draws : draws.slice(0, 3);
              const method = generatedMethodLabels[String(metadata.mode || '')] || '本地生成';
              const source = metadata.source ? generatedSourceLabels[String(metadata.source)] || String(metadata.source) : null;
              const hiddenCount = Math.max(0, draws.length - visibleDraws.length);
              const backtestAvailability = getBacktestAvailability(record);
              const canBacktest = backtestAvailability.status === 'ready';
              const backtestLabel = backtestAvailability.status === 'pending'
                ? '待开奖'
                : backtestAvailability.status === 'unavailable'
                  ? '暂不可用'
                  : '从记录日期回放';

              return (
                <article key={record.id} className="min-w-0 rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-4 transition-colors hover:border-[var(--border-strong)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-[var(--border-card)] bg-[var(--surface-raised)] px-2.5 py-1 text-xs font-bold text-[var(--text-muted)]">{method}</span>
                        {source && <span className="rounded-full border border-blue-500/20 bg-blue-500/8 px-2.5 py-1 text-xs font-bold text-blue-700 dark:text-blue-300">{source}</span>}
                        {record.purchased && <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">已实购</span>}
                      </div>
                      <p className="mt-2 text-xs font-bold text-[var(--text-subtle)]">{format(new Date(record.created_at), 'yyyy-MM-dd HH:mm')} · {String(metadata.pkg || '未记录套票')} · 版本 {String(metadata.ticket_revision || 1)} · {record.id.slice(0, 8)}</p>
                    </div>
                    <button
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-black transition-colors ${
                        canBacktest
                          ? 'border-blue-500/20 bg-blue-500/10 text-blue-700 hover:bg-blue-500/16 dark:text-blue-300'
                          : backtestAvailability.status === 'pending'
                            ? 'cursor-not-allowed border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : 'cursor-not-allowed border-[var(--border-card)] bg-[var(--surface-raised)] text-[var(--text-muted)] opacity-70'
                      }`}
                      onClick={() => onBacktest(record)}
                      disabled={!canBacktest}
                      title={backtestAvailability.status === 'pending' ? `开奖数据更新至 ${backtestAvailability.dataEndDate}，同步下一期开奖后可回测` : undefined}
                      aria-label={`${backtestLabel}：${format(new Date(record.created_at), 'yyyy-MM-dd HH:mm')} 的号码`}
                    >
                      <FlaskConical className="h-3.5 w-3.5" />{backtestLabel}
                    </button>
                  </div>

                  {backtestAvailability.status === 'pending' && (
                    <p className="mt-2 text-right text-xs leading-4 text-amber-700 dark:text-amber-300">
                      开奖更新至 {backtestAvailability.dataEndDate}；同步下一期开奖后可回测
                    </p>
                  )}

                  <div className="mt-4 grid gap-2">
                    {visibleDraws.map((draw, index) => (
                      <div key={`${record.id}-${index}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 rounded-xl border border-[var(--border-card)] bg-[var(--surface-raised)] px-3 py-2.5">
                        <span className="w-6 shrink-0 text-xs font-black text-[var(--text-subtle)]">{String(index + 1).padStart(2, '0')}</span>
                        <NumberBalls values={draw.front} tone="front" />
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="ledger-plus">+</span>
                          <NumberBalls values={draw.back} tone="back" />
                        </div>
                      </div>
                    ))}
                  </div>

                  {expanded && <ArchivedReceipt recordId={record.id} />}
                  {draws.length <= 3 && <ArchivedReceipt recordId={record.id} />}

                  {draws.length > 3 && (
                    <button
                      className="mt-3 text-xs font-black text-[var(--text-muted)] hover:text-[var(--text-main)]"
                      onClick={() => setExpandedIds(current => {
                        const next = new Set(current);
                        if (expanded) next.delete(record.id); else next.add(record.id);
                        return next;
                      })}
                    >
                      {expanded ? '收起号码' : `展开其余 ${hiddenCount} 组`}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="ledger-empty mt-4">
            <FlaskConical className="h-8 w-8" />
            <strong>还没有号码记录</strong>
            <span>在推演工作台生成号码或录入自选票面后，这里可以直接发起历史回测。</span>
          </div>
        )}
      </section>
    </div>
  );
}

function HistoryRow({
  entry,
  lotteryResults,
  expanded,
  editing,
  actualPrizeInput,
  savingPrize,
  onToggle,
  onBeginPrizeEdit,
  onActualPrizeInput,
  onCancelPrizeEdit,
  onSaveActualPrize,
}: {
  entry: LedgerEntry;
  lotteryResults: LottoResult[];
  expanded: boolean;
  editing: boolean;
  actualPrizeInput: string;
  savingPrize: boolean;
  onToggle: () => void;
  onBeginPrizeEdit: () => void;
  onActualPrizeInput: (value: string) => void;
  onCancelPrizeEdit: () => void;
  onSaveActualPrize: () => void | Promise<void>;
}) {
  const draws = parseHistoryRecord(entry.record);
  const match = entry.match && !entry.match.isWaiting ? entry.match : null;
  const official = match ? lotteryResults.find(result => result.lotteryDrawNum === match.drawNum) : null;

  return (
    <article className={`ledger-row ${expanded ? 'is-expanded' : ''}`}>
      <button className="ledger-row-main" onClick={onToggle} aria-expanded={expanded}>
        <span className="ledger-row-purchase">
          <strong>{format(new Date(entry.purchasedAt), 'yyyy-MM-dd HH:mm')}</strong>
          <small>{entry.packageName}</small>
          <small className="ledger-mobile-finance">
            费用 ¥ {money.format(entry.cost)} · 奖金 {entry.prize == null ? (entry.status === 'won' ? '待补齐' : '—') : `¥ ${money.format(entry.prize)}`}
          </small>
        </span>
        <span className="ledger-draw">
          {match ? <><strong>第 {match.drawNum} 期</strong><small>{match.drawTime}</small></> : <small>{entry.status === 'waiting' ? '等待下一期开奖' : '当前开奖样本未覆盖'}</small>}
        </span>
        <span className={`ledger-status is-${entry.status}`}>{statusLabels[entry.status]}</span>
        <MoneyValue value={entry.cost} muted />
        <span className="ledger-prize">
          <MoneyValue value={entry.prize} />
          {entry.prizeIsEstimated && <small>金额待补齐</small>}
          {entry.actualPrize != null && <small className="is-actual">人工入账</small>}
        </span>
        <MoneyValue value={entry.net} signed />
        <span className="ledger-detail-action">详情 <ChevronDown className={`h-4 w-4 ${expanded ? 'rotate-180' : ''}`} /></span>
      </button>

      {expanded && (
        <div className="ledger-row-detail">
          <div className="ledger-ticket-detail">
            <h3>我的号码</h3>
            <div className="ledger-ticket-lines">
              {draws.map((draw, index) => (
                <div key={`ticket-${index}`}>
                  <small>第 {index + 1} 注</small>
                  <NumberBalls values={draw.front} tone="front" />
                  <span className="ledger-plus">+</span>
                  <NumberBalls values={draw.back} tone="back" />
                </div>
              ))}
            </div>
          </div>

          <div className="ledger-result-detail">
            <h3>系统命中与入账金额</h3>
            <p className="ledger-prize-source">系统按号码核对：{statusLabels[entry.status]}。{entry.actualPrize != null ? `人工入账金额 ¥${money.format(entry.actualPrize)}，已用于奖金与净收益统计。` : entry.prize == null ? '入账金额待补齐。' : '奖金金额按当期规则与公告计算。'}</p>
            <ArchivedReceipt recordId={entry.record.id} />
            <HistoryEventTrail recordId={entry.record.id} />
            {match && <p className="text-xs text-[var(--text-muted)]">规则 {match.ruleId} · 不含额外派奖 {match.announcementUrl && <a href={match.announcementUrl} target="_blank" rel="noreferrer">查看本期公告</a>}</p>}
            {official && (
              <div className="ledger-official-draw">
                <NumberBalls values={official.lotteryDrawResult.split(' ').slice(0, 5).map(Number)} tone="front" />
                <span className="ledger-plus">+</span>
                <NumberBalls values={official.lotteryDrawResult.split(' ').slice(5, 7).map(Number)} tone="back" />
              </div>
            )}

            {match?.winningLines?.length ? (
              <div className="ledger-winning-lines">
                {match.winningLines.map((line: any) => (
                  <div key={line.lineNum}>
                    <span>第 {line.lineNum} 注</span>
                    <strong>{Object.entries(line.hitCounts).map(([level, count]) => `${count} 注 ${level} 等奖`).join('，')}</strong>
                    <em>{line.totalPrizeNum == null ? '金额待补齐' : `¥ ${money.format(line.totalPrizeNum)}`}<small className="ml-2 inline-block">{line.prizeSources?.join(" / ")}</small></em>
                  </div>
                ))}
              </div>
            ) : (
              <p className="ledger-no-win">{entry.status === 'lost' ? '按号码核对，本期未中奖' : statusLabels[entry.status]}</p>
            )}

            {(entry.status === 'won' || entry.actualPrize != null) && (
              <div className="actual-prize-editor">
                {editing ? (
                  <>
                    <label>
                      <span>实际奖金</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={actualPrizeInput}
                        onChange={event => onActualPrizeInput(event.target.value)}
                        placeholder="输入实际兑付金额"
                        autoFocus
                      />
                    </label>
                    <button onClick={onSaveActualPrize} disabled={savingPrize || (actualPrizeInput !== '' && Number(actualPrizeInput) < 0)}>
                      <Save className="h-4 w-4" /> 保存
                    </button>
                    <button className="is-cancel" onClick={onCancelPrizeEdit} aria-label="取消录入"><X className="h-4 w-4" /></button>
                  </>
                ) : (
                  <button onClick={onBeginPrizeEdit}>
                    {entry.actualPrize == null ? '录入实际奖金' : `修改实际奖金（¥ ${money.format(entry.actualPrize)}）`}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
