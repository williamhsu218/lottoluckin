import { describe, expect, it } from 'vitest';
import {
  buildWeakTrendWeights,
  buildProbabilityReceipt,
  createSeededRandom,
  evaluatePortfolio,
  generateCoverageDraws,
  generateRandomDraws,
  portfolioDiagnostics,
} from './coverage-core';
import { PACKAGES } from './lottery';

const history = Array.from({ length: 50 }, (_, index) => ({
  lotteryDrawNum: String(26080 - index),
  lotteryDrawTime: `2026-07-${String(31 - (index % 20)).padStart(2, '0')}`,
  lotteryDrawResult: `${1 + (index % 5)} 08 15 24 35 02 11`,
}));

describe('coverage-objective-v4', () => {
  it('uses 25 unique front and 10 unique back numbers for standard five', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_5')!;
    const generated = generateCoverageDraws({
      pkg,
      results: history,
      random: createSeededRandom(20260804),
      probabilitySampleSize: 2048,
    });

    expect(generated.draws).toHaveLength(5);
    expect(generated.diagnostics.exactFiveLineCoverage).toBe(true);
    expect(generated.diagnostics.uniqueFrontCount).toBe(25);
    expect(generated.diagnostics.uniqueBackCount).toBe(10);
    expect(generated.diagnostics.maxPairFrontOverlap).toBe(0);
    expect(generated.diagnostics.maxPairBackOverlap).toBe(0);
    expect(generated.diagnostics.trendWeight).toBe(0);
    expect(generated.diagnostics.avoidedOfficialDrawCount).toBe(0);
    expect(generated.diagnostics.objective).toBe('any_prize');
    expect(generated.diagnostics.internalDuplicateLineCount).toBe(0);
  });

  it.each(PACKAGES)('matches every configured shape for $id', pkg => {
    const generated = generateCoverageDraws({
      pkg,
      results: history,
      random: createSeededRandom(42),
      candidatePortfolios: 4,
      probabilitySampleSize: 512,
    });
    const expected = pkg.configs.flatMap(config =>
      Array.from({ length: config.count }, () => ({ f: config.f, b: config.b })),
    );
    expect(generated.draws).toHaveLength(expected.length);
    generated.draws.forEach((draw, index) => {
      expect(draw.front).toHaveLength(expected[index].f);
      expect(draw.back).toHaveLength(expected[index].b);
      expect(new Set(draw.front).size).toBe(expected[index].f);
      expect(new Set(draw.back).size).toBe(expected[index].b);
    });
    const diagnostics = portfolioDiagnostics(generated.draws);
    expect(diagnostics.standardLineCount).toBe(pkg.price / 2);
    expect(diagnostics.uniqueStandardLineCount).toBe(pkg.price / 2);
    expect(diagnostics.internalDuplicateLineCount).toBe(0);
  });

  it('caps historical trend influence at 25 percent', () => {
    const weights = buildWeakTrendWeights(history, 0.99);
    expect(weights.trendWeight).toBe(0.25);
    expect(Math.max(...weights.front.slice(1))).toBeLessThan(1.4);
    expect(Math.min(...weights.front.slice(1))).toBeGreaterThan(0.7);
  });

  it('is reproducible with a fixed seed', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_28')!;
    const first = generateCoverageDraws({ pkg, results: history, random: createSeededRandom(7), candidatePortfolios: 4, probabilitySampleSize: 256 });
    const second = generateCoverageDraws({ pkg, results: history, random: createSeededRandom(7), candidatePortfolios: 4, probabilitySampleSize: 256 });
    expect(first.draws).toEqual(second.draws);
  });

  it('detects a simple line duplicated inside a compound ticket', () => {
    const diagnostics = portfolioDiagnostics([
      { front: [1, 2, 3, 4, 5], back: [1, 2] },
      { front: [1, 2, 3, 4, 5, 6], back: [1, 2] },
    ]);
    expect(diagnostics.standardLineCount).toBe(7);
    expect(diagnostics.uniqueStandardLineCount).toBe(6);
    expect(diagnostics.internalDuplicateLineCount).toBe(1);
  });

  it('excludes every expanded line already purchased for the target draw', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_28')!;
    const purchased = [{ front: [1, 2, 3, 4, 5, 6], back: [1, 2] }];
    const generated = generateCoverageDraws({
      pkg,
      results: history,
      excludedDraws: purchased,
      random: createSeededRandom(230),
      candidatePortfolios: 8,
      probabilitySampleSize: 1024,
    });
    expect(generated.diagnostics.excludedStandardLineCount).toBe(6);
    expect(generated.diagnostics.externalDuplicateLineCount).toBe(0);
    expect(generated.diagnostics.newStandardLineCount).toBe(pkg.price / 2);
  });

  it('keeps locked lines and reports exact first and major-prize probabilities', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_5')!;
    const locked = { front: [1, 2, 3, 4, 5], back: [1, 2] };
    const generated = generateCoverageDraws({
      pkg,
      fixedDraws: [locked, null, null, null, null],
      random: createSeededRandom(99),
      candidatePortfolios: 4,
      probabilitySampleSize: 2048,
    });
    expect(generated.draws[0]).toEqual(locked);
    expect(generated.diagnostics.probability?.ticketFirstPrizeOutcomeCount).toBe(5);
    expect(generated.diagnostics.probability?.ticketMajorPrizeOutcomeCount).toBeGreaterThan(216);
  });

  it('computes the exact single-line first and major-prize combination counts', () => {
    const receipt = buildProbabilityReceipt(
      [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      [],
      8192,
    );
    expect(receipt.ticketFirstPrizeOutcomeCount).toBe(1);
    expect(receipt.ticketFirstPrizeProbability).toBeCloseTo(1 / 21_425_712, 14);
    expect(receipt.ticketMajorPrizeOutcomeCount).toBe(216);
    expect(receipt.ticketAnyPrizeEstimate).toBeGreaterThan(0.05);
    expect(receipt.ticketAnyPrizeEstimate).toBeLessThan(0.08);
  });

  it('selects a multi-prize portfolio by its measured at-least-two-win rate', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_5')!;
    const random = generateRandomDraws({ pkg, random: createSeededRandom(20260917) });
    const baseline = buildProbabilityReceipt(random, [], 8192);
    const optimized = generateCoverageDraws({
      pkg,
      random: createSeededRandom(20261220),
      objective: 'multi_prize',
      candidatePortfolios: 32,
      probabilitySampleSize: 8192,
    });
    expect(optimized.diagnostics.probability!.ticketMultiAnyPrizeEstimate)
      .toBeGreaterThan(baseline.ticketMultiAnyPrizeEstimate);
  });

  it('labels an any-prize result using expanded standard lines', () => {
    const result = evaluatePortfolio(
      [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
      { front: [1, 2, 3, 20, 30], back: [7, 8] },
    );
    expect(result.wonAny).toBe(true);
    expect(result.bestLevel).toBe(7);
    expect(result.winningLines).toBe(1);
  });
});
