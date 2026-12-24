import { ruleForDraw, quotePrize, type PrizeMode, type PrizeSource } from './prize-rules';
import {
  getPrizeLevel,
  type DrawSet,
  type LottoResult,
} from './lottery';

export type CustomBacktestOutcome = {
  drawNum: string;
  drawTime: string;
  officialFront: number[];
  officialBack: number[];
  bestLevel: number;
  winningLines: number;
  estimatedPrize: number;
  unknownPrizeCount: number;
  ruleIds: string[];
  prizeSources: PrizeSource[];
  levelCounts: Record<number, number>;
  winningTicketLines: CustomBacktestWinningLine[];
};

export type CustomBacktestWinningLine = {
  lineNumber: number;
  ticketFront: number[];
  ticketBack: number[];
  frontHits: number[];
  backHits: number[];
  prizeLevel: number;
};

export type CustomBacktestHit = {
  drawNum: string;
  drawTime: string;
  purchaseNumber: number;
  waitPeriods: number;
  waitDays: number;
  prizeLevel: number;
  officialFront: number[];
  officialBack: number[];
  winningTicketLines: CustomBacktestWinningLine[];
};

export type CustomBacktestSummary = {
  purchaseDate: string;
  startDrawNum: string;
  startDrawTime: string;
  endDrawNum: string;
  testedPeriodCount: number;
  standardLinesPerPeriod: number;
  costPerPeriod: number;
  totalCost: number;
  estimatedPrize: number;
  unknownPrizeCount: number;
  ruleIds: string[];
  prizeSources: PrizeSource[];
  net: number;
  winningPeriodCount: number;
  winRate: number;
  totalWinningLines: number;
  bestLevel: number;
  majorPrizeMaxLevel: number;
  firstWin: CustomBacktestHit | null;
  firstMajor: CustomBacktestHit | null;
  levelCounts: Record<number, number>;
  outcomes: CustomBacktestOutcome[];
};

export type BacktestDateBounds = {
  startDate: string;
  endDate: string;
};

export type GeneratedBacktestAvailability = {
  status: 'ready' | 'pending' | 'unavailable';
  purchaseDate: string;
  dataStartDate: string | null;
  dataEndDate: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function paginateBacktestItems<T>(items: T[], requestedPage: number, pageSize = 50) {
  const safeItems = Array.isArray(items) ? items : [];
  const safePageSize = Math.max(1, Math.floor(Number(pageSize) || 50));
  const totalItems = safeItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(Number(requestedPage) || 1)));
  const startIndex = (page - 1) * safePageSize;
  return {
    items: safeItems.slice(startIndex, startIndex + safePageSize),
    page,
    pageSize: safePageSize,
    totalItems,
    totalPages,
    startNumber: totalItems === 0 ? 0 : startIndex + 1,
    endNumber: Math.min(startIndex + safePageSize, totalItems),
  };
}

function combinationCount(total: number, selected: number) {
  if (selected < 0 || selected > total) return 0;
  let result = 1;
  for (let index = 1; index <= selected; index += 1) {
    result = (result * (total - selected + index)) / index;
  }
  return Math.round(result);
}

function intersectCount(selected: number[], actual: number[]) {
  const actualSet = new Set(actual);
  return selected.reduce((count, number) => count + (actualSet.has(number) ? 1 : 0), 0);
}

function getSelectionHits(draw: DrawSet, actual: { front: number[]; back: number[] }) {
  const frontSet = new Set(actual.front);
  const backSet = new Set(actual.back);
  return {
    frontHits: draw.front.filter(number => frontSet.has(number)),
    backHits: draw.back.filter(number => backSet.has(number)),
  };
}

function parseOfficialDraw(result: LottoResult) {
  const values = String(result?.lotteryDrawResult || '').match(/\d+/g)?.map(Number) || [];
  const front = values.slice(0, 5);
  const back = values.slice(5, 7);
  if (
    front.length !== 5 || back.length !== 2 ||
    new Set(front).size !== 5 || new Set(back).size !== 2 ||
    front.some(number => number < 1 || number > 35) ||
    back.some(number => number < 1 || number > 12)
  ) return null;
  return { ...result, front, back };
}

type OfficialBacktestDraw = NonNullable<ReturnType<typeof parseOfficialDraw>> & {
  drawDate: string;
};

