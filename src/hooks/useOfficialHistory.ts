import { useCallback, useRef, useState } from 'react';
import { extractCompleteOfficialResultList, mergeOfficialResults, readStoredOfficialResults } from '../shared/official-history';
import { apiJson } from '../shared/api-client';
import type { LottoResult } from '../shared/lottery';
export type LoadDrawResultsOptions = { silent?: boolean; force?: boolean };

export function useOfficialHistory(customHistoryApiUrl?: string) {
  const [lotteryResults, setLotteryResults] = useState<LottoResult[]>(() => { try { return readStoredOfficialResults(localStorage); } catch { return []; } });
  const [complete, setComplete] = useState<LottoResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [historyWarning, setHistoryWarning] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const flight = useRef<Promise<LottoResult[]> | null>(null);
  const snapshot = useRef<{ list: LottoResult[]; at: number } | null>(null);
  const persistOfficialResults = useCallback(async (results: LottoResult[]) => {
    setLotteryResults(prev => {
      const list = mergeOfficialResults(results, prev);
      try { localStorage.setItem('official_lottery_results', JSON.stringify(list)); } catch { /* cache is optional */ }
      return list;
    });
  }, []);
  const loadComplete = useCallback(({ force = false }: LoadDrawResultsOptions = {}): Promise<LottoResult[]> => {
    if (flight.current) return flight.current;
    if (!force && snapshot.current && Date.now() - snapshot.current.at < 30000) return Promise.resolve(snapshot.current.list);
    setLoading(true);
    flight.current = (async () => {
      try {
        const payload = await apiJson(force ? '/api/lottery/history?force=1' : '/api/lottery/history');
        const list = extractCompleteOfficialResultList(payload);
        if (!list.length) throw new Error('本地开奖目录尚未就绪，请到设置同步历史');
        snapshot.current = { list, at: Date.now() };
        setComplete(list); await persistOfficialResults(list);
        setHistoryWarning(payload.sync?.state === 'unavailable' ? '近期数据源暂时不可用，正在使用本地已保存开奖。' : null);
        setHistoryError(null);
        return list;
      } catch (error) {
        setHistoryError(error instanceof Error ? error.message : '开奖目录读取失败');
        setHistoryWarning(snapshot.current ? '刷新未完成，仍显示上次成功加载的数据。' : null);
        return snapshot.current?.list || [];
      } finally { setLoading(false); flight.current = null; }
    })();
    return flight.current;
  }, [persistOfficialResults]);
  const loadDrawResults = useCallback(async (options: LoadDrawResultsOptions = {}) => {
    const list = await loadComplete(options);
    if (list.length || !customHistoryApiUrl) return list.slice(0, 50);
    try {
      // An explicitly configured fallback is recent-only, and never an authoritative prize source.
      const response = await fetch(customHistoryApiUrl, { credentials: 'omit', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('备用接口不可用');
      const recent = extractCompleteOfficialResultList(await response.json()).slice(0, 50).map(row => ({ ...row, prizes: undefined, provenance: { provider: 'fallback' as const } }));
      await persistOfficialResults(recent);
      setHistoryWarning('正在显示备用接口近期数据；完整回测仍等待本地目录。');
      return recent;
    } catch { return []; }
  }, [customHistoryApiUrl, loadComplete, persistOfficialResults]);
  return { lotteryResults, setLotteryResults, backtestLotteryResults: complete || [], trendLotteryResults: complete,
    hasCompleteResults: complete !== null, isFetchingResults: loading, isFetchingTrendData: loading, historyWarning, historyError, setHistoryError,
    loadDrawResults, loadBacktestResults: loadComplete, loadTrendAnalysisData: loadComplete, persistOfficialResults };
}
