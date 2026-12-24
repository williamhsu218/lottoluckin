import { prizeLevelForRule, ruleForDraw, quotePrize, prizeSourceLabel } from './prize-rules';
export interface LottoResult {
  lotteryDrawNum: string;
  lotteryDrawResult: string;
  lotteryDrawTime: string;
  poolBalanceAfterdraw?: string;
  poolBalanceBeforeDraw?: string;
  prizes?: Record<number, { basic?: number; additional?: number }>;
  provenance?: { provider: 'sporttery' | 'fallback' | 'legacy'; fetchedAt?: string; sourceUrl?: string; announcementUrl?: string };

}

export interface DrawSet {
  front: number[];
  back: number[];
}

export interface HistoryLikeRecord {
  front: string;
  excluded: string;
  created_at: string;
}

export type GenMode = 'random' | 'iching' | 'stats';
export type DrawConfig = { f: number; b: number; count: number };
export type PackageDef = { id: string; name: string; price: number; desc: string; configs: DrawConfig[] };
export type PurchaseOption = {
  id: 'basic' | 'additional';
  label: string;
  packageName: string;
  price: number;
  additional: boolean;
};

// 国家体育总局体彩中心 2026-09-30 公告，36/66 元套票及六款套票追加于 2026-10-09 上线。
export const OFFICIAL_PACKAGE_NOTICE_URL = 'https://www.gstc.org.cn/newsDetail/160700/80320';

export const PACKAGES: PackageDef[] = [
  { id: 'p_1', name: '标准1注', price: 2, desc: '1注单式，基本投注', configs: [{ f: 5, b: 2, count: 1 }] },
  { id: 'p_5', name: '标准5注', price: 10, desc: '5注单式，基本投注', configs: [{ f: 5, b: 2, count: 5 }] },
  { id: 'p_18', name: '18元套票', price: 18, desc: '6注单式 + 1注(5+3)复式', configs: [{ f: 5, b: 2, count: 6 }, { f: 5, b: 3, count: 1 }] },
  { id: 'p_28', name: '28元套票', price: 28, desc: '8注单式 + 1注(6+2)复式', configs: [{ f: 5, b: 2, count: 8 }, { f: 6, b: 2, count: 1 }] },
  { id: 'p_36', name: '36元套票', price: 36, desc: '8注单式 + 1组(5+5)复式', configs: [{ f: 5, b: 2, count: 8 }, { f: 5, b: 5, count: 1 }] },
  { id: 'p_58', name: '58元套票', price: 58, desc: '8注单式 + 1注(7+2)复式', configs: [{ f: 5, b: 2, count: 8 }, { f: 7, b: 2, count: 1 }] },
  { id: 'p_66', name: '66元套票', price: 66, desc: '5注单式 + (6+3)复式 + (5+5)复式', configs: [{ f: 5, b: 2, count: 5 }, { f: 6, b: 3, count: 1 }, { f: 5, b: 5, count: 1 }] },
  { id: 'p_88', name: '88元套票', price: 88, desc: '5单式+(7+2)复式+(6+3)复式', configs: [{ f: 5, b: 2, count: 5 }, { f: 7, b: 2, count: 1 }, { f: 6, b: 3, count: 1 }] },
];

const LEGACY_PACKAGE_IDS: Record<string, string> = {
  单注体验: 'p_1',
  标准满票: 'p_5',
};

const combinationCount = (total: number, selected: number) => {
  if (selected < 0 || selected > total) return 0;
  let result = 1;
  for (let index = 1; index <= selected; index += 1) {
    result = (result * (total - selected + index)) / index;
  }
  return result;
};

export function getPackageStandardLineCount(pkg: PackageDef) {
  return pkg.configs.reduce(
    (sum, config) => sum + combinationCount(config.f, 5) * combinationCount(config.b, 2) * config.count,
    0,
  );
}