function normalizeCalendarDate(value: string, exact = false) {
  const match = String(value || '').match(exact ? /^(\d{4}-\d{2}-\d{2})$/ : /(\d{4}-\d{2}-\d{2})/);
  if (!match) return null;
  const normalized = match[1];
  const timestamp = Date.parse(`${normalized}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== normalized) return null;
  return normalized;
}

function normalizeOfficialDraws(results: LottoResult[]) {
  return (Array.isArray(results) ? results : [])
    .map(result => {
      const draw = parseOfficialDraw(result);
      const drawDate = normalizeCalendarDate(result?.lotteryDrawTime);
      return draw && drawDate ? { ...draw, drawDate } : null;
    })
    .filter((draw): draw is OfficialBacktestDraw => Boolean(draw))
    .sort((left, right) => {
      const dateDifference = left.drawDate.localeCompare(right.drawDate);
      return dateDifference || left.lotteryDrawNum.localeCompare(right.lotteryDrawNum, 'zh-CN', { numeric: true });
    });
}

function resolveStart(officialDraws: OfficialBacktestDraw[], purchaseDate: string) {
  const normalizedPurchaseDate = normalizeCalendarDate(purchaseDate, true);
  if (!normalizedPurchaseDate) throw new Error('请选择有效的首次购买日期');
  if (officialDraws.length === 0) throw new Error('当前没有可回测的开奖数据');
  const dataStartDate = officialDraws[0].drawDate;
  const dataEndDate = officialDraws[officialDraws.length - 1].drawDate;
  if (normalizedPurchaseDate < dataStartDate || normalizedPurchaseDate > dataEndDate) {
    throw new Error(`首次购买日期须在 ${dataStartDate} 至 ${dataEndDate} 之间`);
  }
  const startIndex = officialDraws.findIndex(draw => draw.drawDate >= normalizedPurchaseDate);
  if (startIndex < 0) throw new Error('购买日期之后没有可回测的开奖数据');
  return {
    purchaseDate: normalizedPurchaseDate,
    dataStartDate,
    dataEndDate,
    startIndex,
    startDrawNum: officialDraws[startIndex].lotteryDrawNum,
    startDrawTime: officialDraws[startIndex].drawDate,
  };
}

export function getBacktestDateBounds(results: LottoResult[]): BacktestDateBounds | null {
  const officialDraws = normalizeOfficialDraws(results);
  if (officialDraws.length === 0) return null;
  return {
    startDate: officialDraws[0].drawDate,
    endDate: officialDraws[officialDraws.length - 1].drawDate,
  };
}

export function getGeneratedBacktestAvailability(
  purchaseDate: string,
  bounds: BacktestDateBounds | null,
): GeneratedBacktestAvailability {
  const normalizedPurchaseDate = normalizeCalendarDate(purchaseDate, true) || '';
  if (!normalizedPurchaseDate || !bounds) {
    return {
      status: 'unavailable',
      purchaseDate: normalizedPurchaseDate,
      dataStartDate: bounds?.startDate || null,
      dataEndDate: bounds?.endDate || null,
    };
  }

  return {
    status: normalizedPurchaseDate > bounds.endDate ? 'pending' : 'ready',
    purchaseDate: normalizedPurchaseDate,
    dataStartDate: bounds.startDate,
    dataEndDate: bounds.endDate,
  };
}

export function resolveBacktestStart(results: LottoResult[], purchaseDate: string) {
  const officialDraws = normalizeOfficialDraws(results);
  const { startIndex: _startIndex, ...resolution } = resolveStart(officialDraws, purchaseDate);
  return resolution;
}

function validateSelection(values: number[], minimumCount: number, maximum: number, label: string) {
  if (values.length < minimumCount) throw new Error(`${label}至少选择 ${minimumCount} 个号码`);
  if (new Set(values).size !== values.length) throw new Error(`${label}不能包含重复号码`);
  if (values.some(number => !Number.isInteger(number) || number < 1 || number > maximum)) {
    throw new Error(`${label}号码必须在 1-${maximum} 之间`);
  }
}

export function parseBacktestNumbers(value: string, maximum: number) {
  const numbers = String(value || '').match(/\d+/g)?.map(Number) || [];
  const unique = [...new Set(numbers)].sort((left, right) => left - right);
  if (unique.some(number => number < 1 || number > maximum)) {
    throw new Error(`号码必须在 1-${maximum} 之间`);
  }
  return unique;
}

export function getPortfolioLineCount(draws: DrawSet[]) {
  return draws.reduce(
    (sum, draw) => sum + combinationCount(draw.front.length, 5) * combinationCount(draw.back.length, 2),
    0,
  );
}

function evaluateSelection(draw: DrawSet, actual: { front: number[]; back: number[] }, drawNum: string) {
  const frontHits = intersectCount(draw.front, actual.front);
  const backHits = intersectCount(draw.back, actual.back);
  const frontMisses = draw.front.length - frontHits;
  const backMisses = draw.back.length - backHits;
  const levelCounts: Record<number, number> = {};

  for (let selectedFrontHits = 0; selectedFrontHits <= 5; selectedFrontHits += 1) {
    const frontWays = combinationCount(frontHits, selectedFrontHits)
      * combinationCount(frontMisses, 5 - selectedFrontHits);
    if (frontWays === 0) continue;
    for (let selectedBackHits = 0; selectedBackHits <= 2; selectedBackHits += 1) {
      const backWays = combinationCount(backHits, selectedBackHits)
        * combinationCount(backMisses, 2 - selectedBackHits);
      if (backWays === 0) continue;
      const level = getPrizeLevel(selectedFrontHits, selectedBackHits, drawNum);
      if (level > 0) levelCounts[level] = (levelCounts[level] || 0) + frontWays * backWays;
    }
  }
  return levelCounts;
}

function daysBetween(start: string, end: string) {
  const startTime = Date.parse(start);
  const endTime = Date.parse(end);
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return 0;
  return Math.max(0, Math.round((endTime - startTime) / DAY_MS));
}

function toHit(outcome: CustomBacktestOutcome, index: number, startTime: string): CustomBacktestHit {
  return {
    drawNum: outcome.drawNum,
    drawTime: outcome.drawTime,
    purchaseNumber: index + 1,
    waitPeriods: index,
    waitDays: daysBetween(startTime, outcome.drawTime),
    prizeLevel: outcome.bestLevel,
    officialFront: outcome.officialFront,
    officialBack: outcome.officialBack,
    winningTicketLines: outcome.winningTicketLines,
  };
}

export function runCustomBacktest({
  draws,
  results,
  purchaseDate,
  additional = false,
  majorPrizeMaxLevel = 2,
  ruleMode = 'historical',
}: {
  draws: DrawSet[];
  results: LottoResult[];
  purchaseDate: string;
  additional?: boolean;
  majorPrizeMaxLevel?: number;
  ruleMode?: PrizeMode;
}): CustomBacktestSummary {
  if (!Array.isArray(draws) || draws.length === 0) throw new Error('请至少输入一组购买号码');
  draws.forEach(draw => {
    validateSelection(draw.front, 5, 35, '前区');
    validateSelection(draw.back, 2, 12, '后区');
  });

  const threshold = Math.max(1, Math.min(3, Math.floor(Number(majorPrizeMaxLevel) || 2)));
  const officialDraws = normalizeOfficialDraws(results);
  const startResolution = resolveStart(officialDraws, purchaseDate);
  const { startIndex } = startResolution;
  const testedDraws = officialDraws.slice(startIndex);
  if (testedDraws.length === 0) throw new Error('购买起点之后没有可回测的开奖数据');

  const levelCounts: Record<number, number> = {};
  const outcomes = testedDraws.map((actual, index): CustomBacktestOutcome => {
    const outcomeCounts: Record<number, number> = {};
    draws.forEach(draw => {
      const counts = evaluateSelection(draw, actual, ruleMode === 'historical' ? actual.lotteryDrawNum : '26014');
      Object.entries(counts).forEach(([level, count]) => {
        const numericLevel = Number(level);
        outcomeCounts[numericLevel] = (outcomeCounts[numericLevel] || 0) + count;
        levelCounts[numericLevel] = (levelCounts[numericLevel] || 0) + count;
      });
    });
    const winningLevels = Object.keys(outcomeCounts).map(Number).filter(level => outcomeCounts[level] > 0);
    const winningTicketLines = draws.flatMap((draw, lineIndex) => {
      const drawCounts = evaluateSelection(draw, actual, ruleMode === 'historical' ? actual.lotteryDrawNum : '26014');
      const drawWinningLevels = Object.keys(drawCounts).map(Number).filter(level => drawCounts[level] > 0);
      if (drawWinningLevels.length === 0) return [];
      const { frontHits, backHits } = getSelectionHits(draw, actual);
      const bestLineLevel = Math.min(...drawWinningLevels);
      return [{
        lineNumber: lineIndex + 1,
        ticketFront: draw.front,
        ticketBack: draw.back,
        frontHits,
        backHits,
        prizeLevel: bestLineLevel,
      }];
    });
    const previousPool = index > 0
      ? testedDraws[index - 1].poolBalanceAfterdraw
      : officialDraws[startIndex - 1]?.poolBalanceAfterdraw;
    let estimatedPrize = 0;
    let unknownPrizeCount = 0;
    const prizeSources = new Set<PrizeSource>();
    winningLevels.forEach(level => {
      const quote = quotePrize(level, actual, { previousPool, additional, mode: ruleMode });
      prizeSources.add(quote.source);
      if (quote.amount == null) unknownPrizeCount += outcomeCounts[level];
      else estimatedPrize += quote.amount * outcomeCounts[level];
    });
    return {
      drawNum: actual.lotteryDrawNum,
      drawTime: actual.lotteryDrawTime,
      officialFront: actual.front,
      officialBack: actual.back,
      bestLevel: winningLevels.length > 0 ? Math.min(...winningLevels) : 0,
      winningLines: winningLevels.reduce((sum, level) => sum + outcomeCounts[level], 0),
      estimatedPrize,
      unknownPrizeCount,
      ruleIds: [ruleForDraw(actual.lotteryDrawNum, ruleMode)?.id || 'unsupported'],
      prizeSources: [...prizeSources],
      levelCounts: outcomeCounts,
      winningTicketLines,
    };
  });

  const standardLinesPerPeriod = getPortfolioLineCount(draws);
  const costPerPeriod = standardLinesPerPeriod * (additional ? 3 : 2);
  const estimatedPrize = outcomes.reduce((sum, outcome) => sum + outcome.estimatedPrize, 0);
  const firstWinIndex = outcomes.findIndex(outcome => outcome.bestLevel > 0);
  const firstMajorIndex = outcomes.findIndex(
    outcome => outcome.bestLevel > 0 && outcome.bestLevel <= threshold,
  );
  const winningOutcomes = outcomes.filter(outcome => outcome.bestLevel > 0);

  return {
    purchaseDate: startResolution.purchaseDate,
    startDrawNum: testedDraws[0].lotteryDrawNum,
    startDrawTime: testedDraws[0].drawDate,
    endDrawNum: testedDraws[testedDraws.length - 1].lotteryDrawNum,
    testedPeriodCount: testedDraws.length,
    standardLinesPerPeriod,
    costPerPeriod,
    totalCost: costPerPeriod * testedDraws.length,
    estimatedPrize,
    unknownPrizeCount: outcomes.reduce((sum, outcome) => sum + outcome.unknownPrizeCount, 0),
    ruleIds: [...new Set(outcomes.flatMap(outcome => outcome.ruleIds))],
    prizeSources: [...new Set(outcomes.flatMap(outcome => outcome.prizeSources))],
    net: estimatedPrize - costPerPeriod * testedDraws.length,
    winningPeriodCount: winningOutcomes.length,
    winRate: winningOutcomes.length / testedDraws.length,
    totalWinningLines: outcomes.reduce((sum, outcome) => sum + outcome.winningLines, 0),
    bestLevel: winningOutcomes.length > 0 ? Math.min(...winningOutcomes.map(outcome => outcome.bestLevel)) : 0,
    majorPrizeMaxLevel: threshold,
    firstWin: firstWinIndex >= 0 ? toHit(outcomes[firstWinIndex], firstWinIndex, startResolution.purchaseDate) : null,
    firstMajor: firstMajorIndex >= 0 ? toHit(outcomes[firstMajorIndex], firstMajorIndex, startResolution.purchaseDate) : null,
    levelCounts,
    outcomes,
  };
}
