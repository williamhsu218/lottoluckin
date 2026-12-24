import type { DrawSet } from '../../src/shared/lottery';

const TOTAL = 21_425_712;
let fronts: Uint8Array | undefined;

// Independent reference enumerator: ball arrays, not the optimizer's bit masks.
function frontCombinations() {
  if (fronts) return fronts;
  const values = new Uint8Array(324_632 * 5);
  let offset = 0;
  function visit(start: number, chosen: number[]) {
    if (chosen.length === 5) { values.set(chosen, offset); offset += 5; return; }
    for (let number = start; number <= 35 - (4 - chosen.length); number += 1) visit(number + 1, [...chosen, number]);
  }
  visit(1, []);
  if (offset !== values.length) throw new Error('Front enumeration incomplete');
  fronts = values;
  return values;
}

function choose(n: number, k: number) {
  if (k < 0 || k > n) return 0;
  let value = 1;
  for (let i = 1; i <= k; i += 1) value = value * (n - k + i) / i;
  return Math.round(value);
}

// Current prize conditions expressed separately from the generator.
const patterns = [
  [5, 2, 1], [5, 1, 2], [5, 0, 3], [4, 2, 3], [4, 1, 4],
  [4, 0, 5], [3, 2, 5], [3, 1, 6], [2, 2, 6],
  [3, 0, 7], [2, 1, 7], [1, 2, 7], [0, 2, 7],
];
const NORMAL = [0, 0, 0, 5000, 300, 150, 15, 5];
const HIGH = [0, 0, 0, 6666, 380, 200, 18, 7];

/** Exact distribution for one ticket, or a combined portfolio at its stated cost.
 * Fixed tiers only give a lower bound on profit. The upper bound additionally
 * treats every outcome with a floating-tier hit as potentially profitable.
 * Strict profit means return > cost; break-even is reported separately.
 */
export function exactPortfolioRisk(draws: DrawSet[], cost: number) {
  if (draws.length > 20) throw new Error('Reference evaluator supports up to 20 compound groups');
  const groups = draws.map(draw => {
    const front = new Uint8Array(36);
    const back = new Uint8Array(13);
    draw.front.forEach(n => { front[n] = 1; });
    draw.back.forEach(n => { back[n] = 1; });
    const table = Array.from({ length: 18 }, (_, key) => {
      const frontHits = Math.floor(key / 3), backHits = key % 3;
      let winners = 0, floating = 0, normal = 0, high = 0;
      for (const [f, b, level] of patterns) {
        const ways = choose(frontHits, f) * choose(draw.front.length - frontHits, 5 - f)
          * choose(backHits, b) * choose(draw.back.length - backHits, 2 - b);
        winners += ways;
        if (level <= 2) floating += ways;
        normal += ways * NORMAL[level]; high += ways * HIGH[level];
      }
      return { winners, floating, normal, high };
    });
    return { front, back, table };
  });
  const frontCounts = new Map<number, number>();
  const values = frontCombinations();
  for (let offset = 0; offset < values.length; offset += 5) {
    let signature = 0;
    for (const { front } of groups) {
      const hits = front[values[offset]] + front[values[offset + 1]] + front[values[offset + 2]]
        + front[values[offset + 3]] + front[values[offset + 4]];
      signature = signature * 6 + hits;
    }
    frontCounts.set(signature, (frontCounts.get(signature) || 0) + 1);
  }
  const backs: number[][] = [];
  for (let a = 1; a <= 11; a += 1) for (let b = a + 1; b <= 12; b += 1) backs.push(groups.map(g => g.back[a] + g.back[b]));
  let any = 0, multi = 0, floating = 0, expectedWinningLines = 0;
  const tiers = {
    normal: { fixedProfit: 0, profitUpper: 0, fixedBreakEven: 0, breakEvenUpper: 0, expectedFixedReturn: 0 },
    high: { fixedProfit: 0, profitUpper: 0, fixedBreakEven: 0, breakEvenUpper: 0, expectedFixedReturn: 0 },
  };
  for (const [signature, ways] of frontCounts) {
    let remaining = signature;
    const hits = new Uint8Array(groups.length);
    for (let index = groups.length - 1; index >= 0; index -= 1) { hits[index] = remaining % 6; remaining = Math.floor(remaining / 6); }
    for (const back of backs) {
      let winners = 0, floats = 0, normal = 0, high = 0;
      groups.forEach((group, index) => {
        const award = group.table[hits[index] * 3 + back[index]];
        winners += award.winners; floats += award.floating; normal += award.normal; high += award.high;
      });
      if (winners > 0) any += ways;
      if (winners >= 2) multi += ways;
      if (floats > 0) floating += ways;
      expectedWinningLines += ways * winners;
      for (const tier of ['normal', 'high'] as const) {
        const award = tier === 'normal' ? normal : high;
        if (award > cost) tiers[tier].fixedProfit += ways;
        if (award > cost || floats > 0) tiers[tier].profitUpper += ways;
        if (award >= cost) tiers[tier].fixedBreakEven += ways;
        if (award >= cost || floats > 0) tiers[tier].breakEvenUpper += ways;
        tiers[tier].expectedFixedReturn += ways * award;
      }
    }
  }
  for (const value of Object.values(tiers)) {
    for (const key of Object.keys(value) as Array<keyof typeof value>) {
      value[key] /= TOTAL;
    }
  }
  return {
    totalOutcomeCount: TOTAL, cost, anyPrizeOutcomeCount: any, anyPrizeProbability: any / TOTAL,
    multiPrizeOutcomeCount: multi, multiPrizeProbability: multi / TOTAL,
    floatingPrizeOutcomeCount: floating, floatingPrizeProbability: floating / TOTAL,
    expectedWinningLines: expectedWinningLines / TOTAL,
    profitBounds: tiers,
  };
}
