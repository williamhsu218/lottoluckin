import { DLT_2026_POOL_THRESHOLD, dlt2026TierAmounts, parseAmount, prizeLevelForRule, ruleForDraw } from './prize-rules';

/** 单注（5+2 标准注）基本投注价格。追加投注只影响一、二等奖，不改变三至七等奖。 */
export const STANDARD_LINE_PRICE = 2;

const FRONT_POOL = 35;
const BACK_POOL = 12;
const FRONT_PICK = 5;
const BACK_PICK = 2;

function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let i = 1; i <= k; i += 1) result = (result * (n - k + i)) / i;
  return Math.round(result);
}

export const TOTAL_STANDARD_OUTCOMES = comb(FRONT_POOL, FRONT_PICK) * comb(BACK_POOL, BACK_PICK);

/** 现行规则下，一注标准注命中各奖级的精确概率（键为奖级 1–7）。 */
export function currentLevelProbabilities(): Record<number, number> {
  const rule = ruleForDraw('', 'current_simulation');
  const probabilities: Record<number, number> = {};
  for (let f = 0; f <= FRONT_PICK; f += 1) {
    for (let b = 0; b <= BACK_PICK; b += 1) {
      const level = prizeLevelForRule(f, b, rule);
      if (!level) continue;
      const ways = comb(FRONT_PICK, f) * comb(FRONT_POOL - FRONT_PICK, FRONT_PICK - f)
        * comb(BACK_PICK, b) * comb(BACK_POOL - BACK_PICK, BACK_PICK - b);
      probabilities[level] = (probabilities[level] || 0) + ways / TOTAL_STANDARD_OUTCOMES;
    }
  }
  return probabilities;
}

export type PoolTier = 'high' | 'normal' | 'unknown';

export type ExpectedReturn = {
  lineCount: number;
  cost: number;
  /** 三至七等奖的期望回收金额（元）。 */
  fixedTierReturn: number;
  /** fixedTierReturn / cost。 */
  fixedTierRatio: number;
  /** 本票至少一注命中一、二等奖的期望注数（浮动奖金，未计入金额）。 */
  upperPrizeExpectedHits: number;
  poolTier: PoolTier;
};

/**
 * 按现行规则计算整票期望回收。期望是线性的：只由标准注数量决定，与选号方式、
 * 注间是否重叠、覆盖目标都无关。一、二等奖为浮动奖金，不计入金额。
 * poolBalance 为目标期开奖前奖池（即最新一期开奖后奖池）；未知时按 < 8 亿档计算。
 */
export function expectedTicketReturn(lineCount: number, poolBalance?: unknown): ExpectedReturn {
  const lines = Number.isInteger(lineCount) && lineCount > 0 ? lineCount : 0;
  const pool = parseAmount(poolBalance);
  const poolTier: PoolTier = pool == null ? 'unknown' : pool >= DLT_2026_POOL_THRESHOLD ? 'high' : 'normal';
  const amounts = dlt2026TierAmounts(pool ?? 0);
  const probabilities = currentLevelProbabilities();
  const perLine = [3, 4, 5, 6, 7].reduce((sum, level, index) => sum + (probabilities[level] || 0) * amounts[index], 0);
  const cost = lines * STANDARD_LINE_PRICE;
  const fixedTierReturn = lines * perLine;
  return {
    lineCount: lines,
    cost,
    fixedTierReturn,
    fixedTierRatio: cost > 0 ? fixedTierReturn / cost : 0,
    upperPrizeExpectedHits: lines * ((probabilities[1] || 0) + (probabilities[2] || 0)),
    poolTier,
  };
}
