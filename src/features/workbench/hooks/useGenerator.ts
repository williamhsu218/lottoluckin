import { apiFetch } from '../../../shared/api-client';
import { useCallback, useRef, useState } from 'react';
import { copyToClipboard } from '../../../shared/clipboard';
import { RANDOM_STRATEGY_VERSION, type CoverageObjective } from '../../../shared/coverage-core';
import { PACKAGES, type DrawSet, type GenMode, type LottoResult, type PackageDef } from '../../../shared/lottery';
import { extractOfficialResultList } from '../../../shared/official-history';
import {
  formatSavedTicket,
  validateTicketDraws,
  type GenerationContext,
  type GenerationSource,
  type SavedTicket,
  type TicketDraft,
} from '../../../shared/ticket';
import type { HistoryRecord } from '../../history/hooks/useDrawHistory';

export type { GenerationSource } from '../../../shared/ticket';
export const sourceLabels: Record<GenerationSource, string> = {
  random_local: '均匀随机', weighted_local: '历史走势参考', iching_local: '本地易经', local_fallback: '本地回退',
  custom_llm: '旧版 AI 推演', gemini: '旧版 Gemini 推演', coverage_engine: '联合覆盖', manual_entry: '自选录入',
};

function isKnownSource(value: unknown): value is GenerationSource {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(sourceLabels, value);
}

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
  const persistedHandler = useRef<((record: HistoryRecord) => void) | null>(null);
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
  const applyPersistedRecord = useCallback((draft: TicketDraft, record: HistoryRecord) => {
    if (
      !record
      || typeof record.id !== 'string'
      || !record.id
      || typeof record.front !== 'string'
      || typeof record.created_at !== 'string'
      || !record.created_at
    ) {
      throw new Error('服务端未返回已保存票面记录');
    }
    const saved: SavedTicket = {
      ...draft,
      draws: validateTicketDraws(JSON.parse(record.front)),
      recordId: record.id,
      createdAt: record.created_at,
    };
    setTicket(saved);
    setCopiedTicket(false);
    persistedHandler.current?.(record);
    return saved;
  }, []);
  const rerollLine = useCallback(async (index: number) => {
    if (busy.current || !ticket || !ticket.draws[index] || lockedLines.has(index)) return;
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
          persist: true,
          mode: ticket.mode,
          revision: ticket.revision + 1,
          parentRecordId: ticket.recordId,
          objective: ticket.generation?.objective,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '换注失败');
      const sourceDetail = typeof data.sourceDetail === 'string' && data.sourceDetail
        ? data.sourceDetail
        : `单组重抽 · 第 ${index + 1} 组`;
      applyPersistedRecord({
        ...ticket,
        source: 'random_local',
        sourceDetail,
        revision: ticket.revision + 1,
        parentRecordId: ticket.recordId,
        generation: {
          ...ticket.generation,
          ...data.generation,
          strategyVersion: data.generation?.strategyVersion || data.strategyVersion || RANDOM_STRATEGY_VERSION,
          diagnostics: {
            ...data.generation?.diagnostics,
            rerolledLine: index,
            probabilityReceiptInvalidated: true,
          },
        },
      }, data.record);
    } catch (error) { errorHandler.current?.(`换注未保存，继续显示原票面：${error instanceof Error ? error.message : '请稍后重试'}`); }
    finally { busy.current = false; setIsAnimating(false); setPhase('idle'); }
  }, [applyPersistedRecord, lockedLines, ticket]);
  const recalculateReceipt = useCallback(async () => {
    if (busy.current || !ticket) return;
    busy.current = true; setIsAnimating(true); setPhase('recalculating');
    try {
      const response = await apiFetch('/api/generate/probability', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draws: ticket.draws,
          targetDrawNum: ticket.generation?.targetDrawNum,
          targetDrawDate: ticket.generation?.targetDrawDate,
          objective: ticket.generation?.objective || 'any_prize',
          persist: true,
          packageId: ticket.pkg.id,
          mode: ticket.mode,
          source: ticket.source,
          sourceDetail: ticket.sourceDetail,
          strategyVersion: ticket.generation?.strategyVersion,
          revision: ticket.revision + 1,
          parentRecordId: ticket.recordId,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '回执重算失败');
      applyPersistedRecord({
        ...ticket,
        revision: ticket.revision + 1,
        parentRecordId: ticket.recordId,
        generation: {
          ...data.generation,
          strategyVersion: data.generation?.strategyVersion || ticket.generation?.strategyVersion,
        },
      }, data.record);
    } catch (error) { errorHandler.current?.(`回执未保存，原票面仍保留：${error instanceof Error ? error.message : '请稍后重试'}`); }
    finally { busy.current = false; setIsAnimating(false); setPhase('idle'); }
  }, [applyPersistedRecord, ticket]);
  const copyFormattedTicket = useCallback(async (detail: boolean, purchase?: { packageName: string; price: number }) => {
    if (!ticket || busy.current) return false;
    const success = await copyToClipboard(formatSavedTicket(ticket, detail, purchase));
    if (success) { setCopiedTicket(true); setTimeout(() => setCopiedTicket(false), 2200); }
    return success;
  }, [ticket]);
  const generateLotto = useCallback(async ({ lotteryResults: _lotteryResults, localDataReady, onRecordPersisted, onUpdateOfficialHistory, onError }:
    { lotteryResults: LottoResult[]; localDataReady: boolean; onRecordPersisted: (record: HistoryRecord) => void;
      onUpdateOfficialHistory?: (results: LottoResult[]) => Promise<void>; onError?: (message: string) => void }) => {
    if (busy.current) return;
    if (!localDataReady) { onError?.('本地数据库不可用，已停止生成以避免记录丢失。'); return; }
    busy.current = true; setIsAnimating(true); setPhase('generating');
    persistedHandler.current = onRecordPersisted; errorHandler.current = onError;
    // Freeze the package and mode selected when the operation started.
    const snapshot = { ...pkg, configs: pkg.configs.map(c => ({ ...c })) };
    try {
      const fixedDraws = ticket?.pkg.id === snapshot.id
        ? snapshot.configs.flatMap(config => Array.from({ length: config.count }, () => null as DrawSet | null))
          .map((_draw, index) => lockedLines.has(index) ? ticket.draws[index] : null)
        : [];
      const preservedTicket = ticket && ticket.pkg.id === snapshot.id && lockedLines.size > 0 ? ticket : null;
      const revision = preservedTicket ? preservedTicket.revision + 1 : 1;
      const parentRecordId = preservedTicket ? preservedTicket.recordId : undefined;
      const response = await apiFetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          pkg: snapshot,
          objective,
          fixedDraws,
          persist: true,
          revision,
          ...(parentRecordId ? { parentRecordId } : {}),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '生成接口暂时不可用');
      const fallbackSource: GenerationSource = data.source === 'coverage_engine'
        ? 'coverage_engine'
        : data.source === 'iching_local'
          ? 'iching_local'
          : 'random_local';
      const source: GenerationSource = isKnownSource(data.persistedSource) ? data.persistedSource : fallbackSource;
      const fallbackSourceDetail = source === 'coverage_engine'
        ? '目标期联合覆盖优化 · 历史开奖不参与概率加权'
        : source === 'iching_local'
          ? (typeof data.sourceDetail === 'string' && data.sourceDetail ? data.sourceDetail : '起卦为种子 · 均匀随机 · 已购池去重')
          : '服务端均匀随机 · 已购池去重';
      const sourceDetail: string | null = typeof data.persistedSourceDetail === 'string' && data.persistedSourceDetail
        ? data.persistedSourceDetail
        : fallbackSourceDetail;
      const generation: GenerationContext = data.generation || { strategyVersion: RANDOM_STRATEGY_VERSION };
      const serverHistory = extractOfficialResultList(data.historyResults);
      applyPersistedRecord({
        draws: [],
        pkg: snapshot,
        mode,
        source,
        sourceDetail,
        revision,
        parentRecordId,
        generation: {
          ...generation,
          diagnostics: {
            ...generation.diagnostics,
            lockedLines: Array.isArray(generation.diagnostics?.lockedLines)
              ? generation.diagnostics.lockedLines
              : (preservedTicket ? [...lockedLines] : []),
          },
        },
      }, data.record);
      setRevealRequest(n => n + 1);
      if (serverHistory.length && onUpdateOfficialHistory) {
        try {
          await onUpdateOfficialHistory(serverHistory);
        } catch {
          /* post-commit best-effort cache sync; ticket is already persisted */
        }
      }
    } catch (error) { onError?.(`生成未保存：${error instanceof Error ? error.message : '请稍后重试'}`); }
    finally { busy.current = false; setIsAnimating(false); setPhase('idle'); }
  }, [applyPersistedRecord, lockedLines, mode, objective, pkg, ticket]);

  return { currentDraws: ticket?.draws || [], currentSource: ticket?.source || null,
    currentSourceDetail: ticket?.sourceDetail || null, currentTicketName: ticket?.pkg.name || null,
    currentTicket: ticket, currentPackage: ticket?.pkg || null, currentRecordId: ticket?.recordId || null,
    clearDeletedTicket, phase, revealRequest, recalculateReceipt, isAnimating, lockedLines, copiedTicket, mode, setMode, objective, setObjective,
    pkg, setPkg, toggleLockLine, rerollLine, copyFormattedTicket, generateLotto };
}
