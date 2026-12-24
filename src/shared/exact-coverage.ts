import type { DrawSet } from './lottery';

const FRONT_COMBINATIONS = 324_632;
const BACK_COMBINATIONS = 66;

export function popcount(value: number): number {
  let current = value >>> 0;
  current -= (current >>> 1) & 0x55555555;
  current = (current & 0x33333333) + ((current >>> 2) & 0x33333333);
  return (((current + (current >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
}

export function frontMask(numbers: number[]): [number, number] {
  let low = 0;
  let high = 0;
  numbers.forEach(number => {
    if (number <= 31) low |= 1 << (number - 1);
    else high |= 1 << (number - 32);
  });
  return [low >>> 0, high >>> 0];
}

export function backMask(numbers: number[]): number {
  return numbers.reduce((mask, number) => mask | (1 << (number - 1)), 0);
}

let frontOutcomes: { low: Uint32Array; high: Uint8Array } | undefined;

/** Every legal front combination exactly once. Returned arrays must not be mutated. */
export function allFrontOutcomeMasks() {
  if (frontOutcomes) return frontOutcomes;
  const low = new Uint32Array(FRONT_COMBINATIONS);
  const high = new Uint8Array(FRONT_COMBINATIONS);
  const lows = Array.from({ length: 36 }, (_, number) => number >= 1 && number <= 31 ? (1 << (number - 1)) >>> 0 : 0);
  const highs = Array.from({ length: 36 }, (_, number) => number > 31 ? 1 << (number - 32) : 0);
  let index = 0;
  for (let a = 1; a <= 31; a += 1)
    for (let b = a + 1; b <= 32; b += 1)
      for (let c = b + 1; c <= 33; c += 1)
        for (let d = c + 1; d <= 34; d += 1)
          for (let e = d + 1; e <= 35; e += 1) {
            low[index] = (lows[a] | lows[b] | lows[c] | lows[d] | lows[e]) >>> 0;
            high[index] = highs[a] | highs[b] | highs[c] | highs[d] | highs[e];
            index += 1;
          }
  frontOutcomes = { low, high };
  return frontOutcomes;
}

export const ALL_BACK_OUTCOME_MASKS = Array.from({ length: 12 }, (_, left) =>
  Array.from({ length: 11 - left }, (_, offset) => (1 << left) | (1 << (left + offset + 1))),
).flat();

function maskedGroups(draws: DrawSet[]) {
  return draws.map(draw => {
    const [low, high] = frontMask(draw.front);
    return { low, high, back: backMask(draw.back) };
  });
}

// Independent permutations of front/back ball labels preserve every outcome
// probability. Full membership vectors retain all higher-order intersections;
// a pair-overlap-only cache would be incorrect for three or more groups.
function symmetryKey(groups: ReturnType<typeof maskedGroups>): string | undefined {
  if (groups.length > 31) return undefined;
  const front = Array<number>(35).fill(0);
  const back = Array<number>(12).fill(0);
  groups.forEach((group, index) => {
    const bit = 1 << index;
    front.forEach((_value, number) => {
      if (number < 31 ? group.low & (1 << number) : group.high & (1 << (number - 31))) front[number] |= bit;
    });
    back.forEach((_value, number) => { if (group.back & (1 << number)) back[number] |= bit; });
  });
  return `${front.sort((a, b) => a - b).join(',')}|${back.sort((a, b) => a - b).join(',')}`;
}

/**
 * Exact current-rule any-prize union, including compound groups. A group wins
 * iff frontHits >= 3, or frontHits >= 2 and backHits >= 1, or backHits >= 2.
 * Enumerate all 324,632 fronts and count the 66 backs analytically per front.
 * Reuse the purchased pool's front conditions across candidate portfolios.
 */
export function createExactAnyPrizeCounter(existingDraws: DrawSet[] = []) {
  const existing = maskedGroups(existingDraws);
  const fronts = allFrontOutcomeMasks();
  const existingRequirements = new Int16Array(fronts.low.length);
  // Scoped to one candidate search, with a fixed memory bound.
  const equivalentCounts = new Map<string, number>();
  if (existing.length) {
    for (let index = 0; index < fronts.low.length; index += 1) {
      let required = 0;
      for (const group of existing) {
        const hits = popcount(fronts.low[index] & group.low) + popcount(fronts.high[index] & group.high);
        if (hits >= 3) { required = -1; break; }
        if (hits === 2) required |= group.back;
      }
      existingRequirements[index] = required;
    }
  }
  return (draws: DrawSet[]): number => {
    if (draws.length === 0 && existing.length === 0) return 0;
    const groups = maskedGroups(draws);
    const allGroups = [...existing, ...groups];
    const key = symmetryKey(allGroups);
    const cached = key === undefined ? undefined : equivalentCounts.get(key);
    if (cached !== undefined) return cached;
    const backPairsOutsideGroups = ALL_BACK_OUTCOME_MASKS.filter(pair =>
      !allGroups.some(group => (pair & group.back) === pair),
    );
    const backCounts = new Int16Array(4096).fill(-1);
    function coveredBackCount(required: number) {
      if (backCounts[required] >= 0) return backCounts[required];
      let uncovered = 0;
      for (const pair of backPairsOutsideGroups) if ((pair & required) === 0) uncovered += 1;
      backCounts[required] = BACK_COMBINATIONS - uncovered;
      return backCounts[required];
    }
    let count = 0;
    for (let index = 0; index < fronts.low.length; index += 1) {
      let requiredBack = existingRequirements[index];
      if (requiredBack === -1) { count += BACK_COMBINATIONS; continue; }
      let frontWins = false;
      for (const group of groups) {
        const hits = popcount(fronts.low[index] & group.low) + popcount(fronts.high[index] & group.high);
        if (hits >= 3) { frontWins = true; break; }
        if (hits === 2) requiredBack |= group.back;
      }
      count += frontWins ? BACK_COMBINATIONS : coveredBackCount(requiredBack);
    }
    if (key !== undefined && equivalentCounts.size < 256) equivalentCounts.set(key, count);
    return count;
  };
}

export function exactAnyPrizeOutcomeCount(draws: DrawSet[]): number {
  return createExactAnyPrizeCounter()(draws);
}
