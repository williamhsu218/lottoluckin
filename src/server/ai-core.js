import { GoogleGenAI } from '@google/genai';
import { buildAiPrompt, finalizeAiDraws, parseAiDraws } from '../shared/ai-core.js';
import { generateCoverageDraws } from '../shared/coverage-core.js';

function getEnv(name) {
  return globalThis.Netlify?.env?.get(name) ?? process.env[name];
}

export async function generateAiDraws(input) {
  if (input.mode === 'stats' && /^p_(1|5|18|28|58|88)$/.test(String(input.pkg?.id || ''))) {
    const optimized = generateCoverageDraws({
      pkg: input.pkg,
      results: input.results,
      recentDraws: input.recentDraws || [],
    });
    return {
      draws: optimized.draws,
      source: 'coverage_engine',
      strategyVersion: optimized.strategyVersion,
      postProcess: {
        requestedCount: optimized.draws.length,
        candidateCount: optimized.draws.length,
        acceptedAiCount: 0,
        supplementedCount: 0,
        relaxedOverlapCount: 0,
        coverage: optimized.diagnostics,
      },
    };
  }

  const { prompt, systemInstruction } = buildAiPrompt(input);
  const customUrl = getEnv('LLM_API_URL')?.trim();

  if (customUrl) {
    const apiKey = getEnv('LLM_API_KEY') || getEnv('GEMINI_API_KEY') || '';
    const isChatCompletion = customUrl.endsWith('/chat/completions') || customUrl.includes('/v1/messages');
    const finalUrl = isChatCompletion ? customUrl : customUrl.replace(/\/$/, '') + '/chat/completions';
    const modelToUse = getEnv('LLM_MODEL_NAME')?.trim() || 'gpt-3.5-turbo';
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    let res;
    try {
      res = await fetch(finalUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: modelToUse,
          messages: [
            { role: 'system', content: systemInstruction + '\nReturn JSON only. 第一字符必须是 {，不要解释、不要分析、不要 Markdown。JSON schema: {"draws":[{"front":[1,2,3,4,5],"back":[1,2]}]}。每一项 front/back 的长度必须严格匹配用户提示中的对应候选规格。JSON 数字禁止使用前导零。' },
            { role: 'user', content: prompt },
          ],
          temperature: 0.75,
          top_p: 0.95,
          presence_penalty: 0.25,
          max_tokens: 700,
          stream: false,
          thinking: { type: 'disabled' },
          response_format: { type: 'json_object' },
        }),
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error('Custom LLM timed out after 15s');
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }

    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      throw new Error(`Custom LLM Error: ${res.status} ${res.statusText}${errorText ? ` - ${errorText.slice(0, 300)}` : ''}`);
    }

    const jsonResp = await res.json();
    const textResponse = jsonResp.choices?.[0]?.message?.content || jsonResp.message?.content || '';
    const draws = parseAiDraws(textResponse);
    if (draws.length === 0) {
      throw new Error(`Custom LLM returned no usable draws. Message content: ${String(textResponse || JSON.stringify(jsonResp)).slice(0, 800)}`);
    }

    const finalized = finalizeAiDraws(draws, input.pkg, input.results);
    if (finalized.postProcess.acceptedAiCount === 0) {
      throw new Error('Custom LLM returned candidates, but none passed server validation');
    }
    return { ...finalized, source: 'custom_llm' };
  }

  const geminiKey = getEnv('GEMINI_API_KEY')?.trim();
  if (!geminiKey) throw new Error('Server AI key is not configured');

  const ai = new GoogleGenAI({ apiKey: geminiKey });
  const response = await ai.models.generateContent({
    model: getEnv('GEMINI_MODEL_NAME') || 'gemini-3.1-pro-preview',
    contents: prompt,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            front: { type: 'ARRAY', items: { type: 'NUMBER' } },
            back: { type: 'ARRAY', items: { type: 'NUMBER' } },
          },
          required: ['front', 'back'],
        },
      },
    },
  });

  const draws = parseAiDraws(response.text?.trim() || '[]');
  if (draws.length === 0) {
    throw new Error(`Gemini returned no usable draws. Raw response: ${(response.text || '').slice(0, 500)}`);
  }

  const finalized = finalizeAiDraws(draws, input.pkg, input.results);
  if (finalized.postProcess.acceptedAiCount === 0) {
    throw new Error('Gemini returned candidates, but none passed server validation');
  }
  return { ...finalized, source: 'gemini' };
}
