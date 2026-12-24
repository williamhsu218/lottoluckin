import ConfirmDeleteDialog from './components/common/ConfirmDeleteDialog';
import PageLoading from './components/common/PageLoading';
import { apiFetch } from './shared/api-client';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppShell, { type AppPage } from './components/common/AppShell';
import type { GeneratedBacktestPrefill } from './features/backtest/CustomBacktestPage';
import HistoryLedgerPage from './features/history/HistoryLedgerPage';
import type { HistoryRecord } from './features/history/hooks/useDrawHistory';
import { useDrawHistory } from './features/history/hooks/useDrawHistory';
import { GenerationSource, sourceLabels, useGenerator } from './features/workbench/hooks/useGenerator';
import WorkbenchPage from './features/workbench/WorkbenchPage';
import { useOfficialHistory } from './hooks/useOfficialHistory';
import { useTheme } from './hooks/useTheme';
import {
  getBacktestDateBounds,
  getGeneratedBacktestAvailability,
} from './shared/custom-backtest';
import { buildHistoricalPrizeTrendSummary } from './shared/historical-prize-trend';
import {
  PACKAGES,
  parseHistoryRecord,
  type LottoResult,
  type PurchaseOption,
} from './shared/lottery';
import {
  hasStoredPreferences,
  loadStoredPreferences,
  sanitizeUserPreferences,
  saveStoredPreferences,
  type UserPreferences,
} from './shared/user-preferences';

const NoticeDialog = lazy(() => import('./components/common/NoticeDialog'));
const CustomPurchaseDialog = lazy(() => import('./components/common/CustomPurchaseDialog'));
const CustomBacktestPage = lazy(() => import('./features/backtest/CustomBacktestPage'));
const SettingsPage = lazy(() => import('./features/settings/SettingsPage'));
const TrendAnalysisPage = lazy(() => import('./features/trends/TrendAnalysisPage'));

const pageFromPath = (): AppPage => {
  if (typeof window === 'undefined') return 'workbench';
  if (window.location.pathname.startsWith('/settings')) return 'settings';
  if (window.location.pathname.startsWith('/backtest')) return 'backtest';
  if (window.location.pathname.startsWith('/history')) return 'history';
  if (window.location.pathname.startsWith('/trends')) return 'trends';
  return 'workbench';
};

function toCalendarDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getFrequency(max: number, type: 'front' | 'back', results: LottoResult[]) {
  const counts = Array(max + 1).fill(0);
  results.forEach(r => {
    const nums = r.lotteryDrawResult.split(' ');
    const slice = type === 'front' ? nums.slice(0, 5) : nums.slice(5, 7);
    slice.forEach(n => counts[parseInt(n, 10)]++);
  });
  return counts;
}

