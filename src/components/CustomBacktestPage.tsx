import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CalendarRange,
  CircleDollarSign,
  Clock3,
  Info,
  ListPlus,
  Play,
  RefreshCw,
  RotateCcw,
  Target,
  TicketCheck,
  Trash2,
  Trophy,
  WalletCards,
} from 'lucide-react';
import BacktestDatePicker from './BacktestDatePicker';
import { createClientId } from '../shared/client-id';
import {
  getBacktestDateBounds,
  getPortfolioLineCount,
  paginateBacktestItems,
  parseBacktestNumbers,
  resolveBacktestStart,
  runCustomBacktest,
  type CustomBacktestSummary,
} from '../shared/custom-backtest';
import { formatNumber, type DrawSet, type LottoResult } from '../shared/lottery';

type DraftLine = { id: string; front: string; back: string };

type StoredDraft = {
  lines?: Array<Pick<DraftLine, 'front' | 'back'>>;
  purchaseDate?: string;
  additional?: boolean;
  majorPrizeMaxLevel?: number;
};

type CustomBacktestPageProps = {
  lotteryResults: LottoResult[];
  isFetchingResults: boolean;
  dataError: string | null;
  onRefresh: () => void;
};

const DRAFT_KEY = 'lottoluck_custom_backtest_draft_v1';
const money = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const WINNING_PAGE_SIZE = 50;

function createLine(front = '', back = ''): DraftLine {
  return { id: createClientId(), front, back };
}

