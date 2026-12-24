import React from 'react';
import { Copy, RefreshCw, TicketPlus } from 'lucide-react';
import { getPackagePurchaseOptions, getPackageStandardLineCount, type LottoResult, type PurchaseOption } from '../../shared/lottery';
import { RecentHistoryPanel } from '../history/RecentHistoryPanel';
import type { HistoryRecord } from '../history/hooks/useDrawHistory';
import { ModeSelector } from './components/ModeSelector';
import { PackageSelector } from './components/PackageSelector';
import { TicketLineCard } from './components/TicketLineCard';
import { CoverageObjectiveSelector } from './components/CoverageObjectiveSelector';
import ProbabilityReceipt from './components/ProbabilityReceipt';
import { sourceLabels, type useGenerator } from './hooks/useGenerator';
export interface WorkbenchPageProps {
  generator: ReturnType<typeof useGenerator>;
  history: HistoryRecord[];
  lotteryResults: LottoResult[];
  isFetchingResults: boolean;
  localDataReady: boolean;
  dataError: string | null;
  expandedHistoryIds: Set<string>;
  showMetricsBadge: boolean;
  copyFormatDetail: boolean;
  onRefreshDraws: () => void;
  onGenerate: () => void;
  onShowCustomPurchase: () => void;
  onNavigate: (page: 'workbench' | 'history' | 'backtest' | 'trends' | 'settings') => void;
  onToggleExpand: (id: string, e?: React.MouseEvent) => void;
  onDeleteRecord: (id: string) => void;
  onTogglePurchased: (id: string, currentStatus: boolean, purchaseOption?: any) => void;
  onBacktestGenerated: (record: HistoryRecord) => void;
  getBacktestAvailability: (record: HistoryRecord) => any;
  onMarkPurchased: (id: string, option: PurchaseOption) => Promise<void>;
}