export default function App() {
  const [userPreferences, setUserPreferences] = useState<UserPreferences>(() => loadStoredPreferences());
  const [activePage, setActivePage] = useState<AppPage>(pageFromPath);
  const [deleteTarget, setDeleteTarget] = useState<HistoryRecord | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [showCustomPurchase, setShowCustomPurchase] = useState(false);
  const [historyApiUrl, setHistoryApiUrl] = useState(() => localStorage.getItem('HISTORY_API_URL') || '');
  const [dataRetry, setDataRetry] = useState(0);
  const [localDataStatus, setLocalDataStatus] = useState<'checking' | 'ready' | 'unavailable'>('checking');
  const [dataError, setDataError] = useState<string | null>(null);

  const localDataReady = localDataStatus === 'ready';

  // Theme
  const { theme, setTheme } = useTheme();

  // Official lottery results
  const {
    lotteryResults,
    hasCompleteResults,
    setLotteryResults,
    backtestLotteryResults,
    trendLotteryResults,
    isFetchingResults,
    isFetchingTrendData,
    historyError: officialHistoryError,
    historyWarning,
    loadDrawResults,
    loadBacktestResults,
    loadTrendAnalysisData,
    persistOfficialResults,
  } = useOfficialHistory(historyApiUrl);

  // Draw history
  const {
    history,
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
    saveCustomPurchase,
    updateActualPrize,
  } = useDrawHistory(localDataReady);

  // Generator
  const generator = useGenerator(userPreferences.defaultGenMode, userPreferences.defaultPackageId);
  const preferencesSynced = useRef(false);
  const preferencesRevision = useRef(0);
  const manualGeneratorChoice = useRef(false);
  const currentTicketRef = useRef(generator.currentTicket);
  currentTicketRef.current = generator.currentTicket;
  const generatorIsAnimatingRef = useRef(generator.isAnimating);
  generatorIsAnimatingRef.current = generator.isAnimating;
  const setGeneratorMode = generator.setMode;
  const setGeneratorPkg = generator.setPkg;

  const handleSetMode = useCallback((nextMode: Parameters<typeof setGeneratorMode>[0]) => {
    manualGeneratorChoice.current = true;
    setGeneratorMode(nextMode);
  }, [setGeneratorMode]);

  const handleSetPkg = useCallback((nextPkg: Parameters<typeof setGeneratorPkg>[0]) => {
    manualGeneratorChoice.current = true;
    setGeneratorPkg(nextPkg);
  }, [setGeneratorPkg]);

  const workbenchGenerator = useMemo(
    () => ({ ...generator, setMode: handleSetMode, setPkg: handleSetPkg }),
    [generator, handleSetMode, handleSetPkg],
  );

  const handleSavePreferences = useCallback(async (next: UserPreferences) => {
    preferencesRevision.current += 1;
    const requestRevision = preferencesRevision.current;
    const response = await apiFetch('/api/data/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body?.error || '偏好设置同步失败，请稍后重试');
    }
    preferencesSynced.current = true;
    if (preferencesRevision.current !== requestRevision) return;
    const sanitized = sanitizeUserPreferences(body?.preferences ?? next);
    setUserPreferences(sanitized);
    saveStoredPreferences(sanitized);
  }, []);

  const pageDataError = dataError || historyError || officialHistoryError;
  const pageHasData = localDataReady && (activePage === 'workbench'
    ? historyLoaded && lotteryResults.length > 0
    : historyComplete && hasCompleteResults);
  const pageDataPending = activePage !== 'settings' && !pageHasData && !pageDataError;

  // Router navigation
  const navigateTo = useCallback((page: AppPage) => {
    const path = page === 'workbench' ? '/' : `/${page}`;
    window.history.pushState({}, '', path);
    setActivePage(page);
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const handlePopState = () => setActivePage(pageFromPath());
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Check local database status on mount
  useEffect(() => {
    let cancelled = false;
    setLocalDataStatus('checking');
    apiFetch('/api/data/status', { cache: 'no-store' })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok || body?.ready !== true) {
          throw new Error(body?.error || '本地数据库尚未就绪');
        }
        if (!cancelled) {
          setLocalDataStatus('ready');
          setDataError(null);
        }
      })
      .catch(error => {
        if (!cancelled) {
          setLocalDataStatus('unavailable');
          setDataError(error.message || '本地数据库不可用');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [dataRetry]);

  // Sync user preferences with server once local database is ready
  useEffect(() => {
    if (!localDataReady || preferencesSynced.current) return;
    let cancelled = false;
    const startRevision = preferencesRevision.current;
    apiFetch('/api/data/preferences', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) return;
        const body = await response.json().catch(() => null);
        if (cancelled || preferencesRevision.current !== startRevision || !body || typeof body !== 'object') return;
        preferencesSynced.current = true;
        if (body.preferences) {
          const sanitized = sanitizeUserPreferences(body.preferences);
          setUserPreferences(sanitized);
          saveStoredPreferences(sanitized);
          if (currentTicketRef.current === null && !manualGeneratorChoice.current && !generatorIsAnimatingRef.current) {
            setGeneratorMode(sanitized.defaultGenMode);
            const nextPkg = PACKAGES.find(item => item.id === sanitized.defaultPackageId);
            if (nextPkg) setGeneratorPkg(nextPkg);
          }
          return;
        }
        if (hasStoredPreferences()) {
          const localPrefs = loadStoredPreferences();
          try {
            const migrateRes = await apiFetch('/api/data/preferences', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(localPrefs),
            });
            if (cancelled || preferencesRevision.current !== startRevision || !migrateRes.ok) return;
            const migrated = await migrateRes.json().catch(() => null);
            if (cancelled || preferencesRevision.current !== startRevision) return;
            if (migrated?.preferences) {
              const sanitized = sanitizeUserPreferences(migrated.preferences);
              setUserPreferences(sanitized);
              saveStoredPreferences(sanitized);
            }
          } catch {
            // Best-effort migration; retain cached local preferences on transient error.
          }
        }
      })
      .catch(() => {
        // Keep cached local preferences when offline or temporarily unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [localDataReady, setGeneratorMode, setGeneratorPkg]);

  // Fetch initial data based on active page
  useEffect(() => {
    if (activePage === 'settings' || localDataStatus === 'checking') return;
    if (localDataStatus === 'unavailable') return;

    if (activePage === 'backtest') {
      void loadBacktestResults();
      void fetchHistory(1, false, true);
      return;
    }

    if (activePage === 'trends') {
      void fetchHistory(1, false, true);
      void loadTrendAnalysisData();
      return;
    }

    void fetchHistory(1, false, activePage === 'history');
    if (activePage === 'history') void loadBacktestResults();
    else void loadDrawResults({ silent: true });
  }, [activePage, fetchHistory, loadBacktestResults, loadDrawResults, loadTrendAnalysisData, localDataStatus]);

  // Backtest prefill
  const [backtestPrefill, setBacktestPrefill] = useState<GeneratedBacktestPrefill | null>(null);
  const backtestRequestId = useRef(0);

  const generatedBacktestDateBounds = useMemo(
    () => getBacktestDateBounds([...lotteryResults, ...backtestLotteryResults]),
    [lotteryResults, backtestLotteryResults],
  );

  const getRecordBacktestAvailability = useCallback(
    (record: HistoryRecord) => getGeneratedBacktestAvailability(toCalendarDate(record.created_at), generatedBacktestDateBounds),
    [generatedBacktestDateBounds],
  );

  const openGeneratedBacktest = useCallback(
    (record: HistoryRecord) => {
      const draws = parseHistoryRecord(record);
      if (draws.length === 0) {
        setNoticeMessage('这条生成记录没有可识别的号码，暂时无法回测。');
        return;
      }

      let metadata: { pkg?: string; source?: string; additional?: boolean } = {};
      try {
        metadata = JSON.parse(record.excluded || '{}');
      } catch {
        // ignore
      }
      const purchaseDate = toCalendarDate(record.created_at);
      if (!purchaseDate) {
        setNoticeMessage('这条生成记录的时间无法识别，暂时无法确定回测起点。');
        return;
      }

      const availability = getGeneratedBacktestAvailability(purchaseDate, generatedBacktestDateBounds);
      if (availability.status === 'pending') {
        setNoticeMessage(
          `这条记录生成于 ${purchaseDate}，当前官方开奖数据更新至 ${availability.dataEndDate}。待下一期开奖同步后，一键回测会自动恢复可用。`,
        );
        return;
      }
      if (availability.status === 'unavailable') {
        setNoticeMessage('官方开奖数据尚未就绪，暂时无法确定这条记录的回测起点。请刷新开奖数据后再试。');
        return;
      }

      backtestRequestId.current += 1;
      const sourceLabel = metadata.source
        ? sourceLabels[metadata.source as GenerationSource] || metadata.source
        : '本地生成';
      setBacktestPrefill({
        requestId: backtestRequestId.current,
        recordId: record.id,
        label: `${metadata.pkg || '生成记录'} · ${sourceLabel} · ${purchaseDate}`,
        createdAt: record.created_at,
        purchaseDate,
        draws,
        additional: metadata.additional === true,
        startFromRecordDate: true,
      });
      navigateTo('backtest');
    },
    [generatedBacktestDateBounds, navigateTo],
  );

  // Trends data
  const trendData = useMemo(() => {
    const fCounts = getFrequency(35, 'front', lotteryResults);
    const bCounts = getFrequency(12, 'back', lotteryResults);
    return Array.from({ length: 35 }, (_, i) => ({
      num: String(i + 1).padStart(2, '0'),
      frontFreq: fCounts[i + 1] || 0,
      backFreq: i < 12 ? bCounts[i + 1] || 0 : null,
    }));
  }, [lotteryResults]);

  const historicalPrizeSummary = useMemo(
    () => buildHistoricalPrizeTrendSummary(history, trendLotteryResults || lotteryResults),
    [history, trendLotteryResults, lotteryResults],
  );

  const syncState = useMemo(() => {
    if (localDataStatus === 'checking') return { label: '检查中', ready: false };
    if (localDataStatus === 'ready') return { label: '本地就绪', ready: true };
    return { label: '未连接', ready: false };
  }, [localDataStatus]);

  const handleGenerate = useCallback(() => {
    generator.generateLotto({
      lotteryResults,
      localDataReady,
      onRecordPersisted: prependHistoryRecord,
      onUpdateOfficialHistory: persistOfficialResults,
      onError: msg => setNoticeMessage(msg),
    });
  }, [generator, localDataReady, lotteryResults, persistOfficialResults, prependHistoryRecord]);

  return (
      <AppShell
        activePage={activePage}
        syncLabel={syncState.label}
        syncReady={localDataReady}
        onNavigate={navigateTo}
      >
        {pageDataPending && <PageLoading label="正在读取账本与开奖数据" />}
        {activePage !== 'settings' && pageDataError && <div role="alert" className="mb-4 rounded-xl border border-red-500/20 p-4 text-sm">{pageDataError}<button className="toolbar-button ml-3" onClick={() => setDataRetry(n => n + 1)}>重试连接</button></div>}
        {historyWarning && activePage !== 'settings' && <p className="mb-4 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs" role="status">{historyWarning}</p>}
        {activePage === 'workbench' && pageHasData && (
          <WorkbenchPage
            generator={workbenchGenerator}
            history={history}
            lotteryResults={lotteryResults}
            isFetchingResults={isFetchingResults}
            localDataReady={localDataReady}
            dataError={dataError || historyError || officialHistoryError}
            expandedHistoryIds={expandedHistoryIds}
            showMetricsBadge={userPreferences.showMetricsBadge}
            copyFormatDetail={userPreferences.copyFormatDetail}
            onRefreshDraws={() => loadDrawResults({ force: true })}
            onGenerate={handleGenerate}
            onShowCustomPurchase={() => setShowCustomPurchase(true)}
            onNavigate={navigateTo}
            onToggleExpand={toggleExpand}
            onDeleteRecord={id => setDeleteTarget(history.find(record => record.id === id) || null)}
            onTogglePurchased={togglePurchased}
            onBacktestGenerated={openGeneratedBacktest}
            getBacktestAvailability={getRecordBacktestAvailability}
            onMarkPurchased={(id, option) => togglePurchased(id, false, option)}
          />
        )}

        {activePage === 'history' && pageHasData && (
          <HistoryLedgerPage
            history={history}
            lotteryResults={backtestLotteryResults}
            isFetchingResults={isFetchingResults}
            isFetchingHistory={isFetchingHistory}
            hasMoreHistory={hasMoreHistory}
            onRefresh={() => { void loadBacktestResults({ force: true }); void fetchHistory(1, false, true); }}
            onLoadMore={loadMoreHistory}
            onSaveActualPrize={updateActualPrize}
            onBacktestGenerated={openGeneratedBacktest}
            getBacktestAvailability={getRecordBacktestAvailability}
          />
        )}

        {activePage === 'backtest' && pageHasData && (
          <Suspense fallback={<PageLoading />}>
            <CustomBacktestPage
              lotteryResults={backtestLotteryResults}
              isFetchingResults={isFetchingResults}
              generatedRecords={history}
              isFetchingHistory={isFetchingHistory}
              dataError={dataError || historyError || officialHistoryError}
              onRefresh={() => loadBacktestResults({ force: true })}
              prefill={backtestPrefill}
              onPrefillConsumed={() => setBacktestPrefill(null)}
              defaultYears={userPreferences.backtestDefaultYears}
              defaultMajorPrizeThreshold={userPreferences.backtestMajorPrizeThreshold}
              defaultAdditional={userPreferences.backtestDefaultAdditional}
            />
          </Suspense>
        )}

        {activePage === 'trends' && pageHasData && (
          <Suspense fallback={<PageLoading />}>
            <TrendAnalysisPage
              trendData={trendData}
              lotteryResults={lotteryResults}
              isFetchingResults={isFetchingResults || isFetchingTrendData || isFetchingHistory || (!historyComplete && !historyError) || (trendLotteryResults === null && !officialHistoryError)}
              dataError={dataError || historyError || officialHistoryError}
              historicalPrizeSummary={historicalPrizeSummary}
              onLoadDrawResults={() => { void loadTrendAnalysisData({ force: true }); void fetchHistory(1, false, true); }}
            />
          </Suspense>
        )}

        {activePage === 'settings' && (
          <Suspense fallback={<PageLoading />}>
            <SettingsPage
              theme={theme}
              historyApiUrl={historyApiUrl}
              onThemeChange={setTheme}
              onBack={() => navigateTo('workbench')}
              onSaveHistoryApi={url => {
                localStorage.setItem('HISTORY_API_URL', url);
                setHistoryApiUrl(url);
              }}
              preferences={userPreferences}
              onSavePreferences={handleSavePreferences}
            />
          </Suspense>
        )}

        <Suspense fallback={null}>
          {deleteTarget && <ConfirmDeleteDialog record={deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={async () => { const id = deleteTarget.id; const deleted = await deleteRecord(id); if (deleted) generator.clearDeletedTicket(id); return deleted; }} />}
          {showCustomPurchase && (
            <CustomPurchaseDialog
              onClose={() => setShowCustomPurchase(false)}
              onSave={async p => {
                await saveCustomPurchase(p);
                setShowCustomPurchase(false);
              }}
            />
          )}
          {noticeMessage && (
            <NoticeDialog
              title="操作未完成"
              message={noticeMessage}
              onClose={() => setNoticeMessage(null)}
            />
          )}
        </Suspense>
      </AppShell>
  );
}
