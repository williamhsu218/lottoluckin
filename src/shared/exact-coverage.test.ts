import { describe, expect, it } from 'vitest';
import { allFrontOutcomeMasks, createExactAnyPrizeCounter, exactAnyPrizeOutcomeCount, popcount } from './exact-coverage';
import { buildProbabilityReceipt, createSeededRandom, generateCoverageDraws, generateRandomDraws, portfolioDiagnostics } from './coverage-core';
import { PACKAGES } from './lottery';
import { expectedTicketReturn } from './expected-return';
import { exactPortfolioRisk } from '../../scripts/lib/exact-portfolio-risk';

const single = { front: [1, 2, 3, 4, 5], back: [1, 2] };

describe('exact whole-ticket coverage under uniform draws', () => {
  it('enumerates every front once, including the 31/32-bit boundary', () => {
    const { low, high } = allFrontOutcomeMasks();
    expect(low.length).toBe(324_632);
    const keys = new Set<number>();
    for (let i = 0; i < low.length; i += 1) {
      if (popcount(low[i]) + popcount(high[i]) !== 5) throw new Error(`Invalid front mask at ${i}`);
      keys.add(low[i] + high[i] * 2 ** 31);
    }
    expect(keys.size).toBe(324_632);
  });

  it('matches independent single-line hypergeometric probabilities and ball relabeling', () => {
    const risk = exactPortfolioRisk([single], 2);
    expect(exactAnyPrizeOutcomeCount([single])).toBe(risk.anyPrizeOutcomeCount);
    expect(risk.anyPrizeProbability).toBeCloseTo(0.06670476108331896, 14);
    expect(risk.floatingPrizeOutcomeCount).toBe(21);
    expect(exactAnyPrizeOutcomeCount([{ front: [1, 2, 31, 34, 35], back: [11, 12] }])).toBe(risk.anyPrizeOutcomeCount);
    expect(risk.profitBounds.normal.expectedFixedReturn).toBeCloseTo(expectedTicketReturn(1, 0).fixedTierReturn, 12);
  });

  it('counts duplicate groups once for coverage and covers all outcomes with every back pair', () => {
    expect(exactAnyPrizeOutcomeCount([])).toBe(0);
    expect(exactAnyPrizeOutcomeCount([single, single])).toBe(exactAnyPrizeOutcomeCount([single]));
    expect(exactAnyPrizeOutcomeCount([{ front: single.front, back: Array.from({ length: 12 }, (_, i) => i + 1) }])).toBe(21_425_712);
  });

  it('shares only fully equivalent ball-label structures within a candidate search', () => {
    const counter = createExactAnyPrizeCounter();
    const draws = [single, { front: [3, 4, 5, 6, 7], back: [2, 3] }, { front: [2, 4, 6, 8, 10], back: [3, 4] }];
    const renamed = draws.map(draw => ({ front: draw.front.map(n => 36 - n).sort((a, b) => a - b), back: draw.back.map(n => 13 - n).sort((a, b) => a - b) }));
    expect(counter(draws)).toBe(exactPortfolioRisk(draws, 6).anyPrizeOutcomeCount);
    expect(counter(renamed)).toBe(counter(draws));
    const changed = [draws[0], draws[1], { ...draws[2], front: [2, 4, 6, 8, 11] }];
    expect(counter(changed)).toBe(exactPortfolioRisk(changed, 6).anyPrizeOutcomeCount);
  });

  it.each(['p_36', 'p_66'])('matches a separate full-space compound and payout evaluator for %s', id => {
    const pkg = PACKAGES.find(item => item.id === id)!;
    const draws = generateRandomDraws({ pkg, random: createSeededRandom(20112026) });
    const risk = exactPortfolioRisk(draws, pkg.price);
    expect(exactAnyPrizeOutcomeCount(draws)).toBe(risk.anyPrizeOutcomeCount);
    expect(risk.profitBounds.normal.fixedProfit).toBeLessThanOrEqual(risk.profitBounds.normal.profitUpper);
    expect(risk.profitBounds.high.fixedProfit).toBeLessThanOrEqual(risk.profitBounds.high.profitUpper);
    expect(risk.profitBounds.normal.expectedFixedReturn).toBeCloseTo(expectedTicketReturn(pkg.price / 2, 0).fixedTierReturn, 10);
    expect(risk.profitBounds.high.expectedFixedReturn).toBeCloseTo(expectedTicketReturn(pkg.price / 2, 800_000_000).fixedTierReturn, 10);
  }, 15_000);

  it('includes purchased-pool overlap in exact marginal coverage and reports sample-independent any-prize values', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_36')!;
    const draws = generateRandomDraws({ pkg, random: createSeededRandom(4000) });
    const counter = createExactAnyPrizeCounter([single]);
    const risk = exactPortfolioRisk([...draws, single], pkg.price + 2);
    expect(counter(draws)).toBe(risk.anyPrizeOutcomeCount);
    const small = buildProbabilityReceipt(draws, [single], 1);
    const larger = buildProbabilityReceipt(draws, [single], 2048);
    expect(small.anyPrizeMethod).toBe('exact');
    expect(small.ticketAnyPrizeEstimate).toBe(larger.ticketAnyPrizeEstimate);
    expect(small.combinedAnyPrizeOutcomeCount).toBe(risk.anyPrizeOutcomeCount);
    expect(small.marginalAnyPrizeOutcomeCount).toBe(risk.anyPrizeOutcomeCount - counter([]));
  }, 15_000);

  it('refines a compound portfolio without changing its budget, locks or purchased pool', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_66')!;
    const locked = { front: [25, 26, 27, 28, 29], back: [9, 10] };
    const common = { pkg, excludedDraws: [single], fixedDraws: [locked], candidatePortfolios: 3, probabilitySampleSize: 0 };
    const before = generateCoverageDraws({ ...common, refinementAttempts: 0, random: createSeededRandom(417) });
    const after = generateCoverageDraws({ ...common, refinementAttempts: 12, random: createSeededRandom(417) });
    expect(after.draws[0]).toEqual(locked);
    expect(after.strategyVersion).toBe('coverage-objective-v4');
    expect(exactAnyPrizeOutcomeCount([...after.draws, single])).toBeGreaterThanOrEqual(exactAnyPrizeOutcomeCount([...before.draws, single]));
    expect(portfolioDiagnostics(after.draws, [single])).toMatchObject({ standardLineCount: 33, uniqueStandardLineCount: 33, internalDuplicateLineCount: 0, externalDuplicateLineCount: 0 });
  }, 15_000);
});