export const WorkbenchPage: React.FC<WorkbenchPageProps> = ({ generator, history, lotteryResults, isFetchingResults,
  localDataReady, dataError, expandedHistoryIds, showMetricsBadge, copyFormatDetail, onRefreshDraws, onGenerate,
  onShowCustomPurchase, onNavigate, onToggleExpand, onDeleteRecord, onTogglePurchased, onBacktestGenerated,
  getBacktestAvailability, onMarkPurchased }) => {
  const { currentDraws, currentTicket, currentSource, currentSourceDetail, isAnimating, phase, lockedLines,
    copiedTicket, mode, setMode, objective, setObjective, pkg, setPkg, toggleLockLine, rerollLine, copyFormattedTicket } = generator;
  const [purchaseSaving, setPurchaseSaving] = React.useState(false);
  const [configOpen, setConfigOpen] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  const [copyError, setCopyError] = React.useState(false);
  const title = React.useRef<HTMLHeadingElement>(null);
  const lastReveal = React.useRef(generator.revealRequest);
  React.useEffect(() => {
    if (lastReveal.current === generator.revealRequest) return;
    lastReveal.current = generator.revealRequest;
    setConfigOpen(false); setShowAll(false);
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true });
      title.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
    });
  }, [generator.revealRequest]);
  const latest = lotteryResults[0];
  const activePkg = generator.currentPackage || pkg;
  const activeRecord = history.find(r => r.id === generator.currentRecordId);
  let activePurchase: { packageName: string; price: number } | undefined;
  if (activeRecord?.purchased) { try {
    const m = JSON.parse(activeRecord.excluded);
    if (typeof m.price === 'number' && typeof m.pkg === 'string') activePurchase = { packageName: m.pkg, price: m.price };
  } catch { /* legacy metadata */ } }
  const actionLabel = phase === 'generating' ? '正在生成…' : phase === 'recalculating' ? '正在计算回执…' : phase === 'saving' ? '正在保存…' : '生成并保存';
  const visible = showAll ? currentDraws : currentDraws.slice(0, 3);
  return <div className="workbench-page">
    <header className="page-toolbar workbench-toolbar">
      <div><h1>推演工作台</h1><p>每注中奖概率相同；联合覆盖减少注间重叠，期望回报不变。</p></div>
      <div className="page-toolbar-actions">
        {latest && <div className="workbench-latest-draw">
          <span className="workbench-latest-label">最新第 <strong>{latest.lotteryDrawNum}</strong> 期</span>
          <span className="workbench-latest-balls">{latest.lotteryDrawResult.split(' ').map((n, i) => <span key={i} className={`${i < 5 ? 'ball-front' : 'ball-back'} ticket-ball`}>{n}</span>)}</span>
        </div>}
        <button className="toolbar-button" onClick={onRefreshDraws} disabled={isFetchingResults}><RefreshCw className={isFetchingResults ? 'animate-spin' : ''} />{isFetchingResults ? '更新中' : '刷新开奖'}</button>
      </div>
    </header>
    <main className="workbench-layout">
      <section className="workbench-config glass-panel" aria-label="生成配置">
        <div className="config-summary"><div><h2>生成配置</h2><p>{pkg.name} · {mode === 'stats' ? '联合覆盖' : mode === 'random' ? '随机漫步' : '易经理数'}</p></div>
          <button className="toolbar-button config-toggle" aria-expanded={configOpen} aria-controls="generation-config" onClick={() => setConfigOpen(!configOpen)}>{configOpen ? '收起配置' : '调整配置'}</button></div>
        <div id="generation-config" className={`config-body${configOpen ? ' is-open' : ''}`}>
          <fieldset disabled={isAnimating || purchaseSaving} className="config-inputs">
            <PackageSelector selectedPackage={pkg} onSelectPackage={setPkg} />
            <ModeSelector selectedMode={mode} onSelectMode={setMode} hasLatestResult={!!latest} onViewTrends={() => onNavigate('trends')} />
            {mode === 'stats' && <CoverageObjectiveSelector selected={objective} onSelect={setObjective} />}
          </fieldset>
        </div>
        <div className="generation-actions">
          <button className="primary-action" onClick={onGenerate} disabled={isAnimating || purchaseSaving || !localDataReady}>{actionLabel}{!isAnimating && lockedLines.size > 0 ? ` · 保留 ${lockedLines.size} 组` : ''}</button>
          <button className="toolbar-button" onClick={onShowCustomPurchase} disabled={!localDataReady || isAnimating} aria-label="自选号码并存为已购"><TicketPlus />自选号码 · 存为已购</button>
        </div>
      </section>
      <section className="workbench-ticket glass-panel" aria-label="推演结果">
        <div className="ticket-heading"><div><h2 ref={title} tabIndex={-1}>本期票面</h2><p>{activePurchase?.packageName || currentTicket?.pkg.name || pkg.name} · {currentDraws.length ? `${currentDraws.length} 组 / ${getPackageStandardLineCount(activePkg)} 注` : '等待生成'}</p></div>
          {currentDraws.length > 0 && <button className="toolbar-button" disabled={isAnimating || purchaseSaving} onClick={async () => setCopyError(!await copyFormattedTicket(copyFormatDetail, activePurchase))}><Copy />{copiedTicket ? '已复制票面' : '复制票面'}</button>}</div>
        <p className="ticket-save-status" role="status">{isAnimating ? `${actionLabel}${currentTicket ? '当前保留上一张已保存票面。' : ''}` : currentTicket ? `已保存 · 版本 ${currentTicket.revision}${activeRecord?.purchased ? ' · 已实购' : ' · 未标记实购'}` : '生成成功并保存后，号码会显示在这里。'}</p>
        {currentTicket?.parentRecordId && <p className="ticket-version-link">上一版本记录 {currentTicket.parentRecordId.slice(0, 8)} · <button className="text-action" onClick={() => onNavigate('history')}>查看号码记录</button></p>}
        {copyError && <p role="alert">复制未完成，请重试或手动选择号码复制。</p>}
        {currentSource && <p className="ticket-source" title={currentSourceDetail || undefined}>{sourceLabels[currentSource]}{currentTicket?.generation?.targetDrawNum ? ` · 目标第 ${currentTicket.generation.targetDrawNum} 期` : ''}</p>}
        {currentDraws.length ? <>
          <div className="ticket-lines">{visible.map((draw, i) => <TicketLineCard key={`${i}-${draw.front.join('-')}`} index={i} draw={draw} isLocked={lockedLines.has(i)} showMetrics={showMetricsBadge} onToggleLock={toggleLockLine} onReroll={rerollLine} disabled={isAnimating || purchaseSaving} />)}</div>
          {currentDraws.length > 3 && <button className="text-action ticket-expand" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? '收起号码' : `查看其余 ${currentDraws.length - 3} 组号码`}</button>}
          <ProbabilityReceipt generation={currentTicket?.generation} poolBalance={latest?.poolBalanceAfterdraw} busy={isAnimating || purchaseSaving} onRecalculate={generator.recalculateReceipt} />
          {activeRecord && !activeRecord.purchased && <div className="ticket-purchase-actions"><span>已实际购买后，再标记实购：</span><div>{getPackagePurchaseOptions(activePkg).map(o => <button key={o.id} className="toolbar-button" disabled={purchaseSaving || isAnimating} onClick={async () => {
            if (!generator.currentRecordId || purchaseSaving) return;
            setPurchaseSaving(true); try { await onMarkPurchased(generator.currentRecordId, o); } finally { setPurchaseSaving(false); }
          }}>{purchaseSaving ? '保存中…' : `${o.label} ¥${o.price}`}</button>)}</div></div>}
        </> : <div className="ticket-empty"><h3>生成这期的第一张票面</h3><p>选择预算与选号方式，点击“生成并保存”。已保存票面可复制、锁定、换注，并独立标记实购。</p><button className="text-action" onClick={() => onNavigate('history')}>查看已保存的号码记录</button></div>}
      </section>
      <RecentHistoryPanel history={history} dataError={dataError} expandedHistoryIds={expandedHistoryIds} onOpenHistory={() => onNavigate('history')} onToggleExpand={onToggleExpand} onDeleteRecord={onDeleteRecord} onTogglePurchased={onTogglePurchased} onBacktestGenerated={onBacktestGenerated} getBacktestAvailability={getBacktestAvailability} />
    </main>
  </div>;
};
export default WorkbenchPage;
