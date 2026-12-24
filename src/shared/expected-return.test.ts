import { describe, expect, it } from 'vitest';
import { currentLevelProbabilities, expectedTicketReturn, TOTAL_STANDARD_OUTCOMES } from './expected-return';
import { TOTAL_OUTCOME_COUNT } from './coverage-core';

describe('expected ticket return under current rules', () => {
  it('uses the same outcome space as the coverage engine', () => {
    expect(TOTAL_STANDARD_OUTCOMES).toBe(TOTAL_OUTCOME_COUNT);
    expect(TOTAL_STANDARD_OUTCOMES).toBe(21_425_712);
  });

  it('computes exact per-level probabilities', () => {
    const p = currentLevelProbabilities();
    expect(p[1] * TOTAL_STANDARD_OUTCOMES).toBeCloseTo(1, 9);
    expect(p[2] * TOTAL_STANDARD_OUTCOMES).toBeCloseTo(20, 9);
    const anyPrize = Object.values(p).reduce((a, b) => a + b, 0);
    expect(anyPrize).toBeCloseTo(0.0667047611, 9);
    expect(p[7] / anyPrize).toBeGreaterThan(0.9);
  });

  it('returns about 27.7% of a single line in fixed tiers below the 800M pool tier', () => {
    const r = expectedTicketReturn(1, '500000000');
    expect(r.cost).toBe(2);
    expect(r.poolTier).toBe('normal');
    expect(r.fixedTierReturn).toBeCloseTo(0.5549596, 6);
    expect(r.fixedTierRatio).toBeCloseTo(0.2774798, 6);
  });

  it('switches to the high tier at 800M and parses comma amounts', () => {
    expect(expectedTicketReturn(1, '799,999,999.99').poolTier).toBe('normal');
    const high = expectedTicketReturn(1, '800,000,000');
    expect(high.poolTier).toBe('high');
    expect(high.fixedTierReturn).toBeGreaterThan(expectedTicketReturn(1, '1').fixedTierReturn);
  });

  it('falls back to the lower tier when the pool is unknown', () => {
    const r = expectedTicketReturn(5, undefined);
    expect(r.poolTier).toBe('unknown');
    expect(r.fixedTierReturn).toBeCloseTo(expectedTicketReturn(5, '0').fixedTierReturn, 12);
  });

  it('is linear in line count, so a 28-yuan package (14 lines) is 14x a single line', () => {
    const one = expectedTicketReturn(1, '0');
    const pkg = expectedTicketReturn(14, '0');
    expect(pkg.cost).toBe(28);
    expect(pkg.fixedTierReturn).toBeCloseTo(one.fixedTierReturn * 14, 12);
    expect(pkg.fixedTierRatio).toBeCloseTo(one.fixedTierRatio, 12);
    expect(pkg.upperPrizeExpectedHits).toBeCloseTo(14 * 21 / TOTAL_STANDARD_OUTCOMES, 15);
  });

  it('guards invalid line counts', () => {
    expect(expectedTicketReturn(0).cost).toBe(0);
    expect(expectedTicketReturn(-3).fixedTierRatio).toBe(0);
    expect(expectedTicketReturn(1.5).lineCount).toBe(0);
  });
});
