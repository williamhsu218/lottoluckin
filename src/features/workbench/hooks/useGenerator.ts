import { apiFetch } from '../../../shared/api-client';
import { useCallback, useRef, useState } from 'react';
import { copyToClipboard } from '../../../shared/clipboard';
import { RANDOM_STRATEGY_VERSION, type CoverageObjective } from '../../../shared/coverage-core';
import { PACKAGES, type DrawSet, type GenMode, type LottoResult, type PackageDef } from '../../../shared/lottery';
import { extractOfficialResultList } from '../../../shared/official-history';
import { applyLockedDraws, formatSavedTicket, ticketRecord, validateTicketDraws,
  type GenerationContext, type GenerationSource, type NewHistoryRecord, type SavedTicket, type TicketDraft } from '../../../shared/ticket';
import type { HistoryRecord } from '../../history/hooks/useDrawHistory';

export type { GenerationSource } from '../../../shared/ticket';
export const sourceLabels: Record<GenerationSource, string> = {
  random_local: '均匀随机', weighted_local: '历史走势参考', iching_local: '本地易经', local_fallback: '本地回退',
  custom_llm: '旧版 AI 推演', gemini: '旧版 Gemini 推演', coverage_engine: '联合覆盖', manual_entry: '自选录入',
};
type SaveRecord = (record: NewHistoryRecord) => Promise<HistoryRecord>;

