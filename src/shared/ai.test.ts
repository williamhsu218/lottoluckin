import { describe, expect, it, vi } from 'vitest';
import { PACKAGES } from './lottery';
import { buildAiPrompt, compactAiResults, finalizeAiDraws, parseAiDraws, parseJsonishArray } from './ai';

describe('AI prompt and response helpers', () => {
  it('compacts up to 50 AI history results to the three fields used for statistics', () => {
    const oversizedResults = Array.from({ length: 50 }, (_, index) => ({
      lotteryDrawNum: String(26050 - index),
      lotteryDrawResult: '01 02 03 04 05 06 07',
      lotteryDrawTime: `2026-07-${String(23 - (index % 20)).padStart(2, '0')}`,
      poolBalanceAfterdraw: '1000000000',
      prizeLevelList: Array.from({ length: 40 }, () => ({ detail: 'x'.repeat(200) })),
    }));
    const originalBytes = Buffer.byteLength(JSON.stringify(oversizedResults));
    const compacted = compactAiResults(oversizedResults as any);
    const compactedBytes = Buffer.byteLength(JSON.stringify(compacted));

    expect(originalBytes).toBeGreaterThan(64 * 1024);
    expect(compacted).toHaveLength(50);
    expect(compacted[0]).toEqual({
      lotteryDrawNum: '26050',
      lotteryDrawResult: '01 02 03 04 05 06 07',
      lotteryDrawTime: '2026-07-23',
    });
    expect(compactedBytes).toBeLessThan(8 * 1024);
  });

  it('builds stats prompts from 50-period summaries and only 12 raw results', () => {
    const results = Array.from({ length: 50 }, (_, index) => ({
      lotteryDrawNum: String(26050 - index),
      lotteryDrawResult: '01 02 03 04 05 06 07',
      lotteryDrawTime: `2026-07-${String(23 - (index % 20)).padStart(2, '0')}`,
    }));
    const { prompt, systemInstruction } = buildAiPrompt({
      mode: 'stats',
      pkg: PACKAGES[0],
      results,
    });

    expect(systemInstruction).toContain('程序预先计算的多窗口统计摘要');
    expect(prompt).toContain('有效样本：50期');
    expect(prompt).toContain('近12期（有效12期）');
    expect(prompt).toContain('近30期（有效30期）');
    expect(prompt).toContain('近50期（有效50期）');
    expect(prompt).toContain('当前遗漏');
    expect(prompt).toContain('期号:26050');
    expect(prompt).toContain('期号:26039');
    expect(prompt).not.toContain('期号:26038');
    expect(prompt).toContain('最终需要 1 注号码组合；请提供 3 注候选');
    expect(prompt).toContain('任意两注前区重合不超过 2 个');
  });

  it('builds iching prompts with the requested package structure', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1234567890);

    const { prompt, systemInstruction } = buildAiPrompt({
      mode: 'iching',
      pkg: PACKAGES[2],
      results: [],
    });

    expect(systemInstruction).toContain('易经');
    expect(prompt).toContain('1234567890');
    expect(prompt).toContain('最终需要 6 注推演号码组合；请提供 9 注候选');
    expect(prompt).toContain('最终需要 1 注推演号码组合；请提供 3 注候选');

    vi.restoreAllMocks();
  });

  it('selects valid AI candidates that match every package slot', () => {
    const pkg = {
      id: 'validation',
      name: '校验测试',
      price: 0,
      desc: '',
      configs: [
        { f: 5, b: 2, count: 2 },
        { f: 6, b: 2, count: 1 },
      ],
    };
    const result = finalizeAiDraws([
      { front: [1, 2, 3, 4, 5], back: [6, 7] },
      { front: [6, 7, 8, 9, 10], back: [1, 2] },
      { front: [31, 32, 33, 34, 35], back: [11, 13] },
      { front: [11, 12, 13, 14, 15], back: [3, 4] },
      { front: [16, 17, 18, 19, 20, 21], back: [5, 6] },
    ], pkg, [{
      lotteryDrawNum: '26050',
      lotteryDrawResult: '01 02 03 04 05 06 07',
      lotteryDrawTime: '2026-07-23',
    }]);

    expect(result.draws).toEqual([
      { front: [6, 7, 8, 9, 10], back: [1, 2] },
      { front: [11, 12, 13, 14, 15], back: [3, 4] },
      { front: [16, 17, 18, 19, 20, 21], back: [5, 6] },
    ]);
    expect(result.postProcess).toMatchObject({
      requestedCount: 3,
      candidateCount: 5,
      acceptedAiCount: 3,
      supplementedCount: 0,
      relaxedOverlapCount: 0,
    });
  });

  it('supplements missing slots after rejecting malformed AI candidates', () => {
    let state = 0;
    const random = () => {
      state = (state + 0.173) % 1;
      return state;
    };
    const pkg = {
      id: 'supplement',
      name: '补足测试',
      price: 0,
      desc: '',
      configs: [{ f: 5, b: 2, count: 2 }],
    };
    const result = finalizeAiDraws([
      { front: [6, 7, 8, 9, 10], back: [1, 2] },
      { front: [11, 11, 12, 13, 14], back: [3, 4] },
      { front: [31, 32, 33, 34, 36], back: [5, 6] },
    ], pkg, [], { random });

    expect(result.draws).toHaveLength(2);
    expect(result.postProcess.acceptedAiCount).toBe(1);
    expect(result.postProcess.supplementedCount).toBe(1);
    result.draws.forEach(draw => {
      expect(draw.front).toHaveLength(5);
      expect(new Set(draw.front).size).toBe(5);
      expect(draw.front.every(number => number >= 1 && number <= 35)).toBe(true);
      expect(draw.back).toHaveLength(2);
      expect(new Set(draw.back).size).toBe(2);
      expect(draw.back.every(number => number >= 1 && number <= 12)).toBe(true);
    });
  });

  it('parses JSON arrays wrapped in markdown fences', () => {
    expect(parseJsonishArray('```json\n[{"front":[5,1],"back":[2]}]\n```')).toEqual([
      { front: [5, 1], back: [2] },
    ]);
  });

  it('extracts JSON from explanatory model text', () => {
    expect(parseJsonishArray('结果如下：{"draws":[{"front":[1,2,3,4,5],"back":[1,2]}]}')).toEqual({
      draws: [{ front: [1, 2, 3, 4, 5], back: [1, 2] }],
    });
  });

  it('normalizes leading-zero number literals from custom LLM JSON', () => {
    const response = '{"draws":[{"front":[03,11,17,21,26],"back":[02,07]},{"front":[07,09,13,20,31],"back":[05,11]},{"front":[01,06,12,23,29],"back":[08,12]}]}';

    expect(parseAiDraws(response)).toEqual([
      { front: [3, 11, 17, 21, 26], back: [2, 7] },
      { front: [7, 9, 13, 20, 31], back: [5, 11] },
      { front: [1, 6, 12, 23, 29], back: [8, 12] },
    ]);
  });

  it('accepts a stringified and escaped JSON response with leading-zero numbers', () => {
    const response = String.raw`{\"draws\":[{\"front\":[03,11,17,21,26],\"back\":[02,07]}]}`;

    expect(parseAiDraws(response)).toEqual([
      { front: [3, 11, 17, 21, 26], back: [2, 7] },
    ]);
  });

  it('normalizes valid AI draws and filters malformed entries', () => {
    expect(parseAiDraws([
      { front: ['5', 1, 'bad'], back: ['2', 1] },
      { front: [], back: [1, 2] },
      { nope: true },
    ])).toEqual([
      { front: [1, 5], back: [1, 2] },
    ]);
  });

  it('accepts wrapped draw objects', () => {
    expect(parseAiDraws({
      draws: [{ front: ['5', 1, 3, 4, 2], back: ['2', 1] }],
    })).toEqual([
      { front: [1, 2, 3, 4, 5], back: [1, 2] },
    ]);
  });

  it('accepts common LLM field variants and string number lists', () => {
    expect(parseAiDraws({
      combinations: [
        { red: '05 01 03 02 04', blue: '02,01' },
        { '前区': ['10', '09', '08', '07', '06'], '后区': ['12', '11'] },
        { front_area: [15, 14, 13, 12, 11], back_area: [10, 9] },
      ],
    })).toEqual([
      { front: [1, 2, 3, 4, 5], back: [1, 2] },
      { front: [6, 7, 8, 9, 10], back: [11, 12] },
      { front: [11, 12, 13, 14, 15], back: [9, 10] },
    ]);
  });

  it('accepts a single draw object without a wrapper', () => {
    expect(parseAiDraws({ frontNumbers: [3, 2, 1, 5, 4], backNumbers: [2, 1] })).toEqual([
      { front: [1, 2, 3, 4, 5], back: [1, 2] },
    ]);
  });

  it('recursively extracts draws from chat completion shaped responses', () => {
    expect(parseAiDraws({
      choices: [
        {
          message: {
            content: '{"recommendations":[{"redBalls":"05 04 03 02 01","blueBalls":"02 01"}]}',
          },
        },
      ],
    })).toEqual([
      { front: [1, 2, 3, 4, 5], back: [1, 2] },
    ]);
  });

  it('extracts draws from explanatory Chinese text when JSON parsing is impossible', () => {
    expect(parseAiDraws('我们被要求返回JSON，但这里给出号码：前区：05 01 03 02 04 后区：02 01。')).toEqual([
      { front: [1, 2, 3, 4, 5], back: [1, 2] },
    ]);
  });
});