function readDraft(): StoredDraft {
  try {
    const parsed = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function PrizeBalls({ values, tone }: { values: number[]; tone: 'front' | 'back' }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {values.map(number => (
        <span
          key={`${tone}-${number}`}
          className={`${tone === 'front' ? 'ball-front' : 'ball-back'} flex h-8 w-8 items-center justify-center rounded-full border text-xs font-black`}
        >
          {formatNumber(number)}
        </span>
      ))}
    </div>
  );
}

function SummaryCard({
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
    red: 'bg-red-500/10 text-red-600',
    blue: 'bg-blue-500/10 text-blue-600',
    green: 'bg-emerald-500/10 text-emerald-600',
    amber: 'bg-amber-500/10 text-amber-600',
  };
  return (
    <div className="flex min-h-[116px] items-center gap-4 border-b border-[var(--border-card)] p-4 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] ${tones[tone]}`}>
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0">
        <small className="block text-[11px] font-bold text-[var(--text-muted)]">{label}</small>
        <strong className="mt-1 block truncate text-xl font-black tabular-nums text-[var(--text-main)]" title={value}>{value}</strong>
        <small className="mt-1 block text-[10px] leading-4 text-[var(--text-disabled)]">{detail}</small>
      </span>
    </div>
  );
}

export default function CustomBacktestPage({
  lotteryResults,
  isFetchingResults,
  dataError,
  onRefresh,
}: CustomBacktestPageProps) {
  const initialDraft = useMemo(readDraft, []);
  const [lines, setLines] = useState<DraftLine[]>(() => {
    const storedLines = Array.isArray(initialDraft.lines) ? initialDraft.lines : [];
    return storedLines.length > 0
      ? storedLines.map(line => createLine(String(line.front || ''), String(line.back || '')))
      : [createLine()];
  });
  const [additional, setAdditional] = useState(initialDraft.additional === true);
  const [majorPrizeMaxLevel, setMajorPrizeMaxLevel] = useState(
    [1, 2, 3].includes(Number(initialDraft.majorPrizeMaxLevel)) ? Number(initialDraft.majorPrizeMaxLevel) : 2,
  );
  const [purchaseDate, setPurchaseDate] = useState(
    typeof initialDraft.purchaseDate === 'string' ? initialDraft.purchaseDate : '',
  );
  const [summary, setSummary] = useState<CustomBacktestSummary | null>(null);
  const [winningPage, setWinningPage] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const drawNodes = useMemo(() => {
    const unique = new Map<string, LottoResult>();
    lotteryResults.forEach(result => {
      if (result?.lotteryDrawNum && result?.lotteryDrawResult) unique.set(result.lotteryDrawNum, result);
    });
    return [...unique.values()].sort((left, right) =>
      right.lotteryDrawNum.localeCompare(left.lotteryDrawNum, 'zh-CN', { numeric: true }),
    );
  }, [lotteryResults]);

  const dateBounds = useMemo(() => getBacktestDateBounds(drawNodes), [drawNodes]);

  const defaultPurchaseDate = useMemo(() => {
    const fallbackDraw = drawNodes[Math.min(99, drawNodes.length - 1)];
    return String(fallbackDraw?.lotteryDrawTime || '').match(/\d{4}-\d{2}-\d{2}/)?.[0]
      || dateBounds?.startDate
      || '';
  }, [dateBounds, drawNodes]);

  useEffect(() => {
    if (!dateBounds) return;
    setPurchaseDate(current => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(current)
        && current >= dateBounds.startDate
        && current <= dateBounds.endDate) return current;
      return defaultPurchaseDate;
    });
    setSummary(null);
  }, [dateBounds, defaultPurchaseDate]);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        lines: lines.map(({ front, back }) => ({ front, back })),
        purchaseDate,
        additional,
        majorPrizeMaxLevel,
      }));
    } catch {
      // Backtesting remains available when browser storage is unavailable.
    }
  }, [additional, lines, majorPrizeMaxLevel, purchaseDate]);

  const startResolution = useMemo(() => {
    try {
      return purchaseDate ? resolveBacktestStart(drawNodes, purchaseDate) : null;
    } catch {
      return null;
    }
  }, [drawNodes, purchaseDate]);

  const preview = useMemo(() => {
    try {
      const draws = lines
        .filter(line => line.front.trim() || line.back.trim())
        .map(line => ({
          front: parseBacktestNumbers(line.front, 35),
          back: parseBacktestNumbers(line.back, 12),
        }));
      if (draws.some(draw => draw.front.length < 5 || draw.back.length < 2)) return null;
      const standardLines = getPortfolioLineCount(draws);
      return { standardLines, cost: standardLines * (additional ? 3 : 2) };
    } catch {
      return null;
    }
  }, [additional, lines]);

  const updateLine = (id: string, field: 'front' | 'back', value: string) => {
    setLines(current => current.map(line => line.id === id ? { ...line, [field]: value } : line));
    setSummary(null);
    setError(null);
  };

  const addLine = () => {
    setLines(current => [...current, createLine()]);
    setSummary(null);
  };

  const removeLine = (id: string) => {
    setLines(current => current.length === 1 ? current : current.filter(line => line.id !== id));
    setSummary(null);
    setError(null);
  };

  const resetDraft = () => {
    setLines([createLine()]);
    setAdditional(false);
    setMajorPrizeMaxLevel(2);
    setPurchaseDate(defaultPurchaseDate);
    setSummary(null);
    setError(null);
  };

  const runBacktest = () => {
    try {
      const activeLines = lines.filter(line => line.front.trim() || line.back.trim());
      if (activeLines.length === 0) throw new Error('请至少输入一组购买号码');
      const draws: DrawSet[] = activeLines.map((line, index) => {
        if (!line.front.trim() || !line.back.trim()) throw new Error(`第 ${index + 1} 组号码没有填写完整`);
        return {
          front: parseBacktestNumbers(line.front, 35),
          back: parseBacktestNumbers(line.back, 12),
        };
      });
      const next = runCustomBacktest({
        draws,
        results: drawNodes,
        purchaseDate,
        additional,
        majorPrizeMaxLevel,
      });
      setSummary(next);
      setError(null);
    } catch (backtestError) {
      setSummary(null);
      setError(backtestError instanceof Error ? backtestError.message : '回测失败，请检查输入');
    }
  };

  const winningOutcomes = useMemo(
    () => summary ? summary.outcomes.filter(outcome => outcome.bestLevel > 0).reverse() : [],
    [summary],
  );
  const winningPagination = useMemo(
    () => paginateBacktestItems(winningOutcomes, winningPage, WINNING_PAGE_SIZE),
    [winningOutcomes, winningPage],
  );
  const visiblePageNumbers = useMemo(() => {
    const start = Math.max(1, Math.min(winningPagination.page - 2, winningPagination.totalPages - 4));
    const end = Math.min(winningPagination.totalPages, start + 4);
    return Array.from({ length: end - start + 1 }, (_, index) => start + index);
  }, [winningPagination.page, winningPagination.totalPages]);

  useEffect(() => {
    setWinningPage(1);
  }, [summary]);
  const majorLabel = majorPrizeMaxLevel === 1 ? '一等奖' : majorPrizeMaxLevel === 2 ? '一、二等奖' : '一至三等奖';

  return (
    <div className="backtest-page">
      <header className="page-toolbar backtest-toolbar">
        <div>
          <h1>自选组合回测</h1>
          <p>任选历史日期开始购买，用同一组号码逐期追投，查看真实开奖下的命中与等待时长。</p>
        </div>
        <div className="page-toolbar-actions">
          <span className="workbench-latest">
            {drawNodes.length > 0 ? <>已载入 <strong>{drawNodes.length}</strong> 期</> : '等待开奖数据'}
          </span>
          <button className="toolbar-button" onClick={onRefresh} disabled={isFetchingResults}>
            <RefreshCw className={`h-4 w-4 ${isFetchingResults ? 'animate-spin' : ''}`} />
            {isFetchingResults ? '更新中' : '刷新开奖'}
          </button>
        </div>
      </header>

      <main className="backtest-layout">
        <section className="glass-panel backtest-config-panel self-start rounded-2xl p-4 sm:p-5" aria-label="自选回测条件">
          <div className="flex items-start justify-between gap-4 border-b border-[var(--border-card)] pb-4">
            <div>
              <h2 className="text-lg font-black text-[var(--text-main)]">购买设置</h2>
              <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">每一组可输入单式或复式，空格、逗号、顿号均可。</p>
            </div>
            <button className="toolbar-button shrink-0" onClick={resetDraft}>
              <RotateCcw className="h-3.5 w-3.5" />重置
            </button>
          </div>

          <div className="mt-4 grid gap-4">
            <div className="grid gap-2 text-xs font-bold text-[var(--text-muted)]">
              <span className="flex items-center gap-2"><CalendarRange className="h-4 w-4 text-blue-500" />首次购买日期</span>
              <BacktestDatePicker
                value={purchaseDate}
                minimum={dateBounds?.startDate}
                maximum={dateBounds?.endDate}
                onChange={value => { setPurchaseDate(value); setSummary(null); setError(null); }}
                disabled={!dateBounds}
              />
              <small className="font-normal leading-4 text-[var(--text-disabled)]">
                {dateBounds
                  ? `可选 ${dateBounds.startDate} 至 ${dateBounds.endDate}；非开奖日从下一期开奖开始`
                  : '等待开奖数据'}
              </small>
            </div>

            <label className="grid gap-2 text-xs font-bold text-[var(--text-muted)]">
              <span className="flex items-center gap-2"><Trophy className="h-4 w-4 text-blue-500" />大奖口径</span>
              <select
                className="settings-input"
                value={majorPrizeMaxLevel}
                onChange={event => { setMajorPrizeMaxLevel(Number(event.target.value)); setSummary(null); }}
                aria-label="选择大奖口径"
              >
                <option value={1}>一等奖</option>
                <option value={2}>一、二等奖</option>
                <option value={3}>一至三等奖</option>
              </select>
            </label>
          </div>

          <div className="mt-4 rounded-2xl border border-[var(--border-card)] bg-[var(--surface-soft)] p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <strong className="block text-sm text-[var(--text-main)]">投注方式</strong>
                <small className="mt-1 block text-[10px] text-[var(--text-disabled)]">追加每注 3 元，仅一、二等奖按追加奖金估算</small>
              </div>
              <div className="backtest-segmented-control" role="group" aria-label="投注方式">
                {[false, true].map(value => (
                  <button
                    key={String(value)}
                    className={additional === value ? 'is-active' : ''}
                    onClick={() => { setAdditional(value); setSummary(null); }}
                    aria-pressed={additional === value}
                  >
                    {value ? '追加' : '普通'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black text-[var(--text-main)]">购买号码</h3>
              <p className="mt-1 text-[10px] text-[var(--text-disabled)]">前区 5-35 个，后区 2-12 个；重复号码自动合并。</p>
            </div>
            <button className="toolbar-button" onClick={addLine}><ListPlus className="h-4 w-4" />增加一组</button>
          </div>

          <div className="mt-3 grid max-h-[420px] gap-3 overflow-y-auto pr-1 custom-scrollbar">
            {lines.map((line, index) => {
              let parsedFront: number[] = [];
              let parsedBack: number[] = [];
              try {
                parsedFront = parseBacktestNumbers(line.front, 35);
                parsedBack = parseBacktestNumbers(line.back, 12);
              } catch {}
              return (
                <div key={line.id} className="backtest-ticket rounded-2xl border border-[var(--border-card)] bg-[var(--surface-soft)] p-3">
                  <div className="mb-3 flex items-center justify-between">
                    <strong className="text-xs text-[var(--text-main)]">第 {index + 1} 组</strong>
                    <button
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-disabled)] hover:bg-red-500/10 hover:text-red-500 disabled:opacity-30"
                      onClick={() => removeLine(line.id)}
                      disabled={lines.length === 1}
                      aria-label={`删除第 ${index + 1} 组`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <label className="grid gap-1.5 text-[10px] font-bold text-red-600">
                    前区号码
                    <input
                      className="settings-input"
                      value={line.front}
                      onChange={event => updateLine(line.id, 'front', event.target.value)}
                      placeholder="例如：01 08 15 24 35"
                      inputMode="text"
                      aria-label={`第 ${index + 1} 组前区号码`}
                    />
                  </label>
                  {parsedFront.length > 0 && <div className="mt-2"><PrizeBalls values={parsedFront} tone="front" /></div>}
                  <label className="mt-3 grid gap-1.5 text-[10px] font-bold text-blue-600">
                    后区号码
                    <input
                      className="settings-input"
                      value={line.back}
                      onChange={event => updateLine(line.id, 'back', event.target.value)}
                      placeholder="例如：02 11"
                      inputMode="text"
                      aria-label={`第 ${index + 1} 组后区号码`}
                    />
                  </label>
                  {parsedBack.length > 0 && <div className="mt-2"><PrizeBalls values={parsedBack} tone="back" /></div>}
                </div>
              );
            })}
          </div>

          <div className="backtest-live-preview mt-4 rounded-2xl p-3 text-xs">
            <div className="flex items-center justify-between gap-3 text-[var(--text-muted)]">
              <span>每期折算</span>
              <strong className="text-[var(--text-main)]">{preview ? `${preview.standardLines} 注 · ¥ ${money.format(preview.cost)}` : '号码未填写完整'}</strong>
            </div>
            <div className="mt-2 flex items-center justify-between gap-3 text-[var(--text-muted)]">
              <span>回测区间</span>
              <strong className="text-right text-[var(--text-main)]">
                {startResolution
                  ? `${purchaseDate} 购买 → ${startResolution.startDrawTime} 第 ${startResolution.startDrawNum} 期起`
                  : '等待有效购买日期'}
              </strong>
            </div>
          </div>

          {(error || dataError) && (
            <div className="mt-3 rounded-xl border border-red-500/20 bg-red-500/8 px-3 py-2 text-xs font-bold text-red-600" role="alert">
              {error || dataError}
            </div>
          )}

          <button
            className="backtest-primary mt-4"
            onClick={runBacktest}
            disabled={drawNodes.length === 0 || isFetchingResults}
          >
            <Play className="h-4 w-4 fill-current" />开始历史回测<ArrowRight className="h-4 w-4" />
          </button>
        </section>

        <section className="min-w-0" aria-label="自选回测结果" aria-live="polite">
          {summary ? (
            <div className="grid gap-5 animate-fade-in">
              <div className="grid overflow-hidden rounded-[18px] border border-[var(--border-card)] bg-[var(--surface-raised)] shadow-[0_14px_40px_-34px_rgba(15,23,42,0.5)] sm:grid-cols-2 2xl:grid-cols-4">
                <SummaryCard icon={CalendarRange} label="回测购买" value={`${summary.testedPeriodCount} 期`} detail={`${summary.purchaseDate} 购买 · ${summary.startDrawTime} 第 ${summary.startDrawNum} 期起`} tone="blue" />
                <SummaryCard icon={WalletCards} label="累计投入" value={`¥ ${money.format(summary.totalCost)}`} detail={`每期 ${summary.standardLinesPerPeriod} 注 · ¥ ${money.format(summary.costPerPeriod)}`} tone="red" />
                <SummaryCard icon={CircleDollarSign} label="估算奖金" value={`¥ ${money.format(summary.estimatedPrize)}`} detail={`${summary.winningPeriodCount} 期中奖 · ${summary.totalWinningLines} 注中奖`} tone="green" />
                <SummaryCard icon={Target} label="历史净结果" value={`${summary.net >= 0 ? '+' : '-'}¥ ${money.format(Math.abs(summary.net))}`} detail={`中奖期占比 ${(summary.winRate * 100).toFixed(1)}%`} tone={summary.net >= 0 ? 'green' : 'amber'} />
              </div>

              <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(260px,0.8fr)]">
                <div className="glass-panel rounded-2xl p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-amber-500/12 text-amber-600"><Trophy className="h-5 w-5" /></span>
                    <div>
                      <h2 className="text-base font-black text-[var(--text-main)]">大奖等待结果</h2>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">当前口径：{majorLabel}</p>
                    </div>
                  </div>
                  {summary.firstMajor ? (
                    <div className="mt-5 rounded-[20px] border border-amber-500/20 bg-amber-500/8 p-5">
                      <span className="text-xs font-bold text-amber-700 dark:text-amber-300">历史上首次达到口径</span>
                      <strong className="mt-2 block text-2xl font-black text-[var(--text-main)]">
                        第 {summary.firstMajor.purchaseNumber} 次购买
                      </strong>
                      <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">
                        {summary.firstMajor.drawNum} 期命中 {summary.firstMajor.prizeLevel} 等奖，等待 {summary.firstMajor.waitPeriods} 期，历时约 {summary.firstMajor.waitDays} 天。
                      </p>
                    </div>
                  ) : (
                    <div className="mt-5 rounded-[20px] border border-dashed border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                      <strong className="block text-lg font-black text-[var(--text-main)]">历史区间内未命中大奖</strong>
                      <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">
                        从 {summary.purchaseDate} 起，于 {summary.startDrawTime} 第 {summary.startDrawNum} 期首次购入，连续回放到 {summary.endDrawNum} 期，共 {summary.testedPeriodCount} 次购买，仍未达到“{majorLabel}”口径。
                      </p>
                    </div>
                  )}
                  {summary.firstWin && (
                    <p className="mt-3 text-xs leading-5 text-[var(--text-muted)]">
                      首次任意奖出现在第 {summary.firstWin.purchaseNumber} 次购买（{summary.firstWin.drawNum} 期），等待 {summary.firstWin.waitPeriods} 期。
                    </p>
                  )}
                  <div className="mt-4 flex gap-2 rounded-xl bg-blue-500/7 p-3 text-xs leading-5 text-[var(--text-muted)]">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" />
                    <span>“多久”仅回答这组号码在已发生开奖中的历史等待，不预测未来中奖时间。浮动奖金按现有规则估算，实际奖金以当期开奖公告为准。</span>
                  </div>
                </div>

                <div className="glass-panel rounded-2xl p-5">
                  <h2 className="text-base font-black text-[var(--text-main)]">奖级分布</h2>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">统计复式拆分后的中奖注数</p>
                  <div className="mt-4 grid gap-2">
                    {Array.from({ length: 7 }, (_, index) => index + 1).map(level => (
                      <div key={level} className="flex items-center justify-between rounded-xl bg-[var(--surface-soft)] px-3 py-2.5 text-xs">
                        <span className="font-bold text-[var(--text-muted)]">{level} 等奖</span>
                        <strong className={summary.levelCounts[level] ? 'text-[var(--text-main)]' : 'text-[var(--text-disabled)]'}>{summary.levelCounts[level] || 0} 注</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="glass-panel overflow-hidden rounded-2xl">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-card)] p-5">
                  <div>
                    <h2 className="text-base font-black text-[var(--text-main)]">中奖期明细</h2>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">按最新开奖倒序，共 {winningPagination.totalItems} 期，每页 50 期</p>
                  </div>
                  <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-black text-emerald-600">{summary.winningPeriodCount} 期</span>
                </div>
                {winningOutcomes.length > 0 ? (
                  <>
                    <div className="max-h-[520px] overflow-auto custom-scrollbar">
                    <div className="grid min-w-[620px] grid-cols-[1fr_1fr_0.7fr_0.8fr_1fr] gap-3 border-b border-[var(--border-card)] bg-[var(--surface-soft)] px-5 py-3 text-[10px] font-black text-[var(--text-disabled)]">
                      <span>开奖期号</span><span>开奖日期</span><span>最高奖级</span><span>中奖注数</span><span className="text-right">估算奖金</span>
                    </div>
                    {winningPagination.items.map(outcome => (
                      <div key={outcome.drawNum} className="grid min-w-[620px] grid-cols-[1fr_1fr_0.7fr_0.8fr_1fr] gap-3 border-b border-[var(--border-card)] px-5 py-3 text-xs last:border-b-0">
                        <strong className="text-[var(--text-main)]">{outcome.drawNum} 期</strong>
                        <span className="text-[var(--text-muted)]">{outcome.drawTime.split(' ')[0]}</span>
                        <strong className="text-amber-600">{outcome.bestLevel} 等奖</strong>
                        <span className="text-[var(--text-muted)]">{outcome.winningLines} 注</span>
                        <strong className="text-right text-emerald-600">¥ {money.format(outcome.estimatedPrize)}</strong>
                      </div>
                    ))}
                    </div>
                    <div className="flex flex-col gap-3 border-t border-[var(--border-card)] bg-[var(--surface-soft)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-center text-xs text-[var(--text-muted)] sm:text-left">
                        第 {winningPagination.page} / {winningPagination.totalPages} 页 · 显示第 {winningPagination.startNumber}-{winningPagination.endNumber} 期
                      </span>
                      <div className="flex flex-wrap items-center justify-center gap-1.5" aria-label="中奖期明细分页">
                        <button className="toolbar-button min-w-16 justify-center disabled:opacity-40" onClick={() => setWinningPage(page => Math.max(1, page - 1))} disabled={winningPagination.page === 1}>上一页</button>
                        {visiblePageNumbers.map(page => (
                          <button
                            key={page}
                            className={`flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-xs font-black ${winningPagination.page === page ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-[var(--border-card)] bg-[var(--surface-raised)] text-[var(--text-muted)]'}`}
                            onClick={() => setWinningPage(page)}
                            aria-current={winningPagination.page === page ? 'page' : undefined}
                          >{page}</button>
                        ))}
                        <button className="toolbar-button min-w-16 justify-center disabled:opacity-40" onClick={() => setWinningPage(page => Math.min(winningPagination.totalPages, page + 1))} disabled={winningPagination.page === winningPagination.totalPages}>下一页</button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex min-h-[180px] flex-col items-center justify-center px-6 text-center">
                    <Clock3 className="h-7 w-7 text-[var(--text-disabled)]" />
                    <strong className="mt-3 text-sm text-[var(--text-main)]">回测区间内没有中奖期</strong>
                    <span className="mt-1 text-xs text-[var(--text-muted)]">可调整购买日期或号码后重新回测。</span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="glass-panel backtest-empty rounded-2xl px-5 py-6 sm:px-7">
              <div className="backtest-empty-intro">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-blue-500/20 bg-blue-500/8 text-blue-600">
                <TicketCheck className="h-8 w-8" />
              </span>
              <h2 className="mt-5 text-xl font-black text-[var(--text-main)]">即将为您计算</h2>
              <p className="mt-2 max-w-[560px] text-sm leading-6 text-[var(--text-muted)]">
                从所选日期开始，按同一组号码逐期回放真实开奖，并汇总投入、回报和等待时长。
              </p>
              </div>
              <div className="backtest-guide-grid">
                <div><span><Play /></span><strong>历史回放</strong><small>逐期核对真实开奖号码与命中情况</small></div>
                <div><span><BarChart3 /></span><strong>收支统计</strong><small>汇总累计投入、估算奖金与净结果</small></div>
                <div><span><Clock3 /></span><strong>等待时长</strong><small>统计首次中奖和达到大奖口径的等待</small></div>
              </div>
              <div className="backtest-empty-canvas">
                <TicketCheck />
                <strong>尚未开始回测</strong>
                <span>完成左侧购买设置后，结果会在这里展示。</span>
              </div>
              <div className="backtest-disclaimer"><Info /><span>回测只验证已经发生的开奖，不构成收益承诺或未来预测。</span></div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
