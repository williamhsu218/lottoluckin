import { PrizeBalls, CompactDrawNumbers, SummaryCard } from './BacktestWidgets';
import type { PrizeMode } from '../../shared/prize-rules';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowRight,
  BarChart3,
  CalendarRange,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  Info,
  ListPlus,
  Play,
  Search,
  RefreshCw,
  RotateCcw,
  Target,
  TicketCheck,
  Trash2,
  Trophy,
  WalletCards,
  X,
} from 'lucide-react';
import BacktestDatePicker from './BacktestDatePicker';
import { createClientId } from '../../shared/client-id';
import {
  getBacktestDateBounds,
  getPortfolioLineCount,
  paginateBacktestItems,
  parseBacktestNumbers,
  resolveBacktestStart,
  runCustomBacktest,
  type CustomBacktestSummary,
} from '../../shared/custom-backtest';
import {
  findPackageByStoredValue,
  formatNumber,
  parseHistoryRecord,
  type DrawSet,
  type LottoResult,
} from '../../shared/lottery';

type DraftLine = { id: string; front: string; back: string };

type BacktestHistoryRecord = {
  id: string;
  front: string;
  excluded: string;
  purchased: boolean;
  created_at: string;
};

type GeneratedTicketOption = {
  recordId: string;
  label: string;
  detail: string;
  createdAt: string;
  purchaseDate: string;
  draws: DrawSet[];
  additional: boolean;
};

export type GeneratedBacktestPrefill = {
  requestId: number;
  recordId: string;
  label: string;
  createdAt: string;
  purchaseDate: string;
  draws: DrawSet[];
  additional?: boolean;
  startFromRecordDate?: boolean;
};

type StoredDraft = {
  lines?: Array<Pick<DraftLine, 'front' | 'back'>>;
  purchaseDate?: string;
  additional?: boolean;
  majorPrizeMaxLevel?: number;
};

type CustomBacktestPageProps = {
  lotteryResults: LottoResult[];
  isFetchingResults: boolean;
  generatedRecords?: BacktestHistoryRecord[];
  isFetchingHistory?: boolean;
  dataError: string | null;
  onRefresh: () => void;
  prefill?: GeneratedBacktestPrefill | null;
  onPrefillConsumed?: () => void;
  defaultYears?: number;
  defaultMajorPrizeThreshold?: number;
  defaultAdditional?: boolean;
};

const DRAFT_KEY = 'lottoluck_custom_backtest_draft_v1';
const money = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const WINNING_PAGE_SIZE = 50;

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

function toCalendarDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatGeneratedTimestamp(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '时间未知';
  return `${toCalendarDate(value)} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function readGeneratedMetadata(record: BacktestHistoryRecord) {
  try {
    const parsed = JSON.parse(record.excluded || '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export default function CustomBacktestPage({
  lotteryResults,
  isFetchingResults,
  generatedRecords = [],
  isFetchingHistory = false,
  dataError,
  onRefresh,
  prefill = null,
  onPrefillConsumed,
  defaultYears = 3,
  defaultMajorPrizeThreshold = 2,
  defaultAdditional = false,
}: CustomBacktestPageProps) {
  const initialDraft = useMemo(readDraft, []);
  const [lines, setLines] = useState<DraftLine[]>(() => {
    const storedLines = Array.isArray(initialDraft.lines) ? initialDraft.lines : [];
    return storedLines.length > 0
      ? storedLines.map(line => createLine(String(line.front || ''), String(line.back || '')))
      : [createLine()];
  });
  const [additional, setAdditional] = useState(
    typeof initialDraft.additional === 'boolean' ? initialDraft.additional : defaultAdditional,
  );
  const [ruleMode, setRuleMode] = useState<PrizeMode>('historical');
  const [majorPrizeMaxLevel, setMajorPrizeMaxLevel] = useState(
    [1, 2, 3].includes(Number(initialDraft.majorPrizeMaxLevel))
      ? Number(initialDraft.majorPrizeMaxLevel)
      : defaultMajorPrizeThreshold,
  );
  const [purchaseDate, setPurchaseDate] = useState(
    typeof initialDraft.purchaseDate === 'string' ? initialDraft.purchaseDate : '',
  );
  const [summary, setSummary] = useState<CustomBacktestSummary | null>(null);
  const [winningPage, setWinningPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [activePrefill, setActivePrefill] = useState<GeneratedBacktestPrefill | null>(null);
  const [selectedGeneratedRecordId, setSelectedGeneratedRecordId] = useState('');
  const [generatedTicketQuery, setGeneratedTicketQuery] = useState('');
  const [isGeneratedPickerOpen, setIsGeneratedPickerOpen] = useState(false);
  const [activeGeneratedTicketIndex, setActiveGeneratedTicketIndex] = useState(0);
  const [isTicketEditorExpanded, setIsTicketEditorExpanded] = useState(true);
  const appliedPrefillId = useRef<number | null>(null);
  const autoRunPrefillId = useRef<number | null>(null);
  const generatedSelectionRequestId = useRef(0);

  const generatedTicketOptions = useMemo<GeneratedTicketOption[]>(() => generatedRecords.flatMap(record => {
    const draws = parseHistoryRecord(record);
    const purchaseDate = toCalendarDate(record.created_at);
    if (!record.id || draws.length === 0 || !purchaseDate) return [];

    const metadata = readGeneratedMetadata(record);
    const storedPackageId = typeof metadata.package_id === 'string' ? metadata.package_id : undefined;
    const storedPackageName = typeof metadata.pkg === 'string' ? metadata.pkg : undefined;
    const packageName = storedPackageName
      || findPackageByStoredValue(storedPackageId, storedPackageName)?.name
      || '未记录套票';
    const source = typeof metadata.source === 'string'
      ? generatedSourceLabels[metadata.source] || metadata.source
      : '本地生成';
    const purchasedLabel = record.purchased ? '已实购' : '未标记实购';
    const timestamp = formatGeneratedTimestamp(record.created_at);

    return [{
      recordId: record.id,
      label: `${timestamp} · ${packageName} · ${source} · ${purchasedLabel} · ${draws.length}组 · 版本${String(metadata.ticket_revision || 1)} · ${record.id.slice(0, 8)}`,
      detail: `生成于 ${purchaseDate} · ${draws.length} 组号码 · ${record.purchased ? '已计入实购账本' : '未计入实购账本'}`,
      createdAt: record.created_at,
      purchaseDate,
      draws,
      additional: metadata.additional === true,
    }];
  }), [generatedRecords]);

  const filteredGeneratedTicketOptions = useMemo(() => {
    const query = generatedTicketQuery.trim().toLocaleLowerCase('zh-CN');
    const matching = query
      ? generatedTicketOptions.filter(ticket => `${ticket.label} ${ticket.detail}`.toLocaleLowerCase('zh-CN').includes(query))
      : generatedTicketOptions;
    return matching.slice(0, 12);
  }, [generatedTicketOptions, generatedTicketQuery]);

  const selectedGeneratedTicket = generatedTicketOptions.find(ticket => ticket.recordId === selectedGeneratedRecordId);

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
    if (!prefill || appliedPrefillId.current === prefill.requestId) return;
    appliedPrefillId.current = prefill.requestId;
    setSelectedGeneratedRecordId(prefill.recordId);
    setGeneratedTicketQuery(
      generatedTicketOptions.find(ticket => ticket.recordId === prefill.recordId)?.label || prefill.label,
    );
    setIsGeneratedPickerOpen(false);
    setIsTicketEditorExpanded(false);
    setActivePrefill(prefill);
    setLines(prefill.draws.length > 0
      ? prefill.draws.map(draw => createLine(
        draw.front.map(formatNumber).join(' '),
        draw.back.map(formatNumber).join(' '),
      ))
      : [createLine()]);
    if (prefill.startFromRecordDate !== false) setPurchaseDate(prefill.purchaseDate);
    setAdditional(prefill.additional === true);
    setSummary(null);
    setWinningPage(1);
    setError(null);
    onPrefillConsumed?.();
  }, [generatedTicketOptions, onPrefillConsumed, prefill]);

  useEffect(() => {
    if (!dateBounds) return;
    if (activePrefill && activePrefill.startFromRecordDate !== false) {
      // Recent-record one-click replay intentionally starts from the record date.
      setPurchaseDate(activePrefill.purchaseDate);
      setSummary(null);
      return;
    }
    setPurchaseDate(current => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(current)
        && current >= dateBounds.startDate
        && current <= dateBounds.endDate) return current;
      return defaultPurchaseDate;
    });
    setSummary(null);
  }, [activePrefill?.requestId, dateBounds, defaultPurchaseDate]);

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
    setIsTicketEditorExpanded(true);
    setSummary(null);
  };

  const removeLine = (id: string) => {
    setLines(current => current.length === 1 ? current : current.filter(line => line.id !== id));
    setSummary(null);
    setError(null);
  };

  const resetDraft = () => {
    setActivePrefill(null);
    setSelectedGeneratedRecordId('');
    setGeneratedTicketQuery('');
    setIsGeneratedPickerOpen(false);
    setIsTicketEditorExpanded(true);
    autoRunPrefillId.current = null;
    setLines([createLine()]);
    setAdditional(false);
    setMajorPrizeMaxLevel(2);
    setPurchaseDate(defaultPurchaseDate);
    setSummary(null);
    setError(null);
  };

  const selectGeneratedTicket = (recordId: string) => {
    setSelectedGeneratedRecordId(recordId);
    if (!recordId) {
      resetDraft();
      return;
    }

    const ticket = generatedTicketOptions.find(item => item.recordId === recordId);
    if (!ticket) return;

    setGeneratedTicketQuery(ticket.label);
    setIsGeneratedPickerOpen(false);
    setIsTicketEditorExpanded(false);
    generatedSelectionRequestId.current += 1;
    setActivePrefill({
      requestId: -generatedSelectionRequestId.current,
      recordId: ticket.recordId,
      label: ticket.label,
      createdAt: ticket.createdAt,
      purchaseDate: ticket.purchaseDate,
      draws: ticket.draws,
      additional: ticket.additional,
      startFromRecordDate: false,
    });
    setLines(ticket.draws.map(draw => createLine(
      draw.front.map(formatNumber).join(' '),
      draw.back.map(formatNumber).join(' '),
    )));
    // Keep the user-selected backtest start date when only the historical numbers change.
    setAdditional(ticket.additional);
    setSummary(null);
    setWinningPage(1);
    setError(null);
  };

  const clearGeneratedTicketSelection = () => {
    setSelectedGeneratedRecordId('');
    setGeneratedTicketQuery('');
    setIsGeneratedPickerOpen(false);
    setActivePrefill(null);
    autoRunPrefillId.current = null;
    setSummary(null);
    setError(null);
  };

  const handleGeneratedTicketKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setIsGeneratedPickerOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setIsGeneratedPickerOpen(true);
      setActiveGeneratedTicketIndex(current => {
        const lastIndex = Math.max(0, filteredGeneratedTicketOptions.length - 1);
        return event.key === 'ArrowDown'
          ? Math.min(lastIndex, current + 1)
          : Math.max(0, current - 1);
      });
      return;
    }
    if (event.key === 'Enter' && isGeneratedPickerOpen) {
      const ticket = filteredGeneratedTicketOptions[activeGeneratedTicketIndex];
      if (ticket) {
        event.preventDefault();
        selectGeneratedTicket(ticket.recordId);
      }
    }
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
        ruleMode,
      });
      setSummary(next);
      setError(null);
    } catch (backtestError) {
      setSummary(null);
      setError(backtestError instanceof Error ? backtestError.message : '回测失败，请检查输入');
    }
  };

  useEffect(() => {
    if (!activePrefill || isFetchingResults || drawNodes.length === 0) return;
    if (autoRunPrefillId.current === activePrefill.requestId) return;
    if (!purchaseDate || lines.every(line => !line.front.trim() && !line.back.trim())) return;

    autoRunPrefillId.current = activePrefill.requestId;
    const timer = window.setTimeout(runBacktest, 0);
    return () => window.clearTimeout(timer);
  }, [activePrefill?.requestId, drawNodes.length, isFetchingResults, lines, purchaseDate]);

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
  const activePrefillStartsFromRecordDate = activePrefill?.startFromRecordDate !== false;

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

      {activePrefill && (
        <section className="mb-5 flex flex-col gap-3 rounded-lg border border-blue-500/20 bg-blue-500/7 px-4 py-3 sm:flex-row sm:items-center sm:justify-between" aria-live="polite">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-black text-blue-700 dark:text-blue-300">
              <span className="rounded-full bg-blue-500/12 px-2.5 py-1">生成记录回测</span>
              <span className="truncate">{activePrefill.label}</span>
            </div>
            <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
              已带入 {activePrefill.draws.length} 组生成号码{activePrefillStartsFromRecordDate ? ` · 从 ${activePrefill.purchaseDate} 起回放真实开奖` : ' · 回测起点可任意调整'}
              {summary ? ' · 回测已完成' : ' · 开奖数据就绪后自动计算'}
            </p>
          </div>
          <button className="toolbar-button shrink-0" onClick={resetDraft}>
            <RotateCcw className="h-3.5 w-3.5" />改为手动回测
          </button>
        </section>
      )}

      <main className="backtest-layout">
        <section className="glass-panel backtest-config-panel self-start rounded-lg p-4 sm:p-5" aria-label="自选回测条件">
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
              <span className="flex items-center gap-2"><CalendarRange className="h-4 w-4 text-blue-700" />首次购买日期</span>
              <BacktestDatePicker
                value={purchaseDate}
                minimum={dateBounds?.startDate}
                maximum={dateBounds?.endDate}
                onChange={value => { setPurchaseDate(value); setSummary(null); setError(null); }}
                disabled={!dateBounds}
              />
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {[
                  { label: '近1年', years: 1 },
                  { label: '近3年', years: 3 },
                  { label: '近5年', years: 5 },
                  { label: '全历史', years: 0 },
                ].map(preset => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      if (!dateBounds) return;
                      if (preset.years === 0) {
                        setPurchaseDate(dateBounds.startDate);
                      } else {
                        const end = new Date(dateBounds.endDate);
                        end.setFullYear(end.getFullYear() - preset.years);
                        const target = toCalendarDate(end.toISOString());
                        setPurchaseDate(target < dateBounds.startDate ? dateBounds.startDate : target);
                      }
                      setSummary(null);
                      setError(null);
                    }}
                    className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-raised)] px-2 py-0.5 text-xs font-bold text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-main)]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <small className="font-normal leading-4 text-[var(--text-subtle)]">
                {dateBounds
                  ? `可选 ${dateBounds.startDate} 至 ${dateBounds.endDate}；非开奖日从下一期开奖开始`
                  : '等待开奖数据'}
              </small>
            </div>

            <label className="grid gap-2 text-xs font-bold text-[var(--text-muted)]">
              <span>规则口径</span>
              <select className="settings-input" aria-label="规则口径" value={ruleMode} onChange={event => { setRuleMode(event.target.value as PrizeMode); setSummary(null); }}>
                <option value="historical">按历史当期规则</option>
                <option value="current_simulation">现行七奖级模拟</option>
              </select>
              <span className="flex items-center gap-2"><Trophy className="h-4 w-4 text-blue-700" />大奖口径</span>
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

          <div className="mt-4 rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-[120px] flex-1">
                <strong className="block text-sm text-[var(--text-main)]">投注方式</strong>
                <small className="mt-1 block text-xs text-[var(--text-subtle)]">追加每注 3 元，追加适用奖级按所选时期规则计算</small>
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

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-40">
              <h3 className="text-sm font-black text-[var(--text-main)]">购买号码</h3>
              <p className="mt-1 text-xs text-[var(--text-subtle)]">前区 5-35 个，后区 2-12 个；重复号码自动合并。</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                className="toolbar-button"
                onClick={() => setIsTicketEditorExpanded(current => !current)}
                aria-expanded={isTicketEditorExpanded}
                aria-controls="backtest-ticket-editor"
              >
                <ChevronDown className={`h-4 w-4 transition-transform ${isTicketEditorExpanded ? 'rotate-180' : ''}`} />
                {isTicketEditorExpanded ? '收起编辑' : `编辑 ${lines.length} 组`}
              </button>
              <button className="toolbar-button" onClick={addLine}><ListPlus className="h-4 w-4" />增加一组</button>
            </div>
          </div>

          <div className="backtest-generated-selector mt-3 rounded-lg border border-blue-500/20 bg-blue-500/6 p-3">
            <div className="flex items-start gap-3">
              <span className="backtest-generated-selector-icon"><TicketCheck className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1">
                <strong className="block text-xs font-black text-[var(--text-main)]">选择历史号码套票</strong>
                <p className="mt-1 text-xs leading-4 text-[var(--text-muted)]">带入整套号码与追加方式，保留当前回测日期。从记录日期回放可使用最近记录中的独立入口。</p>
              </div>
            </div>
            <div
              className="relative mt-3"
              onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsGeneratedPickerOpen(false);
              }}
            >
              <div className="backtest-ticket-search">
                <Search className="h-4 w-4" aria-hidden="true" />
                <input
                  value={generatedTicketQuery}
                  onChange={event => {
                    setGeneratedTicketQuery(event.target.value);
                    setActiveGeneratedTicketIndex(0);
                    setIsGeneratedPickerOpen(true);
                  }}
                  onFocus={() => setIsGeneratedPickerOpen(true)}
                  onKeyDown={handleGeneratedTicketKeyDown}
                  disabled={isFetchingHistory && generatedTicketOptions.length === 0}
                  placeholder={isFetchingHistory && generatedTicketOptions.length === 0
                    ? '正在加载历史号码记录…'
                    : generatedTicketOptions.length > 0 ? '搜索日期、时间、套票、来源或实购状态' : '暂无可用的历史号码套票'}
                  role="combobox"
                  aria-label="搜索并选择历史号码套票"
                  aria-expanded={isGeneratedPickerOpen}
                  aria-controls="generated-ticket-options"
                  aria-autocomplete="list"
                  aria-activedescendant={isGeneratedPickerOpen && filteredGeneratedTicketOptions.length > 0
                    ? `generated-ticket-option-${activeGeneratedTicketIndex}`
                    : undefined}
                />
                {generatedTicketQuery && (
                  <button type="button" onClick={clearGeneratedTicketSelection} aria-label="清除历史套票选择">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {isGeneratedPickerOpen && (
                <div id="generated-ticket-options" className="backtest-ticket-options custom-scrollbar" role="listbox" aria-label="历史号码套票搜索结果">
                  {filteredGeneratedTicketOptions.length > 0 ? filteredGeneratedTicketOptions.map((ticket, index) => (
                    <button
                      id={`generated-ticket-option-${index}`}
                      key={ticket.recordId}
                      type="button"
                      role="option"
                      aria-selected={ticket.recordId === selectedGeneratedRecordId}
                      className={`${ticket.recordId === selectedGeneratedRecordId ? 'is-selected' : ''} ${index === activeGeneratedTicketIndex ? 'is-active' : ''}`}
                      onMouseEnter={() => setActiveGeneratedTicketIndex(index)}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => selectGeneratedTicket(ticket.recordId)}
                    >
                      <strong>{ticket.label}</strong>
                      <span>{ticket.detail}</span>
                    </button>
                  )) : (
                    <p>没有匹配的历史套票；可更换关键词或继续手动输入。</p>
                  )}
                  {generatedTicketOptions.length > filteredGeneratedTicketOptions.length && (
                    <small>当前显示前 {filteredGeneratedTicketOptions.length} 条，共 {generatedTicketOptions.length} 条；输入时间或来源可继续缩小范围。</small>
                  )}
                </div>
              )}
            </div>
            {selectedGeneratedTicket && (
              <p className="mt-2 text-xs font-semibold text-blue-700 dark:text-blue-300">已选择：{selectedGeneratedTicket.label}</p>
            )}
          </div>

          {!isTicketEditorExpanded && (
            <div id="backtest-ticket-editor" className="backtest-ticket-compact-list mt-3 rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-3">
              {lines.slice(0, 3).map((line, index) => {
                let parsedFront: number[] = [];
                let parsedBack: number[] = [];
                try {
                  parsedFront = parseBacktestNumbers(line.front, 35);
                  parsedBack = parseBacktestNumbers(line.back, 12);
                } catch {}
                return (
                  <div key={line.id} className="backtest-ticket-compact-row">
                    <strong>第 {index + 1} 组</strong>
                    {parsedFront.length > 0 && parsedBack.length > 0 ? (
                      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
                        <PrizeBalls values={parsedFront} tone="front" />
                        <span className="text-xs font-bold text-[var(--text-disabled)]">+</span>
                        <PrizeBalls values={parsedBack} tone="back" />
                      </div>
                    ) : <span>号码待补充</span>}
                  </div>
                );
              })}
              {lines.length > 3 && <p>已收起其余 {lines.length - 3} 组；回测仍会使用全部 {lines.length} 组号码。</p>}
            </div>
          )}

          {isTicketEditorExpanded && <div id="backtest-ticket-editor" className="mt-3 grid max-h-[420px] gap-3 overflow-y-auto pr-1 custom-scrollbar">
            {lines.map((line, index) => {
              let parsedFront: number[] = [];
              let parsedBack: number[] = [];
              try {
                parsedFront = parseBacktestNumbers(line.front, 35);
                parsedBack = parseBacktestNumbers(line.back, 12);
              } catch {}
              return (
                <div key={line.id} className="backtest-ticket rounded-lg border border-[var(--border-card)] bg-[var(--surface-soft)] p-3">
                  <div className="mb-3 flex items-center justify-between">
                    <strong className="text-xs text-[var(--text-main)]">第 {index + 1} 组</strong>
                    <button
                      className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-500 disabled:opacity-30"
                      onClick={() => removeLine(line.id)}
                      disabled={lines.length === 1}
                      aria-label={`删除第 ${index + 1} 组`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <label className="grid gap-1.5 text-xs font-bold text-red-700">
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
                  <label className="mt-3 grid gap-1.5 text-xs font-bold text-blue-700">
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
          </div>}

          <div className="backtest-live-preview mt-4 rounded-lg p-3 text-xs">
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
            <div className="mt-3 rounded-xl border border-red-500/20 bg-red-500/8 px-3 py-2 text-xs font-bold text-red-700" role="alert">
              {error || dataError}
            </div>
          )}

          <button
            className="backtest-primary backtest-sticky-primary mt-4"
            onClick={runBacktest}
            disabled={drawNodes.length === 0 || isFetchingResults}
          >
            <Play className="h-4 w-4 fill-current" />开始历史回测<ArrowRight className="h-4 w-4" />
          </button>
        </section>

        <section className="min-w-0" aria-label="自选回测结果" aria-live="polite">
          {summary ? (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 ">
              <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-5 text-[var(--text-muted)]">{ruleMode === 'historical' ? '历史口径：按开奖期号适用规则及公告金额计算；缺失奖金保留待补齐，不计入已知金额。' : '模拟口径：使用现行七奖级规则，不代表历史真实结算；无可用浮动奖公告时金额待补齐。'} 均不含需核验参与资格的额外派奖。</p>
              <div className="grid overflow-hidden rounded-lg border border-[var(--border-card)] bg-[var(--surface-raised)]  sm:grid-cols-2 2xl:grid-cols-4">
                <SummaryCard icon={CalendarRange} label="回测购买" value={`${summary.testedPeriodCount} 期`} detail={`${summary.purchaseDate} 购买 · ${summary.startDrawTime} 第 ${summary.startDrawNum} 期起`} tone="blue" />
                <SummaryCard icon={WalletCards} label={activePrefill ? '理论投入' : '累计投入'} value={`¥ ${money.format(summary.totalCost)}`} detail={`每期 ${summary.standardLinesPerPeriod} 注 · ¥ ${money.format(summary.costPerPeriod)}`} tone="red" />
                <SummaryCard icon={CircleDollarSign} label={summary.unknownPrizeCount ? "已知奖金（未齐）" : "规则奖金"} value={`¥ ${money.format(summary.estimatedPrize)}`} detail={`${summary.winningPeriodCount} 期中奖 · ${summary.unknownPrizeCount} 注金额待补齐`} tone="green" />
                <SummaryCard icon={Target} label={activePrefill ? '理论净结果' : '历史净结果'} value={summary.unknownPrizeCount ? '金额待补齐' : `${summary.net >= 0 ? '+' : '-'}¥ ${money.format(Math.abs(summary.net))}`} detail={`中奖期占比 ${(summary.winRate * 100).toFixed(1)}%`} tone={summary.net >= 0 ? 'green' : 'amber'} />
              </div>

              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(260px,0.8fr)]">
                <div className="glass-panel min-w-0 rounded-lg p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-amber-500/12 text-amber-700"><Trophy className="h-5 w-5" /></span>
                    <div>
                      <h2 className="text-base font-black text-[var(--text-main)]">{activePrefill ? '生成号码的历史等待' : '大奖等待结果'}</h2>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">当前口径：{majorLabel}</p>
                    </div>
                  </div>
                  {summary.firstMajor ? (
                    <div className="mt-5 rounded-lg border border-amber-500/20 bg-amber-500/8 p-5">
                      <span className="text-xs font-bold text-amber-700 dark:text-amber-300">历史上首次达到口径</span>
                      <strong className="mt-2 block text-2xl font-black text-[var(--text-main)]">
                        第 {summary.firstMajor.purchaseNumber} 次购买
                      </strong>
                      <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">
                        {summary.firstMajor.drawNum} 期命中 {summary.firstMajor.prizeLevel} 等奖，等待 {summary.firstMajor.waitPeriods} 期，历时约 {summary.firstMajor.waitDays} 天。
                      </p>
                      <div className="mt-5 flex flex-col gap-3 rounded-lg border border-amber-500/15 bg-[var(--surface-raised)] p-4">
                        {/* 1. 当期官方开奖 */}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-card)]/50 pb-2.5">
                            <strong className="text-xs font-bold text-[var(--text-main)]">当期官方开奖</strong>
                            <span className="font-mono text-xs text-[var(--text-muted)]">
                              第 <strong className="text-[var(--text-main)]">{summary.firstMajor.drawNum}</strong> 期 · {summary.firstMajor.drawTime.split(' ')[0]}
                            </span>
                          </div>
                          <div className="mt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                            <PrizeBalls
                              values={summary.firstMajor.officialFront}
                              tone="front"
                              highlighted={summary.firstMajor.winningTicketLines.flatMap(line => line.frontHits)}
                            />
                            <span className="px-1 text-xs font-bold text-[var(--text-disabled)]">+</span>
                            <PrizeBalls
                              values={summary.firstMajor.officialBack}
                              tone="back"
                              highlighted={summary.firstMajor.winningTicketLines.flatMap(line => line.backHits)}
                            />
                          </div>
                          <p className="mt-2 text-xs text-[var(--text-subtle)]">金边实心高亮表示票面命中号码，未中号码自动弱化</p>
                        </div>

                        {/* 2. 票上中奖组合 */}
                        <div className="min-w-0 border-t border-[var(--border-card)]/50 pt-3">
                          <strong className="text-xs font-bold text-[var(--text-main)]">票上命中组合</strong>
                          <div className="mt-2.5 grid gap-2">
                            {summary.firstMajor.winningTicketLines.map(line => (
                              <div key={line.lineNumber} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-[var(--surface-soft)] px-3.5 py-2.5">
                                <div className="text-xs font-bold text-amber-700 dark:text-amber-300 shrink-0">第 {line.lineNumber} 组 · {line.prizeLevel} 等奖</div>
                                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                                  <PrizeBalls values={line.frontHits} tone="front" highlighted={line.frontHits} />
                                  <span className="px-1 text-xs font-bold text-[var(--text-disabled)]">+</span>
                                  <PrizeBalls values={line.backHits} tone="back" highlighted={line.backHits} />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-5 rounded-lg border border-dashed border-[var(--border-card)] bg-[var(--surface-soft)] p-5">
                      <strong className="block text-lg font-black text-[var(--text-main)]">历史区间内未命中大奖</strong>
                      <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">
                        从 {summary.purchaseDate} 起，于 {summary.startDrawTime} 第 {summary.startDrawNum} 期首次购入，连续回放到 {summary.endDrawNum} 期，共 {summary.testedPeriodCount} 次购买，仍未达到“{majorLabel}”口径。
                      </p>
                    </div>
                  )}
                  {summary.firstWin && (
                    <p className="mt-3 text-xs leading-5 text-[var(--text-muted)]">
                      首次任意奖出现在第 <strong className="text-[var(--text-main)]">{summary.firstWin.purchaseNumber}</strong> 次购买（第 {summary.firstWin.drawNum} 期），等待 {summary.firstWin.waitPeriods} 期。
                    </p>
                  )}

                  {/* 回测演变里程碑时间线 */}
                  <div className="mt-4 rounded-xl border border-[var(--border-card)] bg-[var(--surface-soft)] p-3.5">
                    <span className="text-xs font-bold text-[var(--text-muted)]">回测演变时间线</span>
                    <div className="mt-3 flex items-center justify-between gap-1 overflow-x-auto custom-scrollbar pb-1 text-xs">
                      {/* 起点 */}
                      <div className="flex flex-col items-center text-center shrink-0 min-w-[65px]">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-500/15 font-mono text-xs font-bold text-blue-700">起</span>
                        <span className="mt-1 font-mono text-xs font-bold text-[var(--text-main)]">{summary.purchaseDate.slice(5)}</span>
                        <span className="text-xs text-[var(--text-subtle)]">开始追投</span>
                      </div>
                      
                      <div className="h-[2px] flex-1 bg-[var(--border-card)] min-w-[16px]" />

                      {/* 首次任意中奖 */}
                      {summary.firstWin && (
                        <>
                          <div className="flex flex-col items-center text-center shrink-0 min-w-[75px]">
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/15 font-mono text-xs font-bold text-emerald-700">首奖</span>
                            <span className="mt-1 font-mono text-xs font-bold text-[var(--text-main)]">第 {summary.firstWin.waitPeriods} 期</span>
                            <span className="text-xs text-emerald-700">{summary.firstWin.drawNum} 期</span>
                          </div>
                          <div className="h-[2px] flex-1 bg-[var(--border-card)] min-w-[16px]" />
                        </>
                      )}

                      {/* 首次大奖 */}
                      {summary.firstMajor ? (
                        <div className="flex flex-col items-center text-center shrink-0 min-w-[80px]">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500/20 font-mono text-xs font-bold text-amber-700">大奖</span>
                          <span className="mt-1 font-mono text-xs font-bold text-amber-700">第 {summary.firstMajor.waitPeriods} 期</span>
                          <span className="text-xs text-amber-700">{summary.firstMajor.prizeLevel}等奖</span>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center text-center shrink-0 min-w-[75px] opacity-60">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface-raised)] text-xs text-[var(--text-disabled)]">未出</span>
                          <span className="mt-1 text-xs font-medium text-[var(--text-disabled)]">大奖未出</span>
                          <span className="text-xs text-[var(--text-disabled)]">&gt; {summary.testedPeriodCount} 期</span>
                        </div>
                      )}

                      <div className="h-[2px] flex-1 bg-[var(--border-card)] min-w-[16px]" />

                      {/* 最新期/终点 */}
                      <div className="flex flex-col items-center text-center shrink-0 min-w-[65px]">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface-raised)] font-mono text-xs font-bold text-[var(--text-muted)]">终</span>
                        <span className="mt-1 font-mono text-xs font-bold text-[var(--text-main)]">{summary.endDrawNum} 期</span>
                        <span className="text-xs text-[var(--text-subtle)]">共 {summary.testedPeriodCount} 期</span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex gap-2 rounded-xl bg-blue-500/7 p-3 text-xs leading-5 text-[var(--text-muted)]">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                    <span>覆盖规则：{summary.ruleIds.join("、")}。跨时期的同名奖级含义可能不同；等待时间仅描述历史样本，不代表未来中奖概率。</span>
                  </div>
                </div>

                <div className="glass-panel min-w-0 rounded-lg p-5">
                  <h2 className="text-base font-black text-[var(--text-main)]">奖级分布</h2>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">统计复式拆分后的中奖注数，按当期奖级归类</p>
                  <div className="mt-4 grid gap-2">
                    {Array.from({ length: ruleMode === 'historical' ? 9 : 7 }, (_, index) => index + 1).map(level => (
                      <div key={level} className="flex items-center justify-between rounded-xl bg-[var(--surface-soft)] px-3 py-2.5 text-xs">
                        <span className="font-bold text-[var(--text-muted)]">{level} 等奖</span>
                        <strong className={summary.levelCounts[level] ? 'text-[var(--text-main)]' : 'text-[var(--text-disabled)]'}>{summary.levelCounts[level] || 0} 注</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="glass-panel overflow-hidden rounded-lg">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-card)] p-5">
                  <div>
                    <h2 className="text-base font-bold text-[var(--text-main)]">中奖期明细</h2>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">按最新开奖倒序，共 {winningPagination.totalItems} 期，每页 50 期；高亮与微光表示票面命中号码，其余号码自动弱化</p>
                  </div>
                  <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-black text-emerald-700">{summary.winningPeriodCount} 期</span>
                </div>
                {winningOutcomes.length > 0 ? (
                  <>
                    <div className="max-h-[520px] overflow-auto custom-scrollbar">
                    <div className="grid min-w-[760px] grid-cols-[1fr_1fr_0.7fr_minmax(280px,2fr)_1fr] gap-3 border-b border-[var(--border-card)] bg-[var(--surface-soft)] px-5 py-3 text-xs font-black text-[var(--text-disabled)]">
                      <span>开奖期号</span><span>开奖日期</span><span>最高奖级</span><span>中奖注数 / 票面号码</span><span className="text-right">已知奖金</span>
                    </div>
                    {winningPagination.items.map(outcome => {
                      return (
                      <div key={outcome.drawNum} className="grid min-w-[760px] grid-cols-[1fr_1fr_0.7fr_minmax(280px,2fr)_1fr] gap-3 border-b border-[var(--border-card)] px-5 py-3 text-xs last:border-b-0">
                        <strong className="text-[var(--text-main)]">{outcome.drawNum} 期</strong>
                        <span className="text-[var(--text-muted)]">{outcome.drawTime.split(' ')[0]}</span>
                        <strong className="text-amber-700">{outcome.bestLevel} 等奖</strong>
                        <span className="flex min-w-0 flex-col gap-1.5">
                          <strong className="shrink-0 text-[var(--text-muted)]">{outcome.winningLines} 注</strong>
                          {outcome.winningTicketLines.map(line => (
                            <span key={`${outcome.drawNum}-ticket-${line.lineNumber}`} className="flex flex-wrap items-center gap-2">
                              <span className="shrink-0 text-xs font-black text-[var(--text-disabled)]">票面 {line.lineNumber}</span>
                              <CompactDrawNumbers
                                front={line.ticketFront}
                                back={line.ticketBack}
                                highlightedFront={line.frontHits}
                                highlightedBack={line.backHits}
                              />
                            </span>
                          ))}
                        </span>
                        <strong className="text-right text-emerald-700">{outcome.unknownPrizeCount ? `待补齐（已知 ¥ ${money.format(outcome.estimatedPrize)}）` : `¥ ${money.format(outcome.estimatedPrize)}`}</strong>
                      </div>
                      );
                    })}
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
            <div className="glass-panel backtest-empty rounded-lg px-5 py-6 sm:px-7">
              <div className="backtest-empty-intro">
              <span className="flex h-14 w-14 items-center justify-center rounded-lg border border-blue-500/20 bg-blue-500/8 text-blue-700">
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
