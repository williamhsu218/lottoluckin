import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  CalendarDays,
  ChevronDown,
  CircleDollarSign,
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
} from '../shared/history-ledger';
import { formatNumber, parseHistoryRecord, type LottoResult } from '../shared/lottery';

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
}: HistoryLedgerPageProps) {
  const [filter, setFilter] = useState<Filter>('all');
  const [range, setRange] = useState<Range>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [actualPrizeInput, setActualPrizeInput] = useState('');
  const [savingPrize, setSavingPrize] = useState(false);

  const ledger = useMemo(() => buildHistoryLedger(history, lotteryResults), [history, lotteryResults]);
  const rangedLedger = useMemo(() => {
    if (range === 'all') return ledger;
    const cutoff = Date.now() - Number(range) * 24 * 60 * 60 * 1000;
    return ledger.filter(entry => new Date(entry.purchasedAt).getTime() >= cutoff);
  }, [ledger, range]);
  const summary = useMemo(() => summarizeHistoryLedger(rangedLedger), [rangedLedger]);
  const monthly = useMemo(() => groupHistoryLedgerByMonth(rangedLedger), [rangedLedger]);
  const filtered = rangedLedger.filter(entry => {
    if (filter === 'all') return true;
    if (filter === 'waiting') return entry.status === 'waiting' || entry.status === 'unmatched';
    return entry.status === filter;
  });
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
    } finally {
      setSavingPrize(false);
    }
  };

  return (
    <div className="ledger-page">
      <header className="page-toolbar">
        <div>
          <h1>历史账本</h1>
          <p>基于实购记录与官方开奖匹配，统一查看中奖、奖金与费用。</p>
        </div>
        <div className="page-toolbar-actions">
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

      <section className="ledger-summary" aria-label="历史汇总">
        <SummaryItem icon={TicketCheck} label="实购次数" value={`${summary.purchaseCount} 次`} detail={`${summary.winningCount} 次中奖 · ${summary.waitingCount} 次待开奖`} tone="blue" />
        <SummaryItem icon={WalletCards} label="累计费用" value={`¥ ${money.format(summary.totalCost)}`} detail="按实购套票价格统计" tone="red" />
        <SummaryItem icon={Trophy} label="累计奖金" value={`¥ ${money.format(summary.totalPrize)}`} detail={summary.hasEstimatedPrize ? '包含浮动奖金估算' : '已结算奖金合计'} tone="blue" />
        <SummaryItem icon={CircleDollarSign} label="净收益" value={`${summary.net > 0 ? '+' : ''}¥ ${money.format(summary.net)}`} detail={`中奖率 ${(summary.winRate * 100).toFixed(1)}%`} tone={summary.net >= 0 ? 'green' : 'red'} />
      </section>

      <div className="ledger-content">
        <section className="ledger-table-panel">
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
              <p>最近 6 个有记录的月份</p>
            </div>
            <div className="ledger-legend">
              <span><i className="is-cost" />费用</span>
              <span><i className="is-prize" />奖金</span>
            </div>
          </div>

          {monthly.length > 0 ? (
            <div className="monthly-chart" aria-label="月度费用与奖金图表">
              {monthly.map(item => (
                <div className="monthly-chart-item" key={item.month}>
                  <div className="monthly-bars">
                    <span className="is-cost" style={{ height: `${Math.max(4, item.cost / maxMonthlyAmount * 120)}px` }} title={`${item.month} 费用 ¥${money.format(item.cost)}`} />
                    <span className="is-prize" style={{ height: `${Math.max(4, item.prize / maxMonthlyAmount * 120)}px` }} title={`${item.month} 奖金 ¥${money.format(item.prize)}`} />
                  </div>
                  <small>{item.month.slice(5)}月</small>
                </div>
              ))}
            </div>
          ) : (
            <div className="monthly-empty">暂无可统计的月度数据</div>
          )}

          <dl className="monthly-breakdown">
            <div><dt>累计费用</dt><dd>¥ {money.format(summary.totalCost)}</dd></div>
            <div><dt>累计奖金</dt><dd>¥ {money.format(summary.totalPrize)}</dd></div>
            <div><dt>净收益</dt><dd className={summary.net >= 0 ? 'is-positive' : 'is-negative'}>{summary.net > 0 ? '+' : ''}¥ {money.format(summary.net)}</dd></div>
            <div><dt>已结算实购</dt><dd>{summary.purchaseCount - summary.waitingCount - summary.unmatchedCount} 次</dd></div>
            <div><dt>中奖次数</dt><dd>{summary.winningCount} 次</dd></div>
          </dl>

          <div className="ledger-note">
            <Info className="h-4 w-4" />
            <p>固定奖按奖池规则估算；一、二等奖等浮动奖金会标注“估算”。录入实际奖金后，所有汇总自动改用实际金额。</p>
          </div>
        </aside>
      </div>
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
            费用 ¥ {money.format(entry.cost)} · 奖金 {entry.prize == null ? '—' : `¥ ${money.format(entry.prize)}`}
          </small>
        </span>
        <span className="ledger-draw">
          {match ? <><strong>第 {match.drawNum} 期</strong><small>{match.drawTime}</small></> : <small>{entry.status === 'waiting' ? '等待下一期开奖' : '当前开奖样本未覆盖'}</small>}
        </span>
        <span className={`ledger-status is-${entry.status}`}>{statusLabels[entry.status]}</span>
        <MoneyValue value={entry.cost} muted />
        <span className="ledger-prize">
          <MoneyValue value={entry.prize} />
          {entry.prizeIsEstimated && <small>估算</small>}
          {entry.actualPrize != null && <small className="is-actual">实际</small>}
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
            <h3>开奖与奖金</h3>
            {official && (
              <div className="ledger-official-draw">
                <NumberBalls values={official.lotteryDrawResult.split(' ').slice(0, 5).map(Number)} tone="front" />
                <span className="ledger-plus">+</span>
                <NumberBalls values={official.lotteryDrawResult.split(' ').slice(5, 7).map(Number)} tone="back" />
              </div>
            )}

            {match?.winningLines.length ? (
              <div className="ledger-winning-lines">
                {match.winningLines.map((line: any) => (
                  <div key={line.lineNum}>
                    <span>第 {line.lineNum} 注</span>
                    <strong>{Object.entries(line.hitCounts).map(([level, count]) => `${count} 注 ${level} 等奖`).join('，')}</strong>
                    <em>{line.hasFloating ? `估算 ¥ ${money.format(line.totalPrizeNum)}` : `¥ ${money.format(line.totalPrizeNum)}`}</em>
                  </div>
                ))}
              </div>
            ) : (
              <p className="ledger-no-win">{entry.status === 'lost' ? '本期未中奖' : statusLabels[entry.status]}</p>
            )}

            {entry.status === 'won' && (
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