export function useGenerator(initialMode: GenMode = 'stats', initialPackageId = 'p_5') {
  const [ticket, setTicket] = useState<SavedTicket | null>(null);
  const ticketRef = useRef(ticket);
  ticketRef.current = ticket;
  const [phase, setPhase] = useState<'idle' | 'generating' | 'saving' | 'recalculating'>('idle');
  const [revealRequest, setRevealRequest] = useState(0);
  const [isAnimating, setIsAnimating] = useState(false);
  const busy = useRef(false);
  const [lockedLines, setLockedLines] = useState<Set<number>>(new Set());
  const [copiedTicket, setCopiedTicket] = useState(false);
  const [mode, setMode] = useState<GenMode>(initialMode);
  const [objective, setObjective] = useState<CoverageObjective>('any_prize');
  const [pkg, selectPkg] = useState<PackageDef>(() => PACKAGES.find(p => p.id === initialPackageId) || PACKAGES[0]);
  const saveHandler = useRef<SaveRecord | null>(null);
  const errorHandler = useRef<((message: string) => void) | undefined>(undefined);

  const clearDeletedTicket = useCallback((recordId: string) => {
    if (ticketRef.current?.recordId !== recordId) return;
    setTicket(null); setLockedLines(new Set()); setCopiedTicket(false);
  }, []);
  const setPkg = useCallback((next: PackageDef) => { selectPkg(next); setLockedLines(new Set()); }, []);
  const toggleLockLine = useCallback((index: number) => {
    if (busy.current) return;
    setLockedLines(prev => { const next = new Set(prev); if (next.has(index)) next.delete(index); else next.add(index); return next; });
  }, []);
  const saveDraft = useCallback(async (draft: TicketDraft, save: SaveRecord) => {
    setPhase('saving');
    const record = await save(ticketRecord(draft));
    // Use the server's persisted payload and timestamp for the displayed/copyable ticket.
    const saved: SavedTicket = { ...draft, draws: validateTicketDraws(JSON.parse(record.front)), recordId: record.id, createdAt: record.created_at };
    setTicket(saved);
    setCopiedTicket(false);
    return saved;
  }, []);
  const rerollLine = useCallback(async (index: number) => {
    if (busy.current || !ticket || !saveHandler.current || !ticket.draws[index] || lockedLines.has(index)) return;
    busy.current = true; setIsAnimating(true); setPhase('saving');
    try {
      const response = await apiFetch('/api/generate/reroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packageId: ticket.pkg.id,
          draws: ticket.draws,
          index,
          targetDrawNum: ticket.generation?.targetDrawNum,
          targetDrawDate: ticket.generation?.targetDrawDate,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '换注失败');
      const draws = validateTicketDraws(data.draws);
      const sourceDetail = typeof data.sourceDetail === 'string' && data.sourceDetail
        ? data.sourceDetail
        : `单组重抽 · 第 ${index + 1} 组`;
      await saveDraft({ ...ticket, draws, source: 'random_local', sourceDetail,
        revision: ticket.revision + 1, parentRecordId: ticket.recordId,
        generation: {
          ...ticket.generation,
          ...data.generation,
          strategyVersion: data.generation?.strategyVersion || data.strategyVersion || RANDOM_STRATEGY_VERSION,
          diagnostics: {
            ...data.generation?.diagnostics,
            rerolledLine: index,
            probabilityReceiptInvalidated: true,
          },
        } }, saveHandler.current);
    } catch (error) { errorHandler.current?.(`换注未保存，继续显示原票面：${error instanceof Error ? error.message : '请稍后重试'}`); }
    finally { busy.current = false; setIsAnimating(false); setPhase('idle'); }
  }, [lockedLines, saveDraft, ticket]);
  const recalculateReceipt = useCallback(async () => {
    if (busy.current || !ticket || !saveHandler.current) return;
    busy.current = true; setIsAnimating(true); setPhase('recalculating');
    try {
      const response = await apiFetch('/api/generate/probability', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draws: ticket.draws, targetDrawNum: ticket.generation?.targetDrawNum,
          targetDrawDate: ticket.generation?.targetDrawDate, objective: ticket.generation?.objective || 'any_prize' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '回执重算失败');
      await saveDraft({ ...ticket, revision: ticket.revision + 1, parentRecordId: ticket.recordId,
        generation: { ...data.generation, strategyVersion: ticket.generation?.strategyVersion } }, saveHandler.current);
    } catch (error) { errorHandler.current?.(`回执未保存，原票面仍保留：${error instanceof Error ? error.message : '请稍后重试'}`); }
    finally { busy.current = false; setIsAnimating(false); setPhase('idle'); }
  }, [saveDraft, ticket]);
  const copyFormattedTicket = useCallback(async (detail: boolean, purchase?: { packageName: string; price: number }) => {
    if (!ticket || busy.current) return false;
    const success = await copyToClipboard(formatSavedTicket(ticket, detail, purchase));
    if (success) { setCopiedTicket(true); setTimeout(() => setCopiedTicket(false), 2200); }
    return success;
  }, [ticket]);
  const generateLotto = useCallback(async ({ lotteryResults, localDataReady, onSaveRecord, onUpdateOfficialHistory, onError }:
    { lotteryResults: LottoResult[]; localDataReady: boolean; onSaveRecord: SaveRecord;
      onUpdateOfficialHistory?: (results: LottoResult[]) => Promise<void>; onError?: (message: string) => void }) => {
    if (busy.current) return;
    if (!localDataReady) { onError?.('本地数据库不可用，已停止生成以避免记录丢失。'); return; }
    busy.current = true; setIsAnimating(true); setPhase('generating');
    saveHandler.current = onSaveRecord; errorHandler.current = onError;
    // Freeze the package and mode selected when the operation started.
    const snapshot = { ...pkg, configs: pkg.configs.map(c => ({ ...c })) };
    try {
      let draws: DrawSet[] = [], source: GenerationSource = 'random_local', sourceDetail: string | null = null;
      let generation: GenerationContext = { strategyVersion: RANDOM_STRATEGY_VERSION };
      const fixedDraws = ticket?.pkg.id === snapshot.id
        ? snapshot.configs.flatMap(config => Array.from({ length: config.count }, () => null as DrawSet | null))
          .map((_draw, index) => lockedLines.has(index) ? ticket.draws[index] : null)
        : [];
      const response = await apiFetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          pkg: snapshot,
          objective,
          fixedDraws,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '生成接口暂时不可用');
      draws = validateTicketDraws(data.draws);
      source = data.source === 'coverage_engine'
        ? 'coverage_engine'
        : data.source === 'iching_local'
          ? 'iching_local'
          : 'random_local';
      sourceDetail = source === 'coverage_engine'
        ? '目标期联合覆盖优化 · 历史开奖不参与概率加权'
        : source === 'iching_local'
          ? (typeof data.sourceDetail === 'string' && data.sourceDetail ? data.sourceDetail : '起卦为种子 · 均匀随机 · 已购池去重')
          : '服务端均匀随机 · 已购池去重';
      generation = data.generation || {};
      const serverHistory = extractOfficialResultList(data.historyResults);
      if (serverHistory.length) { await onUpdateOfficialHistory?.(serverHistory); }
      const finalDraws = applyLockedDraws(draws, ticket, snapshot, lockedLines);
      const preservesPrevious = ticket?.pkg.id === snapshot.id && lockedLines.size > 0;
      await saveDraft({ draws: finalDraws, pkg: snapshot, mode, source, sourceDetail,
        revision: preservesPrevious ? ticket.revision + 1 : 1, parentRecordId: preservesPrevious ? ticket.recordId : undefined,
        generation: { ...generation, diagnostics: { ...generation.diagnostics, lockedLines: preservesPrevious ? [...lockedLines] : [] } } }, onSaveRecord);
      setRevealRequest(n => n + 1);
    } catch (error) { onError?.(`生成未保存：${error instanceof Error ? error.message : '请稍后重试'}`); }
    finally { busy.current = false; setIsAnimating(false); setPhase('idle'); }
  }, [lockedLines, mode, objective, pkg, saveDraft, ticket]);

  return { currentDraws: ticket?.draws || [], currentSource: ticket?.source || null,
    currentSourceDetail: ticket?.sourceDetail || null, currentTicketName: ticket?.pkg.name || null,
    currentTicket: ticket, currentPackage: ticket?.pkg || null, currentRecordId: ticket?.recordId || null,
    clearDeletedTicket, phase, revealRequest, recalculateReceipt, isAnimating, lockedLines, copiedTicket, mode, setMode, objective, setObjective,
    pkg, setPkg, toggleLockLine, rerollLine, copyFormattedTicket, generateLotto };
}
