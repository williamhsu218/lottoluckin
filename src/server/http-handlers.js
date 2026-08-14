import { generateAiDraws } from './ai-core.js';
import { extractOfficialResultList, historyService } from './history-core.js';

export function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

export async function handleAiGenerateRequest(req) {
  try {
    if (req.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
    }

    const body = await req.json().catch(() => ({}));
    const { mode, pkg, results } = body;
    if ((mode !== 'stats' && mode !== 'iching') || !pkg || !Array.isArray(results)) {
      return jsonResponse({ error: 'Invalid generation request' }, { status: 400 });
    }

    const activeResults = mode === 'stats'
      ? extractOfficialResultList(await historyService.refreshHistory({ existingResults: results, force: true }))
      : results;
    const generated = await generateAiDraws({ mode, pkg, results: activeResults });

    return jsonResponse({
      ...generated,
      ...(mode === 'stats' ? { historyResults: activeResults } : {}),
    });
  } catch (err) {
    const statusCode = err.message === 'Server AI key is not configured' ? 503 : 500;
    return jsonResponse({ error: err.message }, { status: statusCode });
  }
}

export async function handleHistoryRequest(req) {
  try {
    if (req.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
    }

    const url = new URL(req.url);
    const force = url.searchParams.get('force') === '1';
    return jsonResponse(await historyService.refreshHistory({ force }));
  } catch (err) {
    console.warn('Lottery history function failed', err);
    return jsonResponse({ error: err.message }, { status: 500 });
  }
}
