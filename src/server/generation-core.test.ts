import { describe, expect, it } from 'vitest';
import { expandPortfolio, generateRandomDraws, standardLineKey } from '../shared/coverage-core';
import { PACKAGES } from '../shared/lottery';
import { generateDraws } from './generation-core';
import { castIChingSeed } from './iching';

const pkg = (id: string) => PACKAGES.find(item => item.id === id)!;
// Same sampler the I Ching mode uses, without the per-ticket probability receipt (keeps the test fast).
const generateRandomDrawsFromCast = (seedBytes: Uint8Array) =>
  ({ draws: generateRandomDraws({ pkg: pkg('p_5'), random: castIChingSeed(seedBytes).random }) });
const entropy = Uint8Array.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 0xff));

describe('local-only number generation', () => {
  it('generates I Ching tickets from the cast seed, uniformly and reproducibly', () => {
    const first = generateDraws({ mode: 'iching', pkg: pkg('p_28'), results: [] }, { ichingSeed: castIChingSeed(entropy) });
    const again = generateDraws({ mode: 'iching', pkg: pkg('p_28'), results: [] }, { ichingSeed: castIChingSeed(entropy) });
    expect(first.source).toBe('iching_local');
    expect(first.strategyVersion).toBe('iching-seeded-uniform-v1');
    expect(first.draws).toEqual(again.draws);
    expect(first.draws.map(draw => [draw.front.length, draw.back.length])).toEqual(
      pkg('p_28').configs.flatMap(config => Array.from({ length: config.count }, () => [config.f, config.b])),
    );
    expect(first.sourceDetail).toMatch(/^第\d+卦 /);
    expect(first.postProcess.iching?.name).toBeTruthy();
    expect(first.postProcess.coverage?.standardLineCount).toBe(14);
    const keys = expandPortfolio(first.draws).map(standardLineKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('excludes already purchased lines and keeps locked lines in I Ching mode', () => {
    const excluded = [{ front: [1, 2, 3, 4, 5], back: [1, 2] }];
    const locked = { front: [6, 7, 8, 9, 10], back: [3, 4] };
    const result = generateDraws({
      mode: 'iching', pkg: pkg('p_5'), results: [], excludedDraws: excluded, fixedDraws: [locked, null, null, null, null],
    }, { ichingSeed: castIChingSeed(entropy) });
    expect(result.draws[0]).toEqual(locked);
    const keys = result.draws.map(standardLineKey);
    expect(keys).not.toContain(standardLineKey(excluded[0]));
  });

  it('draws every ball with roughly equal frequency in I Ching mode', () => {
    const counts = Array(36).fill(0);
    for (let i = 0; i < 400; i += 1) {
      // Distinct entropy per cast: the draw index is written into the first two bytes.
      const seedBytes = Uint8Array.from(Array.from({ length: 32 }, (_, j) => (j === 0 ? i & 0xff : j === 1 ? i >> 8 : j * 29) & 0xff));
      const { draws } = generateRandomDrawsFromCast(seedBytes);
      draws.forEach(draw => draw.front.forEach(ball => { counts[ball] += 1; }));
    }
    const expected = (400 * 5 * 5) / 35;
    const chiSquare = counts.slice(1).reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
    expect(chiSquare).toBeLessThan(65.2);
  });

  it('never calls the network for any mode', () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => { throw new Error('network must not be used'); }) as typeof fetch;
    try {
      for (const mode of ['random', 'stats', 'iching'] as const) {
        const result = generateDraws({ mode, pkg: pkg('p_1'), results: [] });
        expect(result.draws).toHaveLength(1);
        expect(['random_engine', 'coverage_engine', 'iching_local']).toContain(result.source);
      }
    } finally {
      globalThis.fetch = original;
    }
  });
});
