import { describe, expect, it } from 'vitest';
import {
  buildWeakTrendWeights,
  createSeededRandom,
  evaluatePortfolio,
  generateCoverageDraws,
  portfolioDiagnostics,
} from './coverage-core.js';
import { PACKAGES } from './lottery';

const history = Array.from({ length: 50 }, (_, index) => ({
  lotteryDrawNum: String(26080 - index),
  lotteryDrawTime: `2026-07-${String(31 - (index % 20)).padStart(2, '0')}`,
  lotteryDrawResult: `${1 + (index % 5)} 08 15 24 35 02 11`,
}));

describe('coverage-any-prize-v2', () => {
  it('uses 25 unique front and 10 unique back numbers for standard five', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_5')!;
    const generated = generateCoverageDraws({
      pkg,
      results: history,
      random: createSeededRandom(20260804),
    });

    expect(generated.draws).toHaveLength(5);
    expect(generated.diagnostics.exactFiveLineCoverage).toBe(true);
    expect(generated.diagnostics.uniqueFrontCount).toBe(25);
    expect(generated.diagnostics.uniqueBackCount).toBe(10);
    expect(generated.diagnostics.maxPairFrontOverlap).toBe(0);
    expect(generated.diagnostics.maxPairBackOverlap).toBe(0);
    expect(generated.diagnostics.trendWeight).toBe(0);
    expect(generated.diagnostics.avoidedOfficialDrawCount).toBe(12);
  });

  it.each(PACKAGES)('matches every configured shape for $id', pkg => {
    const generated = generateCoverageDraws({
      pkg,
      results: history,
      random: createSeededRandom(42),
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
    expect(portfolioDiagnostics(generated.draws).standardLineCount).toBe(pkg.price / 2);
  });

  it('caps historical trend influence at 25 percent', () => {
    const weights = buildWeakTrendWeights(history, 0.99);
    expect(weights.trendWeight).toBe(0.25);
    expect(Math.max(...weights.front.slice(1))).toBeLessThan(1.4);
    expect(Math.min(...weights.front.slice(1))).toBeGreaterThan(0.7);
  });

  it('is reproducible with a fixed seed', () => {
    const pkg = PACKAGES.find(item => item.id === 'p_28')!;
    const first = generateCoverageDraws({ pkg, results: history, random: createSeededRandom(7) });
    const second = generateCoverageDraws({ pkg, results: history, random: createSeededRandom(7) });
    expect(first.draws).toEqual(second.draws);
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
