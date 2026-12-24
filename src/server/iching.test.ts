import { describe, expect, it } from 'vitest';
import { castHexagram, castIChingSeed, createSeededUniformRandom, describeCast, HEXAGRAM_NAMES, hexagramFromYang } from './iching';

const bytes = (...values: number[]) => Uint8Array.from([...values, ...Array(32 - values.length).fill(0)]);

describe('I Ching seed casting', () => {
  it('has 64 unique King Wen hexagram names', () => {
    expect(HEXAGRAM_NAMES).toHaveLength(64);
    expect(new Set(HEXAGRAM_NAMES).size).toBe(64);
  });

  it('maps every six-line pattern to a distinct King Wen number', () => {
    const numbers = new Set<number>();
    for (let mask = 0; mask < 64; mask += 1) {
      numbers.add(hexagramFromYang(Array.from({ length: 6 }, (_, i) => (mask >> i) & 1)).number);
    }
    expect(numbers.size).toBe(64);
  });

  it.each([
    [[1, 1, 1, 1, 1, 1], 1, '乾'],
    [[0, 0, 0, 0, 0, 0], 2, '坤'],
    [[1, 1, 1, 0, 0, 0], 11, '泰'],
    [[0, 0, 0, 1, 1, 1], 12, '否'],
    [[1, 0, 1, 0, 1, 0], 63, '既济'],
    [[0, 1, 0, 1, 0, 1], 64, '未济'],
    [[1, 0, 0, 0, 1, 0], 3, '屯'],
    [[1, 1, 0, 0, 0, 0], 19, '临'],
  ])('reads %j (bottom to top) as #%i %s', (yang, number, name) => {
    expect(hexagramFromYang(yang)).toMatchObject({ number, name });
  });

  it('casts with the three-coin method and derives changing lines', () => {
    // All coin bits 0 → every line 6 (old yin): 坤 changing to 乾.
    const allYin = castHexagram(bytes());
    expect(allYin.lines).toEqual([6, 6, 6, 6, 6, 6]);
    expect(allYin.name).toBe('坤');
    expect(allYin.changingLines).toEqual([1, 2, 3, 4, 5, 6]);
    expect(allYin.changed?.name).toBe('乾');
    // All coin bits 1 → every line 9 (old yang): 乾 changing to 坤.
    const allYang = castHexagram(bytes(0xff, 0xff, 0xff));
    expect(allYang.lines).toEqual([9, 9, 9, 9, 9, 9]);
    expect(allYang.name).toBe('乾');
    expect(allYang.changed?.name).toBe('坤');
    expect(describeCast(allYang)).toContain('之卦 坤');
  });

  it('reports no changing lines for young yin/yang only', () => {
    // bits per line: one heads (3+2+2=7, young yang) → pattern 001 repeated.
    let value = 0;
    for (let line = 0; line < 6; line += 1) value |= 1 << (line * 3);
    const cast = castHexagram(bytes(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff));
    expect(cast.lines).toEqual([7, 7, 7, 7, 7, 7]);
    expect(cast.changingLines).toEqual([]);
    expect(cast.changed).toBeNull();
    expect(describeCast(cast)).toContain('无动爻');
  });

  it('is deterministic for the same entropy and differs for different entropy', () => {
    const a = castIChingSeed(bytes(1, 2, 3, 4));
    const b = castIChingSeed(bytes(1, 2, 3, 4));
    const c = castIChingSeed(bytes(1, 2, 3, 5));
    const draw = (r: () => number) => Array.from({ length: 8 }, r);
    expect(draw(a.random)).toEqual(draw(b.random));
    expect(a.seedDigest).toBe(b.seedDigest);
    expect(c.seedDigest).not.toBe(a.seedDigest);
  });

  it('produces a uniform stream in [0, 1)', () => {
    const random = createSeededUniformRandom(bytes(9, 9, 9));
    const buckets = Array(35).fill(0);
    const samples = 70_000;
    for (let i = 0; i < samples; i += 1) {
      const value = random();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      buckets[Math.floor(value * 35)] += 1;
    }
    const expected = samples / 35;
    const chiSquare = buckets.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
    // 34 degrees of freedom: p = 0.001 critical value is about 65.2.
    expect(chiSquare).toBeLessThan(65.2);
  });
});
