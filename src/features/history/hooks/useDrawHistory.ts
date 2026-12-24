import { apiFetch } from '../../../shared/api-client';
import { useCallback, useRef, useState, type MouseEvent } from 'react';
import type { NewHistoryRecord } from '../../../shared/ticket';
import type { ParsedCustomPurchase } from '../../../shared/custom-purchase';
import { findPackageByStoredValue, type PurchaseOption } from '../../../shared/lottery';

export interface HistoryRecord {
  id: string;
  front: string;
  back: string;
  excluded: string;
  purchased: boolean;
  created_at: string;
  user_id?: string;
}

export function useDrawHistory(localDataReady: boolean) {
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [isFetchingHistory, setIsFetchingHistory] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyComplete, setHistoryComplete] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Set<string>>(new Set());
  const historyRequestId = useRef(0);
  const HISTORY_PAGE_SIZE = 50;

  const toggleExpand = useCallback((id: string, e?: MouseEvent) => {
    if (e) e.stopPropagation();
    setExpandedHistoryIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const fetchHistory = useCallback(async (page = 1, append = false, loadAll = false) => {
    const requestId = ++historyRequestId.current;
    if (!localDataReady) {
      return;
    }

    setIsFetchingHistory(true);
    try {
      const pageSize = loadAll ? 5000 : HISTORY_PAGE_SIZE;
      let offset = loadAll ? 0 : (page - 1) * HISTORY_PAGE_SIZE;
      const loadedRecords: HistoryRecord[] = [];
      let body: { records?: HistoryRecord[]; hasMore?: boolean; total?: number };
      do {
        const response = await apiFetch(`/api/history?limit=${pageSize}&offset=${offset}`, { cache: 'no-store' });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || `读取本地账本失败 (${response.status})`);
        body = payload;
        const batch = body.records || [];
        if (body.hasMore && batch.length === 0) throw new Error('完整账本加载中断，请重试');
        loadedRecords.push(...batch);
        offset += batch.length;
      } while (loadAll && body.hasMore && requestId === historyRequestId.current);
      if (requestId !== historyRequestId.current) return;

      if (append) {
        setHistory(previous => {
          const records = new Map<string, HistoryRecord>(previous.map(item => [item.id, item]));
          loadedRecords.forEach(item => records.set(item.id, item));
          return Array.from(records.values()).sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
        });
      } else {
        setHistory(loadedRecords);
      }
      setHistoryLoaded(true);
      setHasMoreHistory(body.hasMore === true);
      setHistoryComplete(!body.hasMore);
      setHistoryPage(page);
      setHistoryError(null);
    } catch (error) {
      if (requestId === historyRequestId.current) {
        setHistoryError(error instanceof Error ? error.message : '读取本地账本失败');
      }
    } finally {
      if (requestId === historyRequestId.current) {
        setIsFetchingHistory(false);
      }
    }
  }, [localDataReady]);

  const loadMoreHistory = useCallback(() => {
    if (!isFetchingHistory && hasMoreHistory) {
      fetchHistory(historyPage + 1, true);
    }
  }, [fetchHistory, hasMoreHistory, historyPage, isFetchingHistory]);

  const togglePurchased = useCallback(async (id: string, currentStatus: boolean, purchaseOption?: PurchaseOption) => {
    if (!history.some(h => h.id === id)) { setHistoryError('当前票面记录不存在，请刷新账本'); return; }
    const purchased_at = !currentStatus ? new Date().toISOString() : undefined;
    const newHistory = history.map(h => {
      if (h.id === id) {
        let meta: any = {};
        try { meta = JSON.parse(h.excluded || '{}'); } catch {}
        if (purchased_at) {
          meta.purchased_at = purchased_at;
          if (purchaseOption) {
            meta.pkg = purchaseOption.packageName;
            meta.price = purchaseOption.price;
            meta.additional = purchaseOption.additional;
          }
        } else {
          delete meta.purchased_at;
          const basePackage = findPackageByStoredValue(meta.package_id, meta.pkg);
          if (basePackage) {
            meta.pkg = basePackage.name;
            meta.price = basePackage.price;
            delete meta.additional;
          }
        }
        return { ...h, purchased: !currentStatus, excluded: JSON.stringify(meta) };
      }
      return h;
    });


    if (!localDataReady) {
      setHistoryError('本地数据库不可用，无法更新实购状态');
      return;
    }

    try {
      const itemToUpdate = newHistory.find(h => h.id === id);
      const response = await apiFetch(`/api/history/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purchased: !currentStatus, excluded: itemToUpdate?.excluded }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || '更新本地记录失败');
      const saved = await response.json() as HistoryRecord;
      setHistory(previous => previous.map(h => h.id === id ? saved : h));
      setHistoryError(null);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '更新本地记录失败');
    }
  }, [history, localDataReady]);

  const deleteRecord = useCallback(async (id: string) => {
    if (!localDataReady) {
      setHistoryError('本地数据库不可用，无法删除历史记录');
      return false;
    }
    try {
      const response = await apiFetch(`/api/history/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || '删除本地记录失败');
      setHistory(previous => previous.filter(record => record.id !== id));
      setHistoryError(null);
      return true;
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '删除本地记录失败');
      return false;
    }
  }, [localDataReady]);

  const prependHistoryRecord = useCallback((record: HistoryRecord) => {
    historyRequestId.current += 1;
    setIsFetchingHistory(false);
    setHistory(previous => [record, ...previous.filter(item => item.id !== record.id)]);
    setHistoryError(null);
  }, []);

  const saveHistoryRecord = useCallback(async (record: NewHistoryRecord) => {
    if (!localDataReady) throw new Error('本地数据库不可用');
    try {
      const response = await apiFetch('/api/history', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '写入本地历史失败');
      prependHistoryRecord(data as HistoryRecord);
      return data as HistoryRecord;
    } catch (error) {
      setHistoryError('本地历史保存失败: ' + (error instanceof Error ? error.message : '未知错误'));
      throw error;
    }
  }, [localDataReady, prependHistoryRecord]);

  const saveCustomPurchase = useCallback(async (purchase: ParsedCustomPurchase) => {
    if (!localDataReady) {
      throw new Error('本地数据库不可用，无法保存实购记录');
    }

    const purchasedAt = new Date().toISOString();
    const metadata = {
      mode: 'manual',
      ...(purchase.packageId ? { package_id: purchase.packageId } : {}),
      pkg: purchase.packageName,
      price: purchase.price,
      additional: purchase.additional,
      source: 'manual_entry',
      source_detail: `用户自选录入 · ${purchase.standardLines} 注`,
      standard_lines: purchase.standardLines,
      purchased_at: purchasedAt,
    };
    const record = {
      front: JSON.stringify(purchase.draws),
      back: '[]',
      excluded: JSON.stringify(metadata),
      purchased: true,
    };

    try {
      const response = await apiFetch('/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
      });
      const savedRecord = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(savedRecord.error || '写入本地实购记录失败');

      setHistory(previous => [savedRecord as HistoryRecord, ...previous.filter(item => item.id !== savedRecord.id)]);
      setHistoryError(null);
      return savedRecord as HistoryRecord;
    } catch (error) {
      const message = error instanceof Error ? error.message : '写入本地实购记录失败';
      setHistoryError(message);
      throw new Error(message);
    }
  }, [localDataReady]);

  const updateActualPrize = useCallback(async (id: string, amount: number | null) => {
    const record = history.find(item => item.id === id);
    if (!record) throw new Error('历史记录不存在，请刷新账本');
    try {
      if (!localDataReady) throw new Error('本地数据库不可用');
      let metadata: Record<string, unknown> = {};
      try { metadata = JSON.parse(record.excluded || '{}'); } catch {}
      if (amount == null) delete metadata.actual_prize;
      else metadata.actual_prize = amount;
      const response = await apiFetch(`/api/history/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ excluded: JSON.stringify(metadata) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || '实际奖金保存失败');
      setHistory(previous => previous.map(item => item.id === id ? body as HistoryRecord : item));
      setHistoryError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : '实际奖金保存失败';
      setHistoryError(`实际奖金保存失败: ${message}`);
      throw error;
    }
  }, [history, localDataReady]);

  return {
    history,
    setHistory,
    historyComplete,
    historyLoaded,
    historyPage,
    hasMoreHistory,
    isFetchingHistory,
    historyError,
    setHistoryError,
    expandedHistoryIds,
    toggleExpand,
    fetchHistory,
    loadMoreHistory,
    togglePurchased,
    deleteRecord,
    prependHistoryRecord,
    saveHistoryRecord,
    saveCustomPurchase,
    updateActualPrize,
  };
}
