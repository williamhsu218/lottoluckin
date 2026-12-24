import { COVERAGE_OBJECTIVES, type CoverageObjective } from '../../../shared/coverage-core';
export function CoverageObjectiveSelector({ selected, onSelect }: { selected: CoverageObjective; onSelect: (o: CoverageObjective) => void }) {
  return <div className="config-field">
    <label htmlFor="coverage-objective">覆盖目标</label>
    <select id="coverage-objective" value={selected} onChange={e => onSelect(e.target.value as CoverageObjective)}>
      {COVERAGE_OBJECTIVES.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
    <p>{COVERAGE_OBJECTIVES.find(o => o.id === selected)?.description}</p>
    <p>复式展开后零重复；历史开奖不参与下一期概率加权。</p>
  </div>;
}
