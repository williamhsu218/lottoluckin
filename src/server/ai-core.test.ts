import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateAiDraws } from './ai-core.js';

describe('server AI generation post-processing', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('sends multi-window statistics and supplements a partial custom LLM response', async () => {
    vi.stubEnv('LLM_API_URL', 'https://llm.example.test/chat/completions');
    vi.stubEnv('LLM_API_KEY', 'test-only-key');
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const requestBody = JSON.parse(String(init?.body || '{}'));
      expect(requestBody.messages[0].content).toContain('对应候选规格');
      expect(requestBody.messages[1].content).toContain('有效样本：50期');
      expect(requestBody.messages[1].content).toContain('最近12期原始开奖');
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: '{"draws":[{"front":[06,07,08,09,10],"back":[01,02]},{"front":[11,11,12,13,14],"back":[03,04]},{"front":[31,32,33,34,36],"back":[05,06]}]}',
          },
        }],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const results = Array.from({ length: 50 }, (_, index) => ({
      lotteryDrawNum: String(26050 - index),
      lotteryDrawResult: '01 02 03 04 05 06 07',
      lotteryDrawTime: `2026-07-${String(23 - (index % 20)).padStart(2, '0')}`,
    }));
    const generated = await generateAiDraws({
      mode: 'stats',
      pkg: {
        id: 'server-validation',
        name: '服务端校验',
        price: 0,
        desc: '',
        configs: [{ f: 5, b: 2, count: 2 }],
      },
      results,
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(generated.source).toBe('custom_llm');
    expect(generated.draws).toHaveLength(2);
    expect(generated.draws[0]).toEqual({ front: [6, 7, 8, 9, 10], back: [1, 2] });
    expect(generated.postProcess).toMatchObject({
      requestedCount: 2,
      candidateCount: 3,
      acceptedAiCount: 1,
      supplementedCount: 1,
      relaxedOverlapCount: 0,
    });
  });

  it('rejects an AI response when no candidate passes server validation', async () => {
    vi.stubEnv('LLM_API_URL', 'https://llm.example.test/chat/completions');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            draws: [{ front: [1, 1, 2, 3, 4], back: [1, 2] }],
          }),
        },
      }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })));

    await expect(generateAiDraws({
      mode: 'stats',
      pkg: {
        id: 'server-rejection',
        name: '服务端拒绝',
        price: 0,
        desc: '',
        configs: [{ f: 5, b: 2, count: 1 }],
      },
      results: [],
    })).rejects.toThrow('none passed server validation');
  });
});
