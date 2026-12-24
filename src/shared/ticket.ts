import { formatNumber, getPackageStandardLineCount, type DrawSet, type GenMode, type PackageDef } from './lottery';
import { getDrawLineCount, MAX_CUSTOM_STANDARD_LINES } from './custom-purchase';
import type { CoverageObjective } from './coverage-core';

// custom_llm / gemini / local_fallback 仅用于显示 2.4.0 之前的历史记录，当前不再生成。
export type GenerationSource = 'random_local' | 'weighted_local' | 'iching_local' | 'local_fallback' | 'custom_llm' | 'gemini' | 'coverage_engine' | 'manual_entry';
export type GenerationContext = {
  strategyVersion?: string; historyCutoffDrawNum?: string; historySampleSize?: number;
  targetDrawNum?: string; targetDrawDate?: string; objective?: CoverageObjective;
  diagnostics?: Record<string, unknown>;
};
export type TicketDraft = {
  draws: DrawSet[]; pkg: PackageDef; mode: GenMode; source: GenerationSource;
  sourceDetail: string | null; revision: number; parentRecordId?: string; generation?: GenerationContext;
};
export type SavedTicket = TicketDraft & { recordId: string; createdAt: string };
export type NewHistoryRecord = { id?: string; front: string; back: string; excluded: string; purchased: boolean; generation?: GenerationContext };

export function validateTicketDraws(value: unknown): DrawSet[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 5000) throw new Error('票面号码组数无效');
  const draws = value.map(draw => {
    const numbers = (values: unknown, min: number, max: number) => {
      if (!Array.isArray(values) || values.length < min || values.length > max
        || values.some(n => !Number.isInteger(n) || n < 1 || n > max) || new Set(values).size !== values.length) throw new Error('票面号码范围或数量无效');
      return [...values].sort((a, b) => a - b) as number[];
    };
    return { front: numbers(draw?.front, 5, 35), back: numbers(draw?.back, 2, 12) };
  });
  if (draws.reduce((n, d) => n + getDrawLineCount(d), 0) > MAX_CUSTOM_STANDARD_LINES) throw new Error('票面超过 5000 注上限');
  return draws;
}

export function applyLockedDraws(generated: DrawSet[], previous: SavedTicket | null, pkg: PackageDef, locked: Set<number>): DrawSet[] {
  return generated.map((draw, i) => previous?.pkg.id === pkg.id && locked.has(i)
    && previous.draws[i]?.front.length === draw.front.length && previous.draws[i]?.back.length === draw.back.length
    ? { front: [...previous.draws[i].front], back: [...previous.draws[i].back] } : draw);
}

export function ticketRecord(draft: TicketDraft): NewHistoryRecord {
  const draws = validateTicketDraws(draft.draws);
  return { front: JSON.stringify(draws), back: '[]', purchased: false, generation: draft.generation,
    excluded: JSON.stringify({ mode: draft.mode, package_id: draft.pkg.id, pkg: draft.pkg.name,
      price: draft.pkg.price, additional: false, standard_lines: getPackageStandardLineCount(draft.pkg),
      source: draft.source, source_detail: draft.sourceDetail, ticket_revision: draft.revision,
      ...(draft.generation?.targetDrawNum ? { target_draw_num: draft.generation.targetDrawNum } : {}),
      ...(draft.generation?.targetDrawDate ? { target_draw_date: draft.generation.targetDrawDate } : {}),
      ...(draft.generation?.objective ? { coverage_objective: draft.generation.objective } : {}),
      ...(draft.parentRecordId ? { parent_record_id: draft.parentRecordId } : {}) }) };
}

export function formatSavedTicket(ticket: SavedTicket, detail: boolean, purchase?: { packageName: string; price: number }) {
  const lines = ticket.draws.map((draw, i) => `#${String(i + 1).padStart(2, '0')}: ${draw.front.map(formatNumber).join(' ')} + ${draw.back.map(formatNumber).join(' ')}`);
  return (detail ? [`【LottoLuck 大乐透】${purchase?.packageName || ticket.pkg.name} (${getPackageStandardLineCount(ticket.pkg)}注 · ¥${purchase?.price ?? ticket.pkg.price})`,
    ...(ticket.generation?.targetDrawNum
      ? [`目标期: 第${ticket.generation.targetDrawNum}期${ticket.generation.targetDrawDate ? ` · ${ticket.generation.targetDrawDate}` : ''}`]
      : []),
    ...lines, `生成时间: ${new Date(ticket.createdAt).toLocaleString('zh-CN', { hour12: false })}`] : lines).join('\n');
}