export function getPackagePurchaseOptions(pkg: PackageDef): PurchaseOption[] {
  const basic: PurchaseOption = {
    id: 'basic',
    label: '普通',
    packageName: pkg.name,
    price: pkg.price,
    additional: false,
  };
  return [
    basic,
    {
      id: 'additional',
      label: '追加',
      packageName: `${pkg.name}·追加`,
      price: pkg.price + getPackageStandardLineCount(pkg),
      additional: true,
    },
  ];
}

export function findPackageByStoredValue(packageId?: string, packageName?: string) {
  if (packageId) {
    const byId = PACKAGES.find(pkg => pkg.id === packageId);
    if (byId) return byId;
  }
  if (!packageName) return undefined;
  const normalizedName = packageName.replace(/·?追加$/, '');
  const legacyId = LEGACY_PACKAGE_IDS[normalizedName];
  return PACKAGES.find(pkg => pkg.id === legacyId || pkg.name === normalizedName);
}

export function getCombinations(arr: number[], k: number): number[][] {
  if (k === 0) return [[]];
  if (arr.length === 0) return [];
  if (k === arr.length) return [arr];
  if (k > arr.length) return [];
  const head = arr[0];
  const tailCombs = getCombinations(arr.slice(1), k - 1);
  const withHead = tailCombs.map(c => [head, ...c]);
  const withoutHead = getCombinations(arr.slice(1), k);
  return [...withHead, ...withoutHead];
}

export function expandDraw(draw: DrawSet): DrawSet[] {
  const fCombs = getCombinations(draw.front, 5);
  const bCombs = getCombinations(draw.back, 2);
  const res: DrawSet[] = [];
  for (const f of fCombs) {
    for (const b of bCombs) {
      res.push({ front: f, back: b });
    }
  }
  return res;
}

export const getPrizeLevel = (f: number, b: number, drawNum?: string): number => prizeLevelForRule(f, b, ruleForDraw(drawNum ?? '26014'));

export const formatNumber = (num: number) => num.toString().padStart(2, '0');

export const parseHistoryRecord = (rec: Pick<HistoryLikeRecord, 'front'>): DrawSet[] => {
  try {
    const parsed = JSON.parse(rec.front);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].front) return parsed;
  } catch (e) {}
  return [];
};

export const getHistoryPreviewDraws = (draws: DrawSet[], expanded: boolean, previewCount = 3) => {
  if (expanded) return draws;
  return draws.slice(0, previewCount);
};

