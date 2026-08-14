import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { Dices, CheckCircle2, Database, Sparkles, BarChart3, Activity, RefreshCw } from 'lucide-react';
import AppShell, { type AppPage } from './components/AppShell';
import HistoryLedgerPage from './components/HistoryLedgerPage';
import RecentHistoryPanel from './components/RecentHistoryPanel';
import type { Theme } from './components/SettingsPage';
import { compactAiResults } from './shared/ai';
import { generateCoverageDraws } from './shared/coverage-core.js';
import { extractCompleteOfficialResultList, extractOfficialResultList, mergeOfficialResults, readStoredOfficialResults } from './shared/official-history';
import {
  PACKAGES,
  findPackageByStoredValue,
  formatNumber,
  getPackagePurchaseOptions,
  type DrawSet,
  type GenMode,
  type LottoResult,
  type PackageDef,
  type PurchaseOption,
} from './shared/lottery';

const NoticeDialog = lazy(() => import('./components/NoticeDialog'));
const CustomBacktestPage = lazy(() => import('./components/CustomBacktestPage'));
const SettingsPage = lazy(() => import('./components/SettingsPage'));
const TrendModal = lazy(() => import('./components/TrendModal'));



// Setup initialization
const localHistoryApiUrl = localStorage.getItem('HISTORY_API_URL') || '';

const pageFromPath = (): AppPage => {
  if (window.location.pathname.startsWith('/settings')) return 'settings';
  if (window.location.pathname.startsWith('/backtest')) return 'backtest';
  if (window.location.pathname.startsWith('/history')) return 'history';
  return 'workbench';
};

interface HistoryRecord {
  id: string;
  front: string; 
  back: string;  
  excluded: string; 
  purchased: boolean;
  created_at: string;
  user_id?: string;
}

type GenerationSource = 'random_local' | 'weighted_local' | 'iching_local' | 'local_fallback' | 'custom_llm' | 'gemini' | 'coverage_engine';
type LocalDataStatus = 'checking' | 'ready' | 'unavailable';

const sourceLabels: Record<GenerationSource, string> = {
  random_local: '本地随机',
  weighted_local: '本地走势',
  iching_local: '本地易经',
  local_fallback: '本地回退',
  custom_llm: 'AI 推演',
  gemini: 'Gemini 推演',
  coverage_engine: '联合覆盖',
};

