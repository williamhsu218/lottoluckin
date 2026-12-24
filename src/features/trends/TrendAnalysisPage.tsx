import { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, Dices, Info, Medal, RefreshCw, TrendingUp } from 'lucide-react';
import type { LottoResult } from '../../shared/lottery';
import type { HistoricalPrizeNumberFrequency, HistoricalPrizeTrendSummary } from '../../shared/historical-prize-trend';

interface TrendDatum {
  num: string;
  frontFreq: number;
  backFreq: number | null;
}

interface TrendAnalysisPageProps {
  trendData: TrendDatum[];
  lotteryResults: LottoResult[];
  isFetchingResults: boolean;
  dataError?: string | null;
  historicalPrizeSummary: HistoricalPrizeTrendSummary;
  onLoadDrawResults: () => void;
}

function HeatmapMatrix({ trendData }: { trendData: TrendDatum[] }) {
  const frontFreqs = trendData.map(d => d.frontFreq);
  const avgFront = frontFreqs.reduce((a, b) => a + b, 0) / (frontFreqs.length || 1);

  const backItems = trendData.slice(0, 12).map(d => d.backFreq || 0);
  const avgBack = backItems.reduce((a, b) => a + b, 0) / (backItems.length || 1);

  return (
    <section className="glass-panel rounded-lg p-5" aria-label="热温冷分布矩阵">
      <div className="flex flex-col gap-2 border-b border-[var(--border-card)] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--text-main)]">
            <span className="flex h-5 items-center justify-center rounded-md bg-red-500/10 px-1.5 font-mono text-xs font-bold text-red-700 dark:text-red-400">热温冷</span>
            号码热度矩阵
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">基于当前样本均值自动分组：高频（高出均值25%） · 均值附近 · 低频（低于均值25%）</p>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="flex items-center gap-1.5 font-medium text-red-700 dark:text-red-400"><span className="h-2.5 w-2.5 rounded-full bg-red-500 " /> 热号</span>
          <span className="flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400"><span className="h-2.5 w-2.5 rounded-full bg-amber-500 " /> 温号</span>
          <span className="flex items-center gap-1.5 font-medium text-sky-700 dark:text-sky-400"><span className="h-2.5 w-2.5 rounded-full bg-sky-500 " /> 冷号</span>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {/* 前区 35 球 */}
        <div>
          <span className="text-xs font-bold text-red-700 dark:text-red-400">前区号码 (01–35)</span>
          <div className="mt-2 grid grid-cols-5 gap-1.5 sm:grid-cols-7 md:grid-cols-10 lg:grid-cols-12 xl:grid-cols-[repeat(18,minmax(0,1fr))]">
            {trendData.map(item => {
              const freq = item.frontFreq;
              const isHot = freq >= avgFront * 1.25 && freq > 0;
              const isCold = freq < avgFront * 0.75;
              return (
                <div
                  key={item.num}
                  className={`flex flex-col items-center justify-center rounded-xl border p-2 transition-all hover:scale-105 ${
                    isHot
                      ? 'border-red-500/30 bg-red-500/12 text-red-700 dark:text-red-300  '
                      : isCold
                        ? 'border-sky-500/25 bg-sky-500/8 text-sky-700 dark:text-sky-300'
                        : 'border-[var(--border-card)] bg-[var(--surface-soft)] text-[var(--text-main)]'
                  }`}
                >
                  <span className="font-mono text-xs font-bold">{item.num}</span>
                  <span className="mt-0.5 font-mono text-xs text-[var(--text-muted)]">{freq}次</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 后区 12 球 */}
        <div>
          <span className="text-xs font-bold text-blue-700 dark:text-blue-400">后区号码 (01–12)</span>
          <div className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6 md:grid-cols-12">
            {trendData.slice(0, 12).map(item => {
              const freq = item.backFreq || 0;
              const isHot = freq >= avgBack * 1.25 && freq > 0;
              const isCold = freq < avgBack * 0.75;
              return (
                <div
                  key={`back-${item.num}`}
                  className={`flex flex-col items-center justify-center rounded-xl border p-2 transition-all hover:scale-105 ${
                    isHot
                      ? 'border-blue-500/30 bg-blue-500/12 text-blue-700 dark:text-blue-300  '
                      : isCold
                        ? 'border-sky-500/25 bg-sky-500/8 text-sky-700 dark:text-sky-300'
                        : 'border-[var(--border-card)] bg-[var(--surface-soft)] text-[var(--text-main)]'
                  }`}
                >
                  <span className="font-mono text-xs font-bold">{item.num}</span>
                  <span className="mt-0.5 font-mono text-xs text-[var(--text-muted)]">{freq}次</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function prizeLevelLabel(prizeLevelCounts: Record<number, number>) {
  return Object.entries(prizeLevelCounts)
    .sort(([left], [right]) => Number(left) - Number(right))
    .map(([level, count]) => `${level}等×${count}`)
    .join('、');
}

function PrizeNumberTable({
  title,
  tone,
  items,
}: {
  title: string;
  tone: 'front' | 'back';
  items: HistoricalPrizeNumberFrequency[];
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-[var(--border-card)] bg-[var(--bg-main)]" aria-label={title}>
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-card)] bg-[var(--bg-hover)] px-4 py-3">
        <h3 className={`flex items-center gap-2 text-sm font-black ${tone === 'front' ? 'text-red-700' : 'text-blue-700'}`}>
          <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${tone === 'front' ? 'bg-red-500/10' : 'bg-blue-500/10'}`}>
            <Medal className="h-4 w-4" />
          </span>
          {title}
        </h3>
        <span className="text-xs text-[var(--text-subtle)]">按命中次数排序</span>
      </div>
      {items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[430px] text-center text-xs">
            <thead className="bg-[var(--bg-main)] text-[var(--text-subtle)]">
              <tr>
                <th className="px-2 py-2.5 font-medium">排名</th>
                <th className="px-2 py-2.5 font-medium">号码</th>
                <th className="px-2 py-2.5 font-medium">命中次数</th>
                <th className="px-2 py-2.5 font-medium">命中期数</th>
                <th className="px-2 py-2.5 text-left font-medium">奖级</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              {items.map((item, index) => (
                <tr key={item.number} className="transition-colors hover:bg-[var(--bg-hover)]">
                  <td className="px-2 py-2 text-[var(--text-subtle)]">{index + 1}</td>
                  <td className={`px-2 py-2 font-black ${tone === 'front' ? 'text-red-700' : 'text-blue-700'}`}>{String(item.number).padStart(2, '0')}</td>
                  <td className="px-2 py-2 font-black text-[var(--text-main)]">{item.hitCount}</td>
                  <td className="px-2 py-2 text-[var(--text-muted)]">{item.periodCount}</td>
                  <td className="px-2 py-2 text-left text-xs text-[var(--text-muted)]">{prizeLevelLabel(item.prizeLevelCounts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="px-4 py-8 text-center text-xs leading-5 text-[var(--text-muted)]">生成日期后暂未命中一至四等奖。</div>
      )}
    </section>
  );
}

function SummaryCard({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <div className="rounded-lg border border-[var(--border-card)] bg-[var(--surface-raised)] px-4 py-3">
      <small className="block text-xs text-[var(--text-subtle)]">{label}</small>
      <strong className="mt-1 block text-2xl font-black text-[var(--text-main)]">{value}</strong>
      <span className="mt-1 block text-xs leading-4 text-[var(--text-muted)]">{detail}</span>
    </div>
  );
}

export default function TrendAnalysisPage({
  trendData,
  lotteryResults,
  isFetchingResults,
  dataError,
  historicalPrizeSummary,
  onLoadDrawResults,
}: TrendAnalysisPageProps) {
  const hasDrawData = lotteryResults.length > 0;
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [region, setRegion] = useState<'front' | 'back'>('front');
  const [sort, setSort] = useState<'number' | 'frequency'>('frequency');
  const [showAll, setShowAll] = useState(false);
  const frequencies = useMemo(() => trendData.filter(d => region === 'front' || d.backFreq != null)
    .map(d => ({ number: d.num, count: region === 'front' ? d.frontFreq : d.backFreq! }))
    .sort((a, b) => sort === 'frequency' ? b.count - a.count || a.number.localeCompare(b.number) : a.number.localeCompare(b.number)), [trendData, region, sort]);
  const maxFrequency = Math.max(1, ...frequencies.map(d => d.count));
  const visibleFrequencies = showAll ? frequencies : frequencies.slice(0, 8);

  return (
    <main className="trend-analysis-page">
      <header className="page-toolbar">
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-bold text-sky-700 dark:text-sky-300">
            <TrendingUp className="h-4 w-4" />数据洞察
          </div>
          <h1>走势分析</h1>
          <p>查看近期开奖频率与生成记录的历史回放；奖级按开奖当期规则计算。</p>
        </div>
        <div className="page-toolbar-actions">
          <span className="workbench-latest">
            {hasDrawData ? `已加载最近 ${lotteryResults.length} 期官方开奖` : '等待开奖数据'}
          </span>
          <button className="toolbar-button" onClick={onLoadDrawResults} disabled={isFetchingResults}>
            <RefreshCw className={`h-4 w-4 ${isFetchingResults ? 'animate-spin' : ''}`} />
            {isFetchingResults ? '更新中' : '刷新数据'}
          </button>
        </div>
      </header>

      {dataError ? (
        <section className="glass-panel rounded-lg p-6 text-sm" role="alert">
          <p>{dataError}</p>
          <button className="toolbar-button mt-3" onClick={onLoadDrawResults}>重新加载完整数据</button>
        </section>
      ) : isFetchingResults ? (
        <section className="glass-panel flex min-h-[420px] items-center justify-center rounded-lg" aria-label="走势分析加载中">
          <div className="flex flex-col items-center gap-3 text-center text-[var(--text-muted)]">
            <Dices className="h-9 w-9 animate-spin text-sky-700" />
            <p className="text-sm">正在加载开奖与历史生成数据…</p>
          </div>
        </section>
      ) : !hasDrawData ? (
        <section className="glass-panel flex min-h-[420px] flex-col items-center justify-center rounded-lg px-6 text-center" aria-label="暂无走势数据">
          <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-[var(--border-card)] bg-[var(--surface-raised)] text-sky-700">
            <BarChart3 className="h-8 w-8" />
          </div>
          <h2 className="mt-4 text-lg font-black text-[var(--text-main)]">暂未加载开奖数据</h2>
          <p className="mt-2 max-w-[420px] text-sm leading-6 text-[var(--text-muted)]">加载官方开奖数据后，这里会展示近期频率和历史生成号码大奖汇总。</p>
          <button onClick={onLoadDrawResults} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg bg-sky-600 px-5 text-sm font-black text-white   transition-colors hover:bg-sky-700">
            <RefreshCw className="h-4 w-4" />加载数据
          </button>
        </section>
      ) : (
        <div className="grid grid-cols-1 min-w-0 gap-5">
          <section className="glass-panel rounded-lg p-4 sm:p-5" aria-label="近期号码频率">
            <h2 className="text-lg font-semibold">近期号码频率</h2>
            <p className="frequency-scope">{lotteryResults.length} 期官方样本 · 截止第 {lotteryResults[0]?.lotteryDrawNum} 期 · {lotteryResults[0]?.lotteryDrawTime.slice(0, 10)}</p>
            <div className="frequency-controls">
              <div role="group" aria-label="频次区域">
                <button aria-pressed={region === 'front'} onClick={() => { setRegion('front'); setShowAll(false); }}>前区 01–35</button>
                <button aria-pressed={region === 'back'} onClick={() => { setRegion('back'); setShowAll(false); }}>后区 01–12</button>
              </div>
              <label className="frequency-sort">排序 <select aria-label="频次排序" value={sort} onChange={e => setSort(e.target.value as 'number' | 'frequency')}><option value="frequency">按频次</option><option value="number">按编号</option></select></label>
            </div>
            <div className={`frequency-bars${region === 'back' ? ' is-back' : ''}`} aria-label={`${region === 'front' ? '前区' : '后区'}频次列表`}>
              {visibleFrequencies.map(d => <div className="frequency-row" key={d.number} data-number={d.number} data-frequency={d.count}>
                <span>{d.number}</span><span className="frequency-track" aria-hidden="true"><span style={{ width: `${d.count / maxFrequency * 100}%` }} /></span><span>{d.count} 次</span>
              </div>)}
            </div>
            <button className="text-action" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? '收起为前 8 个' : `查看全部 ${frequencies.length} 个号码`}</button>
            <p className="frequency-scope">条长以当前区域最高频次 {maxFrequency} 次为尺度；统计包含 0 次号码。历史频次不代表下一期出现概率。</p>
          </section>
          <details className="glass-panel rounded-lg p-4 sm:p-5">
            <summary className="text-action">完整矩阵与频次明细</summary>
            <button className="toolbar-button" aria-expanded={showHeatmap} onClick={() => setShowHeatmap(!showHeatmap)}>{showHeatmap ? '收起完整矩阵' : '展开完整矩阵'}</button>
            {showHeatmap && <HeatmapMatrix trendData={trendData} />}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm"><thead><tr><th className="text-left">号码</th><th className="text-right">前区次数</th><th className="text-right">后区次数</th></tr></thead>
                <tbody>{trendData.map(d => <tr key={d.num}><td>{d.num}</td><td className="text-right">{d.frontFreq}</td><td className="text-right">{d.backFreq == null ? '—' : d.backFreq}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
          <section className="glass-panel rounded-lg p-4 sm:p-5" aria-label="历史生成号码大奖汇总">
            <h2 className="text-lg font-semibold">历史生成号码 · 大奖回放</h2>
            <p className="frequency-scope">生成日期之后，按开奖当期规则回放一至四等奖。自选录入不纳入统计；这与上方近期频次的样本范围不同。</p>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <SummaryCard label="生成批次" value={historicalPrizeSummary.generatedRecordCount} detail="排除自选录入" />
              <SummaryCard label="中奖批次" value={historicalPrizeSummary.winningRecordCount} detail="至少命中一次" />
              <SummaryCard label="中奖期数" value={historicalPrizeSummary.winningPeriodCount} detail="按生成批次计" />
              <SummaryCard label="中奖组合" value={historicalPrizeSummary.winningGroupCount} detail="只计一至四等奖" />
            </div>
            <p className="frequency-scope">累计回放 {historicalPrizeSummary.testedDrawCount} 期；跨时期同名奖级含义可能不同。</p>
          </section>

          <section className="glass-panel rounded-lg p-4 sm:p-5 lg:p-6" aria-label="历史生成号码大奖数字明细">
            <div className="border-b border-[var(--border-card)] pb-4">
              <h2 className="flex items-center gap-2 text-lg font-black text-[var(--text-main)]"><Medal className="h-5 w-5 text-amber-700" />历史生成号码 · 大奖数字明细</h2>
              <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">只统计生成日期之后，票面命中一至四等奖的前后区号码；自选录入不纳入生成号码分析。</p>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <PrizeNumberTable title="前区大奖命中数字" tone="front" items={historicalPrizeSummary.front} />
              <PrizeNumberTable title="后区大奖命中数字" tone="back" items={historicalPrizeSummary.back} />
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
