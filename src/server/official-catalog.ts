import type { LottoResult } from '../shared/lottery';
import { normalizeDrawNum, parseAmount, ruleForDraw } from '../shared/prize-rules';

export const OFFICIAL_HISTORY_URL = 'https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry';
export type OfficialPage = { list: LottoResult[]; pageNo: number; pages: number; total: number; pageSize: number };
const prizeNames = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
export function normalizeOfficialDraw(raw: any, sourceUrl: string, fetchedAt = new Date().toISOString()): LottoResult {
  const lotteryDrawNum = normalizeDrawNum(raw?.lotteryDrawNum);
  const lotteryDrawTime = String(raw?.lotteryDrawTime || '').slice(0, 10);
  const numbers = String(raw?.lotteryDrawResult || '').match(/\d+/g)?.map(Number) || [];
  if (!lotteryDrawNum || numbers.length !== 7 || new Set(numbers.slice(0, 5)).size !== 5 || new Set(numbers.slice(5)).size !== 2
    || numbers.slice(0, 5).some(n => n < 1 || n > 35) || numbers.slice(5).some(n => n < 1 || n > 12)
    || !/^\d{4}-\d{2}-\d{2}$/.test(lotteryDrawTime) || !Number.isFinite(Date.parse(lotteryDrawTime))
    || new Date(lotteryDrawTime).toISOString().slice(0, 10) !== lotteryDrawTime
    || lotteryDrawTime.slice(2, 4) !== lotteryDrawNum.slice(0, 2)) throw new Error('开奖数据格式校验失败');
  const prizes: NonNullable<LottoResult['prizes']> = {};
  const rule = ruleForDraw(lotteryDrawNum)!;
  for (const item of Array.isArray(raw.prizeLevelList) ? raw.prizeLevelList : []) {
    const label = String(item.prizeLevel || '');
    const match = label.match(/^([一二三四五六七八九])等奖(?:[（(]追加[）)])?$/);
    if (!match) continue; // Promotions and regional rewards need separate eligibility evidence.
    const level = prizeNames.indexOf(match[1]) + 1;
    if (level > rule.levels) continue;
    const additional = label.includes('追加');
    if (additional && !rule.additional[level]) continue;
    const amount = parseAmount(item.stakeAmountFormat);
    if (amount == null || amount <= 0) continue;
    prizes[level] ||= {};
    prizes[level][additional ? 'additional' : 'basic'] = amount;
  }
  const announcementUrl = typeof raw.drawPdfUrl === 'string' && /^https:\/\/pdf\.sporttery\.cn\/[^\s]+\.pdf$/.test(raw.drawPdfUrl) ? raw.drawPdfUrl : undefined;
  const pool = parseAmount(raw.poolBalance);
  const after = parseAmount(raw.poolBalanceAfterdraw);
  return { lotteryDrawNum, lotteryDrawTime, lotteryDrawResult: numbers.map(n => String(n).padStart(2, '0')).join(' '),
    // Sporttery legacy pages use zero for unavailable pools. Keep those absent
    // so enriching official prizes cannot erase a previously recorded balance.
    ...(pool != null && pool > 0 ? { poolBalanceBeforeDraw: String(pool) } : {}),
    ...(after != null && after > 0 ? { poolBalanceAfterdraw: String(after) } : {}), prizes,
    provenance: { provider: 'sporttery', sourceUrl, fetchedAt, announcementUrl } };
}
export async function fetchOfficialPage(pageNo: number, fetcher: typeof fetch = fetch): Promise<OfficialPage> {
  const url = `${OFFICIAL_HISTORY_URL}?gameNo=85&provinceId=0&pageSize=50&isVerify=1&pageNo=${pageNo}`;
  const response = await fetcher(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.lottery.gov.cn/' } });
  if (!response.ok) throw new Error(`官方开奖服务 HTTP ${response.status}`);
  const body = await response.json() as any;
  const value = body?.value;
  if (body.success === false || !value || value.pageNo !== pageNo || value.pageSize !== 50
    || !Number.isInteger(value.total) || value.total <= 0 || !Number.isInteger(value.pages) || value.pages !== Math.ceil(value.total / 50) || value.pages > 200
    || !Array.isArray(value.list) || value.list.length !== Math.min(50, value.total - (pageNo - 1) * 50)) throw new Error('官方分页响应不完整');
  return { pageNo, pageSize: 50, pages: value.pages, total: value.total, list: value.list.map((row: unknown) => normalizeOfficialDraw(row, url)) };
}
export function findMissingPeriods(results: LottoResult[]) {
  const years = new Map<string, Set<number>>();
  for (const row of results) {
    const draw = normalizeDrawNum(row.lotteryDrawNum);
    if (!draw) continue;
    const year = draw.slice(0, 2);
    if (!years.has(year)) years.set(year, new Set());
    years.get(year)!.add(+draw.slice(2));
  }
  const missing: string[] = [];
  for (const [year, seq] of years) {
    for (let n = 1; n <= Math.max(...seq); n++) if (!seq.has(n)) missing.push(year + String(n).padStart(3, '0'));
  }
  return missing.sort(); // No calendar guesses; year-end completeness is checked against the full source catalog.
}
export type CatalogProgress = { state: 'running' | 'completed' | 'partial' | 'failed'; pagesDone: number; totalPages: number; fetched: number; total: number; missing: string[]; error?: string; conflicts: number };
export async function syncOfficialCatalog({ fetchPage = fetchOfficialPage, savePage, onProgress, pause = () => new Promise<void>(resolve => setTimeout(resolve, 250)) }: {
  fetchPage?: (page: number) => Promise<OfficialPage>;
  savePage: (rows: LottoResult[]) => Promise<number>;
  onProgress: (progress: CatalogProgress) => Promise<void>;
  pause?: () => Promise<void>;
}): Promise<CatalogProgress> {
  const progress: CatalogProgress = { state: 'running', pagesDone: 0, totalPages: 0, fetched: 0, total: 0, missing: [], conflicts: 0 };
  const seen = new Map<string, LottoResult>();
  try {
    for (let pageNo = 1; pageNo <= (progress.totalPages || 1); pageNo++) {
      let page: OfficialPage | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try { page = await fetchPage(pageNo); break; } catch (error) { if (attempt === 1) throw error; await pause(); }
      }
      if (!page || !page.list.length || page.pageNo !== pageNo || page.pages < pageNo || page.total <= 0) throw new Error('官方分页响应为空或无效');
      if (pageNo > 1 && (page.total !== progress.total || page.pages !== progress.totalPages)) throw new Error('同步期间官方目录发生变化，请重新同步');
      progress.total = page.total; progress.totalPages = page.pages;
      for (const row of page.list) {
        if (seen.has(row.lotteryDrawNum)) throw new Error('官方目录出现重复期号，未确认完整性');
        seen.set(row.lotteryDrawNum, row);
      }
      const saved = await savePage(page.list);
      progress.conflicts += page.list.length - saved;
      progress.fetched += page.list.length;
      progress.pagesDone = pageNo;
      await onProgress({ ...progress });
      if (pageNo < page.pages) await pause();
    }
    progress.missing = findMissingPeriods([...seen.values()]);
    if (seen.size !== progress.total || progress.missing.length || progress.conflicts) throw new Error('目录数量、缺期或本地冲突待处理');
    progress.state = 'completed';
  } catch (error) {
    progress.state = progress.pagesDone ? 'partial' : 'failed';
    progress.error = error instanceof Error ? error.message.slice(0, 200) : '同步失败';
  }
  await onProgress({ ...progress });
  return progress;
}