export const checkHits = (historyRec: HistoryLikeRecord, results: LottoResult[]) => {
  if (results.length === 0) return null;

  let meta: any = {};
  try {
    meta = JSON.parse(historyRec.excluded || '{}');
  } catch (e) {}
  const additional = meta.additional === true || String(meta.pkg || '').endsWith('追加');
  const purchaseDate = new Date(new Date(meta.purchased_at || historyRec.created_at).getTime() + 8 * 3600_000);

  const drawDate = new Date(purchaseDate);
  if (purchaseDate.getUTCHours() >= 21) {
    drawDate.setUTCDate(drawDate.getUTCDate() + 1);
  }

  const yyyy = drawDate.getUTCFullYear();
  const mm = String(drawDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(drawDate.getUTCDate()).padStart(2, '0');
  const pDateStr = `${yyyy}-${mm}-${dd}`;

  const sortedResults = [...results].sort((a, b) => a.lotteryDrawTime.localeCompare(b.lotteryDrawTime));
  const storedTargetDrawNum = typeof meta.target_draw_num === 'string' ? meta.target_draw_num : '';
  const targetResult = storedTargetDrawNum
    ? sortedResults.find(r => r.lotteryDrawNum === storedTargetDrawNum)
    : sortedResults.find(r => r.lotteryDrawTime >= pDateStr);

  if (!targetResult) {
    return { isWaiting: true };
  }

  const targetIdx = sortedResults.findIndex(r => r.lotteryDrawNum === targetResult.lotteryDrawNum);
  const previousResult = sortedResults[targetIdx - 1];
  const effectivePoolBalance = previousResult?.poolBalanceAfterdraw;

  const draws = parseHistoryRecord(historyRec);
  if (draws.length === 0) return null;

  const parts = targetResult.lotteryDrawResult.split(' ');
  const resFront = parts.slice(0, 5).map(n => parseInt(n, 10));
  const resBack = parts.slice(5, 7).map(n => parseInt(n, 10));

  const winningLines: any[] = [];
  let bestNoPrizeInfo: any = null;
  let bestNoPrizeScore = -1;
  let bestNoPrizeComboNum = 0;
  let overallLines = 0;

  draws.forEach((draw, dIdx) => {
    const expanded = expandDraw(draw);
    overallLines += expanded.length;

    const isMultiplex = expanded.length > 1;
    let lineTotalPrizeNum = 0;
    let unknownPrizeLines = 0;
    const sources = new Set<string>();
    const hitCounts: Record<number, number> = {};
    let highestPrize = 99;
    let lineHitScore = 0;

    const winningSubTickets: any[] = [];

    expanded.forEach((cmb, cIdx) => {
      const fHits = cmb.front.filter(n => resFront.includes(n));
      const bHits = cmb.back.filter(n => resBack.includes(n));
      const pLevel = getPrizeLevel(fHits.length, bHits.length, targetResult.lotteryDrawNum);
      const score = (fHits.length * 2) + bHits.length;

      if (score > lineHitScore) lineHitScore = score;

      if (pLevel > 0) {
        hitCounts[pLevel] = (hitCounts[pLevel] || 0) + 1;
        const quote = quotePrize(pLevel, targetResult, { previousPool: effectivePoolBalance, additional });
        if (quote.amount == null) unknownPrizeLines += 1;
        else lineTotalPrizeNum += quote.amount;
        sources.add(prizeSourceLabel[quote.source]);
        if (pLevel < highestPrize) highestPrize = pLevel;
        winningSubTickets.push({
          subId: cIdx + 1,
          pLevel,
          amount: quote.amount == null ? '金额待补齐' : `${quote.amount.toLocaleString('zh-CN')}元`,
          prizeSource: prizeSourceLabel[quote.source],
          fHits,
          bHits,
          frontStr: cmb.front.map(n => formatNumber(n)).join(' '),
          backStr: cmb.back.map(n => formatNumber(n)).join(' '),
        });
      }
    });

    if (Object.keys(hitCounts).length > 0) {
      winningLines.push({
        lineNum: dIdx + 1,
        isMultiplex,
        frontStr: draw.front.map(n => formatNumber(n)).join(' '),
        backStr: draw.back.map(n => formatNumber(n)).join(' '),
        hitCounts,
        highestPrize,
        totalPrizeNum: unknownPrizeLines ? null : lineTotalPrizeNum,
        knownPrizeNum: lineTotalPrizeNum,
        unknownPrizeLines,
        prizeSources: [...sources],
        hasFloating: unknownPrizeLines > 0,
        fHits: draw.front.filter(n => resFront.includes(n)),
        bHits: draw.back.filter(n => resBack.includes(n)),
        winningSubTickets,
      });
    } else if (winningLines.length === 0 && lineHitScore > bestNoPrizeScore) {
      bestNoPrizeScore = lineHitScore;
      bestNoPrizeInfo = {
        fHits: draw.front.filter(n => resFront.includes(n)),
        bHits: draw.back.filter(n => resBack.includes(n)),
      };
      bestNoPrizeComboNum = dIdx + 1;
    }
  });

  return {
    drawNum: targetResult.lotteryDrawNum,
    drawTime: targetResult.lotteryDrawTime,
    ruleId: ruleForDraw(targetResult.lotteryDrawNum)?.id || 'unsupported',
    announcementUrl: targetResult.provenance?.announcementUrl,
    winningLines: winningLines.sort((a, b) => a.highestPrize - b.highestPrize),
    bestNoPrizeInfo: winningLines.length === 0 ? bestNoPrizeInfo : null,
    bestNoPrizeComboNum,
    totalLines: overallLines,
    additional,
  };
};
