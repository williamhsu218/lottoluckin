import { useId } from 'react';
import type { CoverageDiagnostics } from '../../../shared/coverage-core';
import type { GenerationContext } from '../../../shared/ticket';
import { expectedTicketReturn } from '../../../shared/expected-return';
const percent = (n: number, digits = 2) => `${(n * 100).toFixed(digits)}%`;
export default function ProbabilityReceipt({ generation, onRecalculate, busy = false, poolBalance, archived = false }: {
  generation?: GenerationContext; onRecalculate?: () => void; busy?: boolean; poolBalance?: string; archived?: boolean;
}) {
  const id = useId();
  const coverage = generation?.diagnostics?.coverage as CoverageDiagnostics | undefined;
  const invalidated = generation?.diagnostics?.probabilityReceiptInvalidated === true;
  const p = invalidated ? undefined : coverage?.probability;
  if (invalidated) return <section className="receipt-panel" aria-label="回执待重算">
    <h3>号码已修改 · 回执待重算</h3>
    <p>原回执不适用于当前票面。原号码与回执仍保留在上一版本中。</p>
    {onRecalculate && <button className="toolbar-button" disabled={busy} onClick={onRecalculate}>{busy ? '处理中…' : '重算并保存新版本'}</button>}
    {Boolean(generation?.diagnostics?.parentRecordId) && <p>上一记录：{String(generation?.diagnostics?.parentRecordId)}</p>}
  </section>;
  if (!p || !coverage) return <p className="receipt-unavailable">此记录没有已归档的概率回执。</p>;
  const exact = p.anyPrizeMethod === 'exact';
  const expected = archived ? undefined : expectedTicketReturn(coverage.standardLineCount, poolBalance);
  return <section className="receipt-panel" aria-label="本次号码概率回执">
    <div className="receipt-summary">
      <div><h3>本票至少一奖 <strong>{percent(p.ticketAnyPrizeEstimate)}</strong></h3>
        <p>{exact ? '组合精确值' : '固定样本估算'} · 含最低奖，不等于盈利概率</p></div>
      <small>第 {generation?.targetDrawNum || '—'} 期 · 新增唯一 {coverage.newStandardLineCount} / {coverage.standardLineCount} 注</small>
    </div>
    <details className="receipt-details">
      <summary aria-controls={id}>奖级、已购池与计算详情</summary>
      <div id={id}>
        <dl>
          <div><dt>本票三等奖以上 · 精确</dt><dd>{percent(p.ticketMajorPrizeProbability, 4)}</dd></div>
          <div><dt>至少两注中奖 · 估算</dt><dd>{percent(p.ticketMultiAnyPrizeEstimate)}</dd></div>
          <div><dt>新增一等奖覆盖 · 精确</dt><dd>{p.marginalFirstPrizeProbability > 0 ? `约 1 / ${Math.round(1 / p.marginalFirstPrizeProbability).toLocaleString('zh-CN')}` : '0'}</dd></div>
          <div><dt>同期开奖已购池</dt><dd>{coverage.excludedStandardLineCount} 注 · 重复 {coverage.externalDuplicateLineCount}</dd></div>
        </dl>
        {expected && <p>投入 ¥{expected.cost}；三至七等奖长期平均回收 ¥{expected.fixedTierReturn.toFixed(2)}。不含浮动一、二等奖；奖池{expected.poolTier === 'high' ? '≥8亿' : expected.poolTier === 'normal' ? '<8亿' : '未知，按<8亿档'}。期望只由注数决定，与选号方式和覆盖目标无关。</p>}
        <p>{exact ? '任意奖、一至三等奖和一等奖' : '一至三等奖和一等奖'}按 {p.totalOutcomeCount.toLocaleString('zh-CN')} 种均匀开奖组合精确计算；{exact ? '至少两注中奖' : '任意奖与至少两注中奖'}使用 {p.simulationSampleSize.toLocaleString('zh-CN')} 个固定均匀样本估算。追加只改变奖金，不改变命中概率。</p>
        <p>目标日期 {generation?.targetDrawDate || '未归档'} · 方法 {generation?.strategyVersion || '旧版未归档'}{archived ? ' · 已归档回执，已购池按生成时点' : ''}</p>
      </div>
    </details>
  </section>;
}
