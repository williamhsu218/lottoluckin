import type { LottoResult } from '../shared/lottery';
import {
  extractOfficialResultList,
  mergeOfficialResults,
  sortOfficialResults,
} from '../shared/official-history';
import type { LotteryHistoryResponse } from './lottery-data';

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_REFRESH_TIMEOUT_MS = 18_000;

export { extractOfficialResultList, mergeOfficialResults, sortOfficialResults };

export function toHistoryResponse(list: LottoResult[]): LotteryHistoryResponse {
  return { value: { list } };
}

export type OfficialHistoryService = {
  refreshHistory: (options?: { existingResults?: unknown[]; force?: boolean }) => Promise<LotteryHistoryResponse>;
  getCachedHistory: (options?: { existingResults?: unknown[] }) => LotteryHistoryResponse;
};

export function createOfficialHistoryService({
  fetchLotteryHistory,
  ttlMs = DEFAULT_TTL_MS,
  refreshTimeoutMs = DEFAULT_REFRESH_TIMEOUT_MS,
  now = () => Date.now(),
}: {
  fetchLotteryHistory: () => Promise<LotteryHistoryResponse>;
  ttlMs?: number;
  refreshTimeoutMs?: number;
  now?: () => number;
}): OfficialHistoryService {
  if (typeof fetchLotteryHistory !== 'function') {
    throw new Error('fetchLotteryHistory is required');
  }

  let cachedResults: LottoResult[] = [];
  let cachedAt = 0;
  let refreshPromise: Promise<LotteryHistoryResponse> | null = null;

  async function fetchFreshResults(): Promise<LottoResult[]> {
    if (!refreshPromise) {
      let timeout: ReturnType<typeof setTimeout>;
      // Bound the whole shared refresh, including transport/body stalls. A
      // timed-out flight must release the slot so the next refresh can retry.
      const deadline = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('官方开奖刷新超时，保留本地历史')), refreshTimeoutMs);
      });
      refreshPromise = Promise.race([
        Promise.resolve().then(() => fetchLotteryHistory()), deadline,
      ])
        .finally(() => {
          clearTimeout(timeout);
          refreshPromise = null;
        });
    }

    return extractOfficialResultList(await refreshPromise);
  }

  async function refreshHistory({
    existingResults = [],
    force = false,
  }: {
    existingResults?: unknown[];
    force?: boolean;
  } = {}): Promise<LotteryHistoryResponse> {
    const existing = extractOfficialResultList(existingResults);
    const cacheIsFresh = cachedResults.length > 0 && now() - cachedAt < ttlMs;

    if (!force && cacheIsFresh) {
      return { ...toHistoryResponse(mergeOfficialResults(cachedResults, existing)), sync: { state: 'cached', fetched: 0 } };
    }

    let fresh: LottoResult[] = [];
    try {
      fresh = await fetchFreshResults();
    } catch (err) {
      console.warn('Official lottery history refresh failed', err);
    }

    const merged = mergeOfficialResults(fresh, cachedResults, existing);
    if (fresh.length > 0) {
      cachedResults = merged;
      cachedAt = now();
    } else if (cachedResults.length === 0 && merged.length > 0) {
      cachedResults = merged;
    }

    return { ...toHistoryResponse(merged), sync: { state: fresh.length ? 'updated' : 'unavailable', fetched: fresh.length } };
  }

  function getCachedHistory({
    existingResults = [],
  }: {
    existingResults?: unknown[];
  } = {}): LotteryHistoryResponse {
    return toHistoryResponse(mergeOfficialResults(cachedResults, extractOfficialResultList(existingResults)));
  }

  return {
    refreshHistory,
    getCachedHistory,
  };
}