export default function App() {
  const [currentDraws, setCurrentDraws] = useState<DrawSet[]>([]);
  const [currentSource, setCurrentSource] = useState<GenerationSource | null>(null);
  const [currentSourceDetail, setCurrentSourceDetail] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [isAnimating, setIsAnimating] = useState(false);
  
  const [mode, setMode] = useState<GenMode>('random');
  const [pkg, setPkg] = useState<PackageDef>(PACKAGES[0]);

  const [activePage, setActivePage] = useState<AppPage>(pageFromPath);
  const [showTrendModal, setShowTrendModal] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  
  const [lotteryResults, setLotteryResults] = useState<LottoResult[]>([]);
  const [backtestLotteryResults, setBacktestLotteryResults] = useState<LottoResult[]>([]);
  const [isFetchingResults, setIsFetchingResults] = useState(false);
  
  const [localDataStatus, setLocalDataStatus] = useState<LocalDataStatus>('checking');
  const [dataError, setDataError] = useState<string | null>(null);
  const historyRequestId = useRef(0);
  const localDataReady = localDataStatus === 'ready';
  
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Set<string>>(new Set());
  
  const [historyPage, setHistoryPage] = useState(1);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [isFetchingHistory, setIsFetchingHistory] = useState(false);
  const HISTORY_PAGE_SIZE = 50;
  type LoadDrawResultsOptions = { silent?: boolean; force?: boolean };

  const toggleExpand = (id: string, e: any) => {
     e.stopPropagation();
     setExpandedHistoryIds(prev => {
        const next = new Set(prev);
        if (next.has(id)) {
           next.delete(id);
        } else {
           next.add(id);
        }
        return next;
     });
  };

  // Theme support
  const [theme, setTheme] = useState<Theme>((localStorage.getItem('theme') as Theme) || 'system');
  
  useEffect(() => {
    const applyTheme = () => {
      const isDark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      if (isDark) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    };
    applyTheme();
    localStorage.setItem('theme', theme);
    
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => { if(theme === 'system') applyTheme(); };
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, [theme]);

  // Settings State
  const [historyApiUrl, setHistoryApiUrl] = useState(localHistoryApiUrl);
  useEffect(() => {
    try {
      localStorage.removeItem('SUPABASE_URL');
      localStorage.removeItem('SUPABASE_KEY');
      Object.keys(localStorage)
        .filter(key => key.startsWith('sb-') && key.endsWith('-auth-token'))
        .forEach(key => localStorage.removeItem(key));
    } catch (error) {
      console.warn('无法清理旧云端会话，继续初始化本地数据库。', error);
    }

    let cancelled = false;
    fetch('/api/data/status', { cache: 'no-store' })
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
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const handlePopState = () => setActivePage(pageFromPath());
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const fetchOfficialHistory = async () => {
    const localData = readStoredOfficialResults(localStorage);
    let mergedResults = localData;
    if (localData.length > 0) {
      setLotteryResults(localData);
    }



    return mergedResults;
  };

  const persistOfficialResults = async (results: LottoResult[]) => {
    const merged = mergeOfficialResults(results, lotteryResults, readStoredOfficialResults(localStorage));
    if (merged.length === 0) return;

    setLotteryResults(merged);
    localStorage.setItem('official_lottery_results', JSON.stringify(merged));


  };

  useEffect(() => {
    if (activePage === 'settings' || localDataStatus === 'checking') return;
    if (localDataStatus === 'unavailable') {
      setHistory([]);
      setHasMoreHistory(false);
      return;
    }

    if (activePage === 'backtest') {
      void loadBacktestResults();
      return;
    }

    void fetchHistory(1, false, activePage === 'history');
    let cancelled = false;
    fetchOfficialHistory().finally(() => {
      if (!cancelled) loadDrawResults({ silent: true });
    });
    return () => { cancelled = true; };
  }, [activePage, localDataStatus]);

  // Fetch missing prizeInfo for purchased records
  useEffect(() => {
    if (lotteryResults.length === 0 || history.length === 0) return;

    const purchasedRecords = history.filter(r => r.purchased);
    if (purchasedRecords.length === 0) return;

    let updated = false;
    const fetchMissing = async () => {
      for (const record of purchasedRecords) {
        let meta: any = {};
        try { meta = JSON.parse(record.excluded || '{}'); } catch(e){}
        const recDate = meta.date || record.created_at;
        
        // Find if this record matches any draw
        const drawDateTarget = new Date(recDate);
        drawDateTarget.setHours(0,0,0,0);
        
        let targetResult = lotteryResults.find(r => r.lotteryDrawTime === recDate);
        if (!targetResult) {
          targetResult = lotteryResults.find(r => {
            const resDateStr = r.lotteryDrawTime.split(' ')[0] || r.lotteryDrawTime;
            return resDateStr >= recDate && resDateStr <= new Date(drawDateTarget.getTime() + 3*24*60*60*1000).toISOString().split('T')[0];
          });
        }
        
        if (targetResult) {
          const targetIdx = lotteryResults.findIndex(r => r.lotteryDrawNum === targetResult!.lotteryDrawNum);
          const previousResult = lotteryResults[targetIdx + 1];

          for (const resItem of [targetResult, previousResult]) {
            if (resItem && (!resItem.poolBalanceAfterdraw || resItem.poolBalanceAfterdraw === '0')) {
              try {
                const res = await fetch(`/api/lottery/prizeInfo?drawNum=${resItem.lotteryDrawNum}`);
                if (res.ok) {
                  const data = await res.json();
                  if (data.poolBalanceAfterdraw) {
                     resItem.poolBalanceAfterdraw = data.poolBalanceAfterdraw;
                     updated = true;
                  } else {
                     resItem.poolBalanceAfterdraw = '0'; // Avoid infinite loop
                  }
                }
              } catch(e) {}
            }
          }
        }
      }

      if (updated) {
        setLotteryResults([...lotteryResults]);
        localStorage.setItem('official_lottery_results', JSON.stringify(lotteryResults));
      }
    };

    fetchMissing();
  }, [lotteryResults.length, history.length]);

  const fetchHistory = async (page = 1, append = false, loadAll = false) => {
    const requestId = ++historyRequestId.current;
    if (!localDataReady) {
      if (localDataStatus === 'unavailable') {
        setDataError('本地数据库不可用，历史账本不会切换到其他数据源');
      }
      return;
    }

    setIsFetchingHistory(true);
    try {
      const pageSize = loadAll ? 5000 : HISTORY_PAGE_SIZE;
      const offset = loadAll ? 0 : (page - 1) * HISTORY_PAGE_SIZE;
      const response = await fetch(`/api/history?limit=${pageSize}&offset=${offset}`, { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `读取本地账本失败 (${response.status})`);
      if (requestId !== historyRequestId.current) return;

      const loadedRecords = (body.records || []) as HistoryRecord[];
      if (append) {
        setHistory(previous => {
          const records = new Map<string, HistoryRecord>(previous.map(item => [item.id, item]));
          loadedRecords.forEach(item => records.set(item.id, item));
          return Array.from(records.values()).sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
        });
      } else {
        setHistory(loadedRecords);
      }
      setHasMoreHistory(body.hasMore === true);
      setHistoryPage(page);
      setDataError(null);
    } catch (error) {
      if (requestId === historyRequestId.current) {
        setDataError(error instanceof Error ? error.message : '读取本地账本失败');
      }
    } finally {
      if (requestId === historyRequestId.current) {
        setIsFetchingHistory(false);
      }
    }
  };

  const loadMoreHistory = () => {
    if (!isFetchingHistory && hasMoreHistory) {
       fetchHistory(historyPage + 1, true);
    }
  };

  const loadBacktestResults = async ({ force = false }: { force?: boolean } = {}) => {
    setIsFetchingResults(true);
    try {
      const response = await fetch(force ? '/api/lottery/history?force=1' : '/api/lottery/history', { cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || '完整开奖历史加载失败');
      const completeResults = extractCompleteOfficialResultList(payload);
      if (completeResults.length === 0) throw new Error('数据库中没有可回测的开奖数据');
      setBacktestLotteryResults(completeResults);
      setDataError(null);
      return completeResults;
    } catch (error) {
      setDataError(error instanceof Error ? error.message : '完整开奖历史加载失败');
      return [];
    } finally {
      setIsFetchingResults(false);
    }
  };
  const loadDrawResults = async ({ silent = false, force = false }: LoadDrawResultsOptions = {}) => {
    if (!silent) setIsFetchingResults(true);
    let resultsList: LottoResult[] = [];

    // 0. Try custom user-configured API URL first when this is not a forced backend refresh.
    if (!force && historyApiUrl) {
      try {
        const res = await fetch(historyApiUrl);
        if (res.ok) {
          const data = await res.json();
          resultsList = extractOfficialResultList(data);
        }
      } catch (err) {
        console.warn("Custom History API failed", err);
      }
    }
    
    // 1. First try the local proxy (Works in Vite dev, Express, and Netlify via netlify.toml)
    if (resultsList.length === 0) {
      try {
        const res = await fetch(force ? '/api/lottery/history?force=1' : '/api/lottery/history');
        if (res.ok) {
          const data = await res.json();
          resultsList = extractOfficialResultList(data);
        }
      } catch (err) {
        console.warn("Local API proxy failed, falling back to JSONP", err);
      }
    }
    
    // 2. Attempt JSONP fallback (Bypasses some CORS and WAF)
    if (resultsList.length === 0) {
        try {
          resultsList = await new Promise<LottoResult[]>((resolve, reject) => {
            const callbackName = 'jsonp_callback_' + Math.round(1000000 * Math.random());
            const timeout = setTimeout(() => {
               cleanup();
               reject(new Error('JSONP timeout'));
            }, 5000);
            
            const cleanup = () => {
               clearTimeout(timeout);
               delete (window as any)[callbackName];
               const el = document.getElementById(callbackName);
               if (el) document.body.removeChild(el);
            };

            (window as any)[callbackName] = (data: any) => {
                cleanup();
                const parsed = extractOfficialResultList(data);
                if (parsed.length > 0) {
                   resolve(parsed);
                } else {
                   reject(new Error('Invalid JSONP data'));
                }
            };
            
            const script = document.createElement('script');
            script.id = callbackName;
            script.src = `https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85&provinceId=0&pageSize=50&isVerify=1&pageNo=1&callback=${callbackName}`;
            script.onerror = () => {
                cleanup();
                reject(new Error('JSONP failed'));
            };
            document.body.appendChild(script);
          });
        } catch (e) {
           console.warn("JSONP failed, trying raw CORS proxy", e);
        }
    }
    
    // 3. Last resort: CORS proxy services
    if (resultsList.length === 0) {
      const proxies = [
        `https://api.allorigins.win/raw?url=${encodeURIComponent('https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85&provinceId=0&pageSize=50&isVerify=1&pageNo=1')}`,
        `https://corsproxy.io/?${encodeURIComponent('https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85&provinceId=0&pageSize=50&isVerify=1&pageNo=1')}`
      ];
      
      for (const pxUrl of proxies) {
          try {
            const res = await fetch(pxUrl);
            if (res.ok) {
               const data = await res.json();
               const parsed = extractOfficialResultList(data);
               if (parsed.length > 0) {
                  resultsList = parsed;
                  break; 
               }
            }
          } catch(e) {
             console.warn("CORS proxy failed", pxUrl, e);
          }
      }
    }

    if (resultsList.length > 0) {
       await persistOfficialResults(resultsList);
    }
    
    if (!silent) setIsFetchingResults(false);
    return resultsList;
  };

  const togglePurchased = async (id: string, currentStatus: boolean, purchaseOption?: PurchaseOption) => {
    // Optimistically update
    const purchased_at = !currentStatus ? new Date().toISOString() : undefined;
    const newHistory = history.map(h => {
      if (h.id === id) {
        let meta: any = {};
        try { meta = JSON.parse(h.excluded || '{}'); } catch(e){}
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
           }
           delete meta.additional;
        }
        return { ...h, purchased: !currentStatus, excluded: JSON.stringify(meta) };
      }
      return h;
    });
    setHistory(newHistory);
    
    if (!localDataReady) {
      setDataError('本地数据库不可用，无法更新实购状态');
      setHistory(history);
      return;
    }

    try {
      const itemToUpdate = newHistory.find(h => h.id === id);
      const response = await fetch(`/api/history/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purchased: !currentStatus, excluded: itemToUpdate?.excluded }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || '更新本地记录失败');
      setDataError(null);
    } catch (error) {
      setDataError(error instanceof Error ? error.message : '更新本地记录失败');
      setHistory(history);
    }
  };

  const deleteRecord = async (id: string) => {
    // Optimistically update
    const newHistory = history.filter(h => h.id !== id);
    setHistory(newHistory);
    
    if (!localDataReady) {
      setDataError('本地数据库不可用，无法删除历史记录');
      setHistory(history);
      return;
    }

    try {
      const response = await fetch(`/api/history/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || '删除本地记录失败');
      setDataError(null);
    } catch (error) {
      setDataError(error instanceof Error ? error.message : '删除本地记录失败');
      setHistory(history);
    }
  };
  const markLatestAsPurchased = (purchaseOption: PurchaseOption) => {
    if (history.length > 0 && !history[0].purchased) {
      togglePurchased(history[0].id, false, purchaseOption);
    }
  };

  const getFrequency = (max: number, type: 'front'|'back', results: LottoResult[] = lotteryResults) => {
    const counts = Array(max + 1).fill(1); 
    results.forEach(r => {
      const nums = r.lotteryDrawResult.split(' ');
      const slice = type === 'front' ? nums.slice(0, 5) : nums.slice(5, 7);
      slice.forEach(n => counts[parseInt(n, 10)]++);
    });
    return counts;
  };

  const getRandomWeighted = (max: number, count: number, type: 'front'|'back', results: LottoResult[] = lotteryResults) => {
    const weights = getFrequency(max, type, results);
    const result: number[] = [];
    const available = Array.from({length: max}, (_, i) => i + 1);
    
    for(let i=0; i<count; i++) {
       if(available.length === 0) break;
       const totalW = available.reduce((sum, n) => sum + weights[n], 0);
       let r = Math.random() * totalW;
       for(let j=0; j<available.length; j++) {
         const w = weights[available[j]];
         if (r <= w) {
            result.push(available[j]);
            available.splice(j, 1);
            break;
         }
         r -= w;
       }
    }
    return result.sort((a,b) => a-b);
  };

  const getRandomStandard = (max: number, count: number) => {
    const numbers = Array.from({ length: max }, (_, i) => i + 1);
    const result: number[] = [];
    for (let i = 0; i < count; i++) {
      if (numbers.length === 0) break;
      const randomIndex = Math.floor(Math.random() * numbers.length);
      result.push(numbers[randomIndex]);
      numbers.splice(randomIndex, 1);
    }
    return result.sort((a, b) => a - b);
  };

  const getIChingNumber = (max: number, count: number) => {
      const numbers = Array.from({ length: max }, (_, i) => i + 1);
      const result: number[] = [];
      const timestamp = Date.now();
      numbers.sort((a,b) => (Math.sin(a * timestamp) - Math.cos(b * timestamp)));
      for (let i = 0; i < count; i++) {
        if (numbers.length === 0) break;
        const randomIndex = Math.floor(Math.random() * numbers.length);
        result.push(numbers[randomIndex]);
        numbers.splice(randomIndex, 1);
      }
      return result.sort((a, b) => a - b);
  };

  const generateLotto = async () => {
    if (isAnimating) return;
    if (!localDataReady) {
      setNoticeMessage(localDataStatus === 'checking' ? '正在检查本地数据库，请稍后再试。' : '本地数据库不可用，已停止生成以避免记录丢失。');
      return;
    }
    setIsAnimating(true);
    
    let activeResults = lotteryResults;
    if (mode === 'stats') {
      const refreshedResults = await loadDrawResults({ silent: true });
      if (refreshedResults.length > 0) {
        activeResults = refreshedResults;
      }
    }
    
    setTimeout(async () => {
      try {
        let finalDraws: DrawSet[] = [];
        let generationSource: GenerationSource | null = null;
        let generationSourceDetail: string | null = null;
        const isStats = mode === 'stats' && activeResults.length > 0;
        const isIChing = mode === 'iching';

        if (isStats || isIChing) {
          try {
            const res = await fetch('/api/ai/generate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mode, pkg, results: compactAiResults(activeResults) }),
            });

            if (res.ok) {
              const data = await res.json();
              const serverHistory = extractOfficialResultList(data?.historyResults);
              if (serverHistory.length > 0) {
                activeResults = serverHistory;
                await persistOfficialResults(serverHistory);
              }
              if (Array.isArray(data?.draws)) {
                finalDraws = data.draws;
                generationSource = data.source === 'coverage_engine'
                  ? 'coverage_engine'
                  : data.source === 'custom_llm' || data.source === 'gemini'
                    ? data.source
                    : 'custom_llm';
                const supplementedCount = Number(data?.postProcess?.supplementedCount) || 0;
                const coverage = data?.postProcess?.coverage;
                if (generationSource === 'coverage_engine') {
                  generationSourceDetail = `${data.strategyVersion || 'coverage-any-prize-v2'} · 历史概率权重 ${Math.round((Number(coverage?.trendWeight) || 0) * 100)}% · 前区覆盖 ${coverage?.uniqueFrontCount ?? '-'} 个 / 后区 ${coverage?.uniqueBackCount ?? '-'} 个`;
                } else {
                  const provider = generationSource === 'custom_llm' ? 'LLM_API_URL' : 'GEMINI_API_KEY';
                  generationSourceDetail = supplementedCount > 0
                    ? `${provider}，服务端校验后补足 ${supplementedCount} 注`
                    : `${provider}，服务端校验通过`;
                }
              }
            } else {
              const errStr = await res.text();
              generationSourceDetail = `AI接口返回 ${res.status}: ${errStr.slice(0, 220)}`;
              if (res.status !== 503) {
                console.warn('AI generation failed:', errStr);
              }
            }
          } catch (err) {
            generationSourceDetail = err instanceof Error ? err.message : String(err);
            console.warn('Server AI generation unavailable, falling back to local generation', err);
          }
        }

        if (finalDraws.length === 0) {
          const newDraws: DrawSet[] = [];
          if (isStats) {
            const optimized = generateCoverageDraws({ pkg, results: activeResults });
            newDraws.push(...optimized.draws);
            generationSource = 'coverage_engine';
            generationSourceDetail = `${optimized.strategyVersion} · 浏览器安全回退 · 历史概率权重 ${Math.round(optimized.diagnostics.trendWeight * 100)}%`;
          } else pkg.configs.forEach(config => {
            for(let i = 0; i < config.count; i++) {
              let fNums, bNums;
              if (isIChing) {
                  fNums = getIChingNumber(35, config.f);
                  bNums = getIChingNumber(12, config.b);
              } else {
                  fNums = getRandomStandard(35, config.f);
                  bNums = getRandomStandard(12, config.b);
              }
              newDraws.push({ front: fNums, back: bNums });
            }
          });
          finalDraws = newDraws;
          generationSource = generationSource || (isIChing ? 'local_fallback' : 'random_local');
        }

        setCurrentDraws(finalDraws);
        setCurrentSource(generationSource);
        setCurrentSourceDetail(generationSourceDetail);
        setIsAnimating(false);

        const tempId = String(Date.now());
        const record = {
          front: JSON.stringify(finalDraws),
          back: '[]', 
          excluded: JSON.stringify({ mode: mode, package_id: pkg.id, pkg: pkg.name, price: pkg.price, additional: false, source: generationSource, source_detail: generationSourceDetail }),
          purchased: false,
        };

        const newLocalRecord = { ...record, id: tempId, created_at: new Date().toISOString() };
        const updated = [newLocalRecord as HistoryRecord, ...history].slice(0, 50);
        setHistory(updated);

        try {
          const response = await fetch('/api/history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(record),
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data.error || '写入本地历史失败');
          setHistory(previous => previous.map(item => item.id === tempId ? data : item));
          setDataError(null);
        } catch (error) {
          const message = error instanceof Error ? error.message : '未知错误';
          setDataError('本地历史保存失败: ' + message);
        }
      } catch (err: any) {
         setIsAnimating(false);
         setNoticeMessage("大模型推算过程发生了异常：" + err.message);
      }
    }, 500); 
  };

  const saveHistoryApi = (url: string) => {
    localStorage.setItem('HISTORY_API_URL', url);
    setHistoryApiUrl(url);
  };

  const navigateTo = (page: AppPage) => {
    const path = page === 'workbench' ? '/' : `/${page}`;
    window.history.pushState({}, '', path);
    setActivePage(page);
  };

  const updateActualPrize = async (id: string, amount: number | null) => {
    const previousHistory = history;
    const nextHistory = history.map(record => {
      if (record.id !== id) return record;
      let metadata: Record<string, unknown> = {};
      try { metadata = JSON.parse(record.excluded || '{}'); } catch {}
      if (amount == null) delete metadata.actual_prize;
      else metadata.actual_prize = amount;
      return { ...record, excluded: JSON.stringify(metadata) };
    });
    setHistory(nextHistory);

    const updatedRecord = nextHistory.find(record => record.id === id);
    if (!updatedRecord) return;
    if (!localDataReady) {
      setHistory(previousHistory);
      setDataError('本地数据库不可用，无法保存实际奖金');
      throw new Error('本地数据库不可用');
    }

    const response = await fetch(`/api/history/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ excluded: updatedRecord.excluded }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setHistory(previousHistory);
      setDataError(`实际奖金保存失败: ${body.error || response.status}`);
      throw new Error(body.error || '实际奖金保存失败');
    }
    setDataError(null);
  };

  const trendData = (() => {
    const fCounts = getFrequency(35, 'front');
    const bCounts = getFrequency(12, 'back');
    const combined = [];
    for(let i=1; i<=35; i++) {
       combined.push({ 
         num: formatNumber(i), 
         frontFreq: fCounts[i] || 0,
         backFreq: i <= 12 ? (bCounts[i] || 0) : null 
       });
    }
    return combined;
  })();

  const latestResult = lotteryResults[0];
  const latestRecordPackage = (() => {
    if (!history[0]) return pkg;
    try {
      const metadata = JSON.parse(history[0].excluded || '{}');
      return findPackageByStoredValue(metadata.package_id, metadata.pkg) || pkg;
    } catch {
      return pkg;
    }
  })();
  const latestPurchaseOptions = getPackagePurchaseOptions(latestRecordPackage);
  const sourceIsAi = currentSource === 'custom_llm' || currentSource === 'gemini' || currentSource === 'coverage_engine';
  const syncState = localDataStatus === 'ready'
    ? { label: '本地数据库', tone: 'text-emerald-600 bg-emerald-500/10 border-emerald-500/25', icon: Database }
    : localDataStatus === 'checking'
      ? { label: '检查本地数据库', tone: 'text-sky-600 bg-sky-500/10 border-sky-500/25', icon: Database }
      : { label: '本地数据库异常', tone: 'text-red-600 bg-red-500/10 border-red-500/25', icon: Database };
  if (activePage === 'settings') {
    return (
      <AppShell
        activePage={activePage}
        syncLabel={syncState.label}
        syncReady={localDataReady}
        onNavigate={navigateTo}
        onOpenTrends={() => setShowTrendModal(true)}
      >
        <Suspense fallback={<div className="app-bg min-h-[100dvh]" />}>
          <SettingsPage
            theme={theme}
            historyApiUrl={historyApiUrl}
            onThemeChange={setTheme}
            onSaveHistoryApi={saveHistoryApi}
            onBack={() => navigateTo('workbench')}
          />
        </Suspense>
        {showTrendModal && (
          <Suspense fallback={null}>
            <TrendModal
              trendData={trendData}
              lotteryResults={lotteryResults}
              isFetchingResults={isFetchingResults}
              onClose={() => setShowTrendModal(false)}
              onLoadDrawResults={() => loadDrawResults()}
            />
          </Suspense>
        )}
      </AppShell>
    );
  }

  if (activePage === 'history') {
    return (
      <AppShell
        activePage={activePage}
        syncLabel={syncState.label}
        syncReady={localDataReady}
        onNavigate={navigateTo}
        onOpenTrends={() => setShowTrendModal(true)}
      >
        <HistoryLedgerPage
          history={history}
          lotteryResults={lotteryResults}
          isFetchingResults={isFetchingResults}
          isFetchingHistory={isFetchingHistory}
          hasMoreHistory={hasMoreHistory}
          onRefresh={() => loadDrawResults({ force: true })}
          onLoadMore={loadMoreHistory}
          onSaveActualPrize={updateActualPrize}
        />
        {showTrendModal && (
          <Suspense fallback={null}>
            <TrendModal
              trendData={trendData}
              lotteryResults={lotteryResults}
              isFetchingResults={isFetchingResults}
              onClose={() => setShowTrendModal(false)}
              onLoadDrawResults={() => loadDrawResults()}
            />
          </Suspense>
        )}
      </AppShell>
    );
  }

  if (activePage === 'backtest') {
    return (
      <AppShell
        activePage={activePage}
        syncLabel={syncState.label}
        syncReady={localDataReady}
        onNavigate={navigateTo}
        onOpenTrends={() => setShowTrendModal(true)}
      >
        <Suspense fallback={<div className="app-bg min-h-[100dvh]" />}>
          <CustomBacktestPage
            lotteryResults={backtestLotteryResults}
            isFetchingResults={isFetchingResults}
            dataError={dataError}
            onRefresh={() => loadBacktestResults({ force: true })}
          />
        </Suspense>
        {showTrendModal && (
          <Suspense fallback={null}>
            <TrendModal
              trendData={trendData}
              lotteryResults={lotteryResults}
              isFetchingResults={isFetchingResults}
              onClose={() => setShowTrendModal(false)}
              onLoadDrawResults={() => loadDrawResults()}
            />
          </Suspense>
        )}
      </AppShell>
    );
  }

  return (
    <AppShell
      activePage={activePage}
      syncLabel={syncState.label}
      syncReady={localDataReady}
      onNavigate={navigateTo}
      onOpenTrends={() => setShowTrendModal(true)}
    >
      <div className="workbench-page">
        <header className="page-toolbar">
          <div>
            <h1>推演工作台</h1>
            <p>选择套票与推演模式，生成结果会自动进入历史记录。</p>
          </div>
          <div className="page-toolbar-actions">
            <span className="workbench-latest">
              {latestResult ? <>最新 <strong>{latestResult.lotteryDrawNum}</strong> 期 · {latestResult.lotteryDrawTime}</> : '等待开奖数据'}
            </span>
            <button className="toolbar-button" onClick={() => loadDrawResults({ force: true })} disabled={isFetchingResults}>
              <RefreshCw className={`h-4 w-4 ${isFetchingResults ? 'animate-spin' : ''}`} />
              {isFetchingResults ? '更新中' : '刷新开奖'}
            </button>
          </div>
        </header>

        <main className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-w-0 flex-col gap-5">
            <section className="glass-panel rounded-[28px] p-4 sm:p-5 lg:p-6" aria-label="推演控制">
              <div className="grid gap-5">
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-black tracking-tight text-[var(--text-main)]">选择购买结构</h2>
                      <p className="mt-1 text-sm leading-6 text-[var(--text-muted)]">先定预算和票型，再选择推演方式。</p>
                    </div>
                    <span className="hidden rounded-full border border-red-500/20 bg-red-500/10 px-3 py-1 text-sm font-bold text-red-600 sm:inline-flex">¥ {pkg.price}</span>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {PACKAGES.map(p => (
                      <button
                        key={p.id}
                        onClick={() => setPkg(p)}
                        className={`group min-h-[104px] rounded-[18px] border p-4 text-left transition-all active:scale-[0.99] ${pkg.id === p.id ? 'border-red-500/70 bg-red-500/12 shadow-[0_18px_40px_-28px_rgba(220,38,38,0.72)]' : 'border-[var(--border-card)] bg-[var(--surface-soft)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className={`text-sm font-black ${pkg.id === p.id ? 'text-red-600' : 'text-[var(--text-main)]'}`}>{p.name}</span>
                          <span className="rounded-full border border-red-500/20 bg-red-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-red-600">¥ {p.price}</span>
                        </div>
                        <p className="mt-3 text-xs leading-5 text-[var(--text-muted)]">{p.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-[22px] border border-[var(--border-card)] bg-[var(--surface-soft)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-base font-black text-[var(--text-main)]">开奖数据</h2>
                    <div className="flex items-center gap-2">
                      <button onClick={() => loadDrawResults()} disabled={isFetchingResults} className="inline-flex h-9 items-center gap-2 rounded-full border border-sky-500/20 bg-sky-500/10 px-3 text-xs font-bold text-sky-700 transition-all hover:bg-sky-500/16 active:scale-[0.98] disabled:opacity-50 dark:text-sky-300">
                        <Database className={`h-3.5 w-3.5 ${isFetchingResults ? 'animate-pulse' : ''}`} />
                        {isFetchingResults ? '更新中' : '刷新'}
                      </button>
                      <button onClick={() => setShowTrendModal(true)} className="inline-flex h-9 items-center rounded-full border border-[var(--border-card)] bg-[var(--surface-raised)] px-3 text-xs font-bold text-[var(--text-muted)] transition-all hover:text-[var(--text-main)] active:scale-[0.98]">
                        看走势
                      </button>
                    </div>
                  </div>

                  {latestResult ? (
                    <div className="mt-4">
                      <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-muted)]">
                        <span>第 <strong className="text-[var(--text-main)]">{latestResult.lotteryDrawNum}</strong> 期</span>
                        <span>{latestResult.lotteryDrawTime}</span>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {latestResult.lotteryDrawResult.split(' ').map((n, i) => (
                          <span key={i} className={`flex h-9 w-9 items-center justify-center rounded-full border text-sm font-black ${i < 5 ? 'ball-front' : 'ball-back'}`}>
                            {n}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 rounded-2xl border border-dashed border-[var(--border-card)] bg-[var(--bg-card)] p-4 text-sm leading-6 text-[var(--text-muted)]">
                      联网更新最近 50 期数据后，走势分析会使用官网结果作为参考。
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-stretch">
                <div className="rounded-[22px] border border-[var(--border-card)] bg-[var(--surface-soft)] p-4">
                  <h2 className="text-base font-black text-[var(--text-main)]">推演模式</h2>
                  <div className="mt-3 grid gap-2 md:grid-cols-3">
                    <button onClick={() => setMode('random')} className={`flex min-h-[70px] items-center gap-3 rounded-2xl border px-4 text-left transition-all active:scale-[0.99] ${mode === 'random' ? 'border-[var(--border-strong)] bg-[var(--surface-raised)] text-[var(--text-main)] shadow-sm' : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]'}`}>
                      <Sparkles className="h-5 w-5 shrink-0 text-red-500" />
                      <span className="min-w-0"><strong className="block whitespace-nowrap text-sm">随机漫步</strong><span className="block whitespace-nowrap text-xs">快速生成</span></span>
                    </button>
                    <button onClick={() => setMode('iching')} className={`flex min-h-[70px] items-center gap-3 rounded-2xl border px-4 text-left transition-all active:scale-[0.99] ${mode === 'iching' ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]'}`}>
                      <Activity className="h-5 w-5 shrink-0 text-amber-500" />
                      <span className="min-w-0"><strong className="block whitespace-nowrap text-sm">易经理数</strong><span className="block whitespace-nowrap text-xs">时间扰动</span></span>
                    </button>
                    <button onClick={() => setMode('stats')} className={`flex min-h-[70px] items-center gap-3 rounded-2xl border px-4 text-left transition-all active:scale-[0.99] ${mode === 'stats' ? 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300' : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]'}`}>
                      <BarChart3 className="h-5 w-5 shrink-0 text-sky-500" />
                      <span className="min-w-0"><strong className="block whitespace-nowrap text-sm">走势分析</strong><span className="block whitespace-nowrap text-xs">联合覆盖优化</span></span>
                    </button>
                  </div>
                </div>

                <button
                  onClick={generateLotto}
                  disabled={isAnimating || !localDataReady}
                  className="group relative flex min-h-[104px] w-full items-center justify-center overflow-hidden rounded-[22px] bg-[linear-gradient(135deg,#cf2735,#e44854)] px-5 text-white shadow-[0_22px_55px_-24px_rgba(207,39,53,0.9)] transition-all hover:translate-y-[-1px] active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  <span className="absolute inset-0 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent)] opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                  <Dices className={`relative mr-3 h-7 w-7 ${isAnimating ? 'animate-spin' : ''}`} />
                  <span className="relative text-xl font-black tracking-tight">{isAnimating ? '推演中' : '生成幸运号码'}</span>
                </button>
              </div>
            </section>

            <section className="glass-panel flex min-h-[440px] flex-col rounded-[28px] p-4 sm:p-5 lg:p-6" aria-label="推演结果">
              <div className="flex flex-col gap-3 border-b border-[var(--border-card)] pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-xl font-black tracking-tight text-[var(--text-main)]">推演结果</h2>
                  <p className="mt-1 text-sm text-[var(--text-muted)]">{pkg.name}，共 {currentDraws.length} 组号码</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {currentSource && (
                    <span className={`inline-flex h-8 items-center rounded-full border px-3 text-xs font-bold ${sourceIsAi ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'}`} title={currentSourceDetail || undefined}>
                      {sourceLabels[currentSource]}
                    </span>
                  )}
                  {currentSource === 'local_fallback' && currentSourceDetail && (
                    <span className="max-w-[320px] truncate text-xs text-amber-700 dark:text-amber-300" title={currentSourceDetail}>
                      {currentSourceDetail}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex-1 py-5">
                {currentDraws.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {currentDraws.map((draw, i) => (
                      <div
                        key={`draw-${i}`}
                        className="animate-fade-in rounded-[20px] border border-[var(--border-card)] bg-[var(--surface-soft)] p-4 transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                      >
                        <div className="mb-3 flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-[var(--text-disabled)]">#{formatNumber(i + 1)}</span>
                          <span className="text-xs text-[var(--text-muted)]">{draw.front.length + draw.back.length} 个号</span>
                        </div>
                        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
                          {draw.front.map((num, idx) => (
                            <span key={`front-${idx}`} className="ball-front flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-sm font-black">
                              {formatNumber(num)}
                            </span>
                          ))}
                          <span className="shrink-0 px-1 text-lg font-black text-[var(--text-disabled)]">+</span>
                          {draw.back.map((num, idx) => (
                            <span key={`back-${idx}`} className="ball-back flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-sm font-black">
                              {formatNumber(num)}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex min-h-[300px] flex-col items-center justify-center rounded-[24px] border border-dashed border-[var(--border-card)] bg-[var(--surface-soft)] px-6 text-center">
                    <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--border-card)] bg-[var(--surface-raised)] text-red-500">
                      <Dices className="h-8 w-8" />
                    </div>
                    <h3 className="text-lg font-black text-[var(--text-main)]">等待推演</h3>
                    <p className="mt-2 max-w-[360px] text-sm leading-6 text-[var(--text-muted)]">选择套票和模式后生成号码。结果会自动写入最近记录。</p>
                  </div>
                )}
              </div>

              {currentDraws.length > 0 && (history.length === 0 || !history[0].purchased) && !isAnimating && (
                <div className="border-t border-[var(--border-card)] pt-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <span className="text-xs font-bold text-[var(--text-muted)]">标记实购</span>
                    <div className="grid grid-cols-2 gap-2 sm:flex">
                      {latestPurchaseOptions.map(option => (
                        <button
                          key={option.id}
                          onClick={() => markLatestAsPurchased(option)}
                          className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-[16px] border px-4 text-sm font-black transition-all active:scale-[0.98] ${
                            option.additional
                              ? 'border-amber-500/30 bg-amber-500/12 text-amber-700 hover:bg-amber-500/18 dark:text-amber-300'
                              : 'border-emerald-500/25 bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/18 dark:text-emerald-300'
                          }`}
                          aria-label={`${latestRecordPackage.name}${option.additional ? '追加' : '普通投注'} ¥${option.price}`}
                        >
                          {option.label} ¥{option.price}
                          <CheckCircle2 className="h-4 w-4" />
                        </button>
                      ))}
                    </div>
                    {latestPurchaseOptions.length > 1 && (
                      <span className="text-[11px] leading-5 text-[var(--text-disabled)]">追加每注 +¥1，仅一、二等奖追加 80% 奖金</span>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>

          <RecentHistoryPanel
            history={history}
            dataError={dataError}
            expandedHistoryIds={expandedHistoryIds}
            onOpenHistory={() => navigateTo('history')}
            onToggleExpand={toggleExpand}
            onDeleteRecord={deleteRecord}
            onTogglePurchased={togglePurchased}
          />
        </main>
      </div>

      <Suspense fallback={null}>
          {noticeMessage && (
            <NoticeDialog
              title="操作未完成"
              message={noticeMessage}
              onClose={() => setNoticeMessage(null)}
            />
          )}

      </Suspense>

      {showTrendModal && (
        <Suspense fallback={null}>
          <TrendModal
            trendData={trendData}
            lotteryResults={lotteryResults}
            isFetchingResults={isFetchingResults}
            onClose={() => setShowTrendModal(false)}
            onLoadDrawResults={() => loadDrawResults()}
          />
        </Suspense>
      )}
    </AppShell>
  );
}
