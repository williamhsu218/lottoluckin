import type { GenMode } from '../../../shared/lottery';
const modes = [
  { id: 'stats', title: '联合覆盖', description: '减少注间重叠 · 期望回报不变' },
  { id: 'random', title: '随机漫步', description: '独立均匀随机' },
  { id: 'iching', title: '易经理数', description: '起卦定种子 · 均匀随机选号' },
] as const;
export function ModeSelector({ selectedMode, onSelectMode, hasLatestResult, onViewTrends }: {
  selectedMode: GenMode; onSelectMode: (m: GenMode) => void; hasLatestResult: boolean; onViewTrends: () => void;
}) {
  return <fieldset className="config-modes"><legend>选号方式</legend>
    {modes.map(m => <label key={m.id}><input type="radio" name="generation-mode" value={m.id} checked={selectedMode === m.id} onChange={() => onSelectMode(m.id)} /><span><strong>{m.title}</strong><small>{m.description}</small></span></label>)}
    {hasLatestResult && <button className="text-action" onClick={onViewTrends}>查看历史走势</button>}
  </fieldset>;
}
