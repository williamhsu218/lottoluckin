const MAX_OFFICIAL_RESULTS = 50;
const DEFAULT_TTL_MS = 5 * 60 * 1000;

function drawNumValue(result) {
  const numeric = Number(String(result.lotteryDrawNum || '').replace(/\D/g, ''));
  return Number.isFinite(numeric) ? numeric : 0;
}

function hasValidDraw(result) {
  return Boolean(result?.lotteryDrawNum && result?.lotteryDrawResult && result?.lotteryDrawTime);
}

function sortOfficialResults(results) {
  return [...results].sort((a, b) => {
    const drawDiff = drawNumValue(b) - drawNumValue(a);
    if (drawDiff !== 0) return drawDiff;
    return String(b.lotteryDrawTime).localeCompare(String(a.lotteryDrawTime));
  });
}

function mergeOfficialResults(...sources) {
  const byDrawNum = new Map();

  sources.flatMap(source => source || []).filter(hasValidDraw).forEach(result => {
    const existing = byDrawNum.get(result.lotteryDrawNum);
    byDrawNum.set(result.lotteryDrawNum, {
      ...result,
      ...existing,
      poolBalanceAfterdraw: existing?.poolBalanceAfterdraw || result.poolBalanceAfterdraw,
    });
  });

  return sortOfficialResults(Array.from(byDrawNum.values())).slice(0, MAX_OFFICIAL_RESULTS);
}

function extractOfficialResultList(payload) {
  const candidates = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.value?.list)
      ? payload.value.list
      : Array.isArray(payload?.list)
        ? payload.list
        : Array.isArray(payload?.data?.list)
          ? payload.data.list
          : [];

  return mergeOfficialResults(candidates);
}

function toHistoryResponse(list) {
  return { value: { list } };
}

function createOfficialHistoryService({
  fetchLotteryHistory,
  ttlMs = DEFAULT_TTL_MS,
  now = () => Date.now(),
} = {}) {
  if (typeof fetchLotteryHistory !== 'function') {
    throw new Error('fetchLotteryHistory is required');
  }

  let cachedResults = [];
  let cachedAt = 0;
  let refreshPromise = null;

  async function fetchFreshResults() {
    if (!refreshPromise) {
      refreshPromise = Promise.resolve()
        .then(() => fetchLotteryHistory())
        .finally(() => {
          refreshPromise = null;
        });
    }

    return extractOfficialResultList(await refreshPromise);
  }

  async function refreshHistory({ existingResults = [], force = false } = {}) {
    const existing = extractOfficialResultList(existingResults);
    const cacheIsFresh = cachedResults.length > 0 && now() - cachedAt < ttlMs;

    if (!force && cacheIsFresh) {
      return toHistoryResponse(mergeOfficialResults(cachedResults, existing));
    }

    let fresh = [];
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

    return toHistoryResponse(merged);
  }

  function getCachedHistory({ existingResults = [] } = {}) {
    return toHistoryResponse(mergeOfficialResults(cachedResults, extractOfficialResultList(existingResults)));
  }

  return {
    refreshHistory,
    getCachedHistory,
  };
}

module.exports = {
  createOfficialHistoryService,
  extractOfficialResultList,
  mergeOfficialResults,
  sortOfficialResults,
};
