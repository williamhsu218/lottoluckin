const RAW_HISTORY_LIMIT = 12;
const STATS_HISTORY_LIMIT = 50;
const FRONT_MAX = 35;
const BACK_MAX = 12;

function padNumber(value) {
  return String(value).padStart(2, '0');
}

function normalizeHistoryDraw(result) {
  if (!result || typeof result !== 'object') return null;
  const numbers = String(result.lotteryDrawResult || '').match(/\d+/g)?.map(Number) || [];
  const front = numbers.slice(0, 5);
  const back = numbers.slice(5, 7);
  if (
    front.length !== 5 ||
    back.length !== 2 ||
    new Set(front).size !== 5 ||
    new Set(back).size !== 2 ||
    front.some(number => !Number.isInteger(number) || number < 1 || number > FRONT_MAX) ||
    back.some(number => !Number.isInteger(number) || number < 1 || number > BACK_MAX)
  ) {
    return null;
  }

  return {
    lotteryDrawNum: String(result.lotteryDrawNum || ''),
    lotteryDrawTime: String(result.lotteryDrawTime || ''),
    front: [...front].sort((a, b) => a - b),
    back: [...back].sort((a, b) => a - b),
  };
}

function countNumbers(draws, field, max) {
  const counts = Array(max + 1).fill(0);
  draws.forEach(draw => draw[field].forEach(number => {
    counts[number] += 1;
  }));
  return counts;
}

function rankedNumbers(counts, limit, direction) {
  return Array.from({ length: counts.length - 1 }, (_, index) => index + 1)
    .sort((left, right) => {
      const countDiff = direction === 'hot'
        ? counts[right] - counts[left]
        : counts[left] - counts[right];
      return countDiff || left - right;
    })
    .slice(0, limit)
    .map(number => `${padNumber(number)}×${counts[number]}`)
    .join(' ');
}

function formatWindowStats(draws, requestedWindow) {
  const sample = draws.slice(0, requestedWindow);
  const frontCounts = countNumbers(sample, 'front', FRONT_MAX);
  const backCounts = countNumbers(sample, 'back', BACK_MAX);
  return [
    `近${requestedWindow}期（有效${sample.length}期）`,
    `前区高频 ${rankedNumbers(frontCounts, 6, 'hot')}`,
    `前区低频 ${rankedNumbers(frontCounts, 6, 'cold')}`,
    `后区高频 ${rankedNumbers(backCounts, 4, 'hot')}`,
    `后区低频 ${rankedNumbers(backCounts, 4, 'cold')}`,
  ].join('；');
}

function formatOmissions(draws, field, max, limit) {
  return Array.from({ length: max }, (_, index) => index + 1)
    .map(number => {
      const lastSeenIndex = draws.findIndex(draw => draw[field].includes(number));
      return {
        number,
        omission: lastSeenIndex < 0 ? draws.length : lastSeenIndex,
        unseen: lastSeenIndex < 0,
      };
    })
    .sort((left, right) => right.omission - left.omission || left.number - right.number)
    .slice(0, limit)
    .map(item => `${padNumber(item.number)}:${item.omission}${item.unseen ? '+' : ''}期`)
    .join(' ');
}

function formatTrend(draws, field, max, limit) {
  const recent = draws.slice(0, Math.min(RAW_HISTORY_LIMIT, draws.length));
  const baseline = draws.slice(recent.length);
  if (baseline.length === 0) return '样本不足';

  const recentCounts = countNumbers(recent, field, max);
  const baselineCounts = countNumbers(baseline, field, max);
  const ranked = Array.from({ length: max }, (_, index) => index + 1)
    .map(number => ({
      number,
      delta: recentCounts[number] / recent.length - baselineCounts[number] / baseline.length,
    }))
    .sort((left, right) => right.delta - left.delta || left.number - right.number);
  const rising = ranked.slice(0, limit).map(item => padNumber(item.number)).join(' ');
  const falling = [...ranked].reverse().slice(0, limit).map(item => padNumber(item.number)).join(' ');
  return `升温 ${rising}；降温 ${falling}`;
}

function intersectionSize(left, right) {
  const rightSet = new Set(right);
  return left.filter(number => rightSet.has(number)).length;
}

function formatStructure(draws) {
  const recent = draws.slice(0, RAW_HISTORY_LIMIT);
  let odd = 0;
  let even = 0;
  const zones = [0, 0, 0];
  let consecutiveDraws = 0;
  recent.forEach(draw => {
    draw.front.forEach(number => {
      if (number % 2 === 0) even += 1;
      else odd += 1;
      if (number <= 12) zones[0] += 1;
      else if (number <= 24) zones[1] += 1;
      else zones[2] += 1;
    });
    if (draw.front.some((number, index) => index > 0 && number - draw.front[index - 1] === 1)) {
      consecutiveDraws += 1;
    }
  });

  const adjacentPairs = recent.slice(0, -1).map((draw, index) => ({
    front: intersectionSize(draw.front, recent[index + 1].front),
    back: intersectionSize(draw.back, recent[index + 1].back),
  }));
  const average = (field) => adjacentPairs.length === 0
    ? '0.00'
    : (adjacentPairs.reduce((sum, pair) => sum + pair[field], 0) / adjacentPairs.length).toFixed(2);

  return `近${recent.length}期结构：前区奇偶总计 ${odd}:${even}；三区(1-12/13-24/25-35) ${zones.join(':')}；含连号 ${consecutiveDraws}/${recent.length}期；相邻期平均重号 前区${average('front')} 后区${average('back')}`;
}

export function buildHistoryAnalysis(results) {
  const draws = (Array.isArray(results) ? results : [])
    .slice(0, STATS_HISTORY_LIMIT)
    .map(normalizeHistoryDraw)
    .filter(Boolean);
  if (draws.length === 0) return '有效样本：0期，无法计算历史统计。';

  return [
    `有效样本：${draws.length}期（最多使用${STATS_HISTORY_LIMIT}期）`,
    formatWindowStats(draws, 12),
    formatWindowStats(draws, 30),
    formatWindowStats(draws, 50),
    `当前遗漏：前区 ${formatOmissions(draws, 'front', FRONT_MAX, 8)}；后区 ${formatOmissions(draws, 'back', BACK_MAX, 4)}`,
    `短期变化（近12期相对更早样本）：前区 ${formatTrend(draws, 'front', FRONT_MAX, 5)}；后区 ${formatTrend(draws, 'back', BACK_MAX, 3)}`,
    formatStructure(draws),
    '说明：以上仅为历史描述性统计，用于控制候选号码的分散性，不代表中奖概率变化。',
  ].join('\n');
}

function candidateCount(targetCount) {
  return Math.max(targetCount + 2, Math.ceil(targetCount * 1.5));
}

export function buildAiPrompt({ mode, pkg, results }) {
  let prompt = '';
  let systemInstruction = '';
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  if (mode === 'stats') {
    const normalizedHistory = (Array.isArray(results) ? results : [])
      .slice(0, STATS_HISTORY_LIMIT)
      .map(normalizeHistoryDraw)
      .filter(Boolean);
    const historySummary = normalizedHistory
      .slice(0, RAW_HISTORY_LIMIT)
      .map(draw => `期号:${draw.lotteryDrawNum} 日期:${draw.lotteryDrawTime} 前区:${draw.front.map(padNumber).join(' ')} 后区:${draw.back.map(padNumber).join(' ')}`)
      .join('\n');
    systemInstruction = '作为中国体彩超级大乐透候选号码生成助手，请优先使用程序预先计算的多窗口统计摘要，并结合最近12期原始开奖数据生成分散候选。不要自行夸大冷热、遗漏或趋势的预测价值，不要声称号码有确定中奖概率。返回严格 JSON。';
    prompt = `历史统计摘要：\n${buildHistoryAnalysis(results)}\n\n最近${normalizedHistory.slice(0, RAW_HISTORY_LIMIT).length}期原始开奖：\n${historySummary || '无有效历史记录'}\n\n生成批次随机因子：${nonce}\n请为服务端筛选提供如下候选号码：\n`;
  } else {
    systemInstruction = '作为一位熟悉《易经》理数与先天八卦阵列的数字推演助手，请结合当前时辰与随机因子，生成一组分散且有差异的超级大乐透候选号码。不要固定套用常见吉数，不要声称号码有确定中奖概率。返回严格 JSON。';
    prompt = `当前时间时间戳：${Date.now()}\n生成批次随机因子：${nonce}\n请根据易经理数，为服务端筛选提供如下候选号码：\n`;
  }

  pkg.configs.forEach(c => {
    const label = mode === 'stats' ? '号码组合' : '推演号码组合';
    prompt += `- 最终需要 ${c.count} 注${label}；请提供 ${candidateCount(c.count)} 注候选，每注严格包含 ${c.f} 个前区号码(1-35) 和 ${c.b} 个后区号码(1-12)。\n`;
  });
  prompt += '\n硬性要求：\n';
  prompt += '- 每一注内部数字必须唯一，前区升序，后区升序，并严格匹配对应候选规格。\n';
  prompt += '- JSON 数字必须使用普通十进制整数，禁止写成 01、02、03 等带前导零的形式。\n';
  prompt += '- 多注之间必须尽量分散：任意两注前区重合不超过 2 个，后区重合不超过 1 个；如果是复式，也要尽量减少与其他注的重合。\n';
  prompt += '- 不要直接复制最近 12 期中的任意一期开奖结果，也不要连续多注使用同一组高频数字。\n';
  prompt += '- 必须按各规格返回足够候选，只返回 {"draws":[{"front":[...],"back":[...]}]}，不要说明分析过程。';

  return { prompt, systemInstruction };
}

function normalizeCandidate(draw, spec) {
  if (!draw || typeof draw !== 'object' || !Array.isArray(draw.front) || !Array.isArray(draw.back)) {
    return null;
  }
  const front = draw.front.map(Number).sort((a, b) => a - b);
  const back = draw.back.map(Number).sort((a, b) => a - b);
  if (
    front.length !== spec.f ||
    back.length !== spec.b ||
    new Set(front).size !== spec.f ||
    new Set(back).size !== spec.b ||
    front.some(number => !Number.isInteger(number) || number < 1 || number > FRONT_MAX) ||
    back.some(number => !Number.isInteger(number) || number < 1 || number > BACK_MAX)
  ) {
    return null;
  }
  return { front, back };
}

function drawKey(draw) {
  return `${draw.front.join(',')}|${draw.back.join(',')}`;
}

function overlapScore(draw, selected) {
  return selected.reduce((score, existing) => {
    const frontOverlap = intersectionSize(draw.front, existing.front);
    const backOverlap = intersectionSize(draw.back, existing.back);
    return score + frontOverlap * frontOverlap + backOverlap * backOverlap * 2;
  }, 0);
}

function satisfiesOverlap(draw, selected) {
  return selected.every(existing =>
    intersectionSize(draw.front, existing.front) <= 2 &&
    intersectionSize(draw.back, existing.back) <= 1
  );
}

function randomSample(max, count, random) {
  const available = Array.from({ length: max }, (_, index) => index + 1);
  const sample = [];
  while (sample.length < count && available.length > 0) {
    const rawIndex = Math.floor(random() * available.length);
    const index = Math.max(0, Math.min(available.length - 1, rawIndex));
    sample.push(available.splice(index, 1)[0]);
  }
  return sample.sort((a, b) => a - b);
}

function generateSupplement(spec, selected, recentKeys, random) {
  let bestCompatible = null;
  let bestCompatibleScore = Number.POSITIVE_INFINITY;
  let bestRelaxed = null;
  let bestRelaxedScore = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 1200; attempt += 1) {
    const candidate = {
      front: randomSample(FRONT_MAX, spec.f, random),
      back: randomSample(BACK_MAX, spec.b, random),
    };
    const key = drawKey(candidate);
    if (recentKeys.has(key) || selected.some(draw => drawKey(draw) === key)) continue;
    const score = overlapScore(candidate, selected);
    if (satisfiesOverlap(candidate, selected) && score < bestCompatibleScore) {
      bestCompatible = candidate;
      bestCompatibleScore = score;
      if (score === 0) break;
    } else if (score < bestRelaxedScore) {
      bestRelaxed = candidate;
      bestRelaxedScore = score;
    }
  }
  const best = bestCompatible || bestRelaxed;
  return {
    draw: best || {
      front: randomSample(FRONT_MAX, spec.f, random),
      back: randomSample(BACK_MAX, spec.b, random),
    },
    relaxedOverlap: !bestCompatible,
  };
}

export function finalizeAiDraws(rawDraws, pkg, results, options = {}) {
  const random = typeof options.random === 'function' ? options.random : Math.random;
  const specs = (pkg?.configs || []).flatMap(config =>
    Array.from({ length: config.count }, () => ({ f: config.f, b: config.b }))
  );
  const candidates = Array.isArray(rawDraws) ? rawDraws : [];
  const recentKeys = new Set(
    (Array.isArray(results) ? results : [])
      .slice(0, RAW_HISTORY_LIMIT)
      .map(normalizeHistoryDraw)
      .filter(Boolean)
      .map(drawKey)
  );
  const slots = Array(specs.length).fill(null);
  const usedCandidateIndexes = new Set();

  specs.forEach((spec, slotIndex) => {
    const selected = slots.filter(Boolean);
    for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
      if (usedCandidateIndexes.has(candidateIndex)) continue;
      const candidate = normalizeCandidate(candidates[candidateIndex], spec);
      if (
        !candidate ||
        recentKeys.has(drawKey(candidate)) ||
        selected.some(draw => drawKey(draw) === drawKey(candidate)) ||
        !satisfiesOverlap(candidate, selected)
      ) {
        continue;
      }
      slots[slotIndex] = candidate;
      usedCandidateIndexes.add(candidateIndex);
      break;
    }
  });

  let supplementedCount = 0;
  let relaxedOverlapCount = 0;
  specs.forEach((spec, slotIndex) => {
    if (slots[slotIndex]) return;
    const selected = slots.filter(Boolean);
    const supplement = generateSupplement(spec, selected, recentKeys, random);
    slots[slotIndex] = supplement.draw;
    supplementedCount += 1;
    if (supplement.relaxedOverlap) relaxedOverlapCount += 1;
  });

  return {
    draws: slots,
    postProcess: {
      requestedCount: specs.length,
      candidateCount: candidates.length,
      acceptedAiCount: usedCandidateIndexes.size,
      supplementedCount,
      relaxedOverlapCount,
    },
  };
}

export function parseAiDraws(value) {
  const toNumberList = (input) => {
    const raw = Array.isArray(input)
      ? input
      : typeof input === 'string'
        ? input.split(/[\s,，、|+]+/)
        : [];

    return raw
      .map(Number)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
  };

  const normalizeDraw = (item) => {
    if (!item || typeof item !== 'object') return null;

    const front = toNumberList(
      item.front ?? item.fronts ?? item.red ?? item.reds ?? item.redBalls ?? item.red_balls ??
      item.redNumbers ?? item.frontNumbers ?? item.frontBalls ?? item.front_area ?? item.frontArea ??
      item.front_zone ?? item.frontZone ?? item.qianqu ?? item['前区'] ?? item['前区号码'] ?? item['红球'],
    );
    const back = toNumberList(
      item.back ?? item.backs ?? item.blue ?? item.blues ?? item.blueBalls ?? item.blue_balls ??
      item.blueNumbers ?? item.backNumbers ?? item.backBalls ?? item.back_area ?? item.backArea ??
      item.back_zone ?? item.backZone ?? item.houqu ?? item['后区'] ?? item['后区号码'] ?? item['蓝球'],
    );

    return front.length > 0 && back.length > 0 ? { front, back } : null;
  };

  const collectTextDraws = (text) => {
    const draws = [];
    const pattern = /(?:前区|红球|front(?:\s*area)?|red(?:\s*balls?)?)\s*[:：=\-]?\s*([0-9\s,，、|+]+?)(?:后区|蓝球|back(?:\s*area)?|blue(?:\s*balls?)?)\s*[:：=\-]?\s*([0-9\s,，、|+]+)/gi;
    let match;

    while ((match = pattern.exec(text)) !== null) {
      const front = toNumberList(match[1]).filter(n => n >= 1 && n <= 35).slice(0, 5);
      const back = toNumberList(match[2]).filter(n => n >= 1 && n <= 12).slice(0, 2);
      if (front.length === 5 && back.length === 2) {
        draws.push({ front, back });
      }
    }

    return draws;
  };

  const collectDraws = (input, depth = 0) => {
    if (depth > 8 || input == null) return [];
    if (typeof input === 'string') {
      try {
        return collectDraws(parseJsonishArray(input), depth + 1);
      } catch (e) {
        return collectTextDraws(input);
      }
    }

    if (Array.isArray(input)) {
      return input.flatMap(item => collectDraws(item, depth + 1));
    }

    if (typeof input !== 'object') return [];

    const direct = normalizeDraw(input);
    if (direct) return [direct];

    return Object.values(input).flatMap(item => collectDraws(item, depth + 1));
  };

  const seen = new Set();
  return collectDraws(value).filter(draw => {
    const key = `${draw.front.join(',')}|${draw.back.join(',')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseJsonishArray(text) {
  const stripCodeFence = (value) => value
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  const extractJsonRegion = (value) => {
    if (value.startsWith('[') || value.startsWith('{')) return value;
    const arrayStart = value.indexOf('[');
    const arrayEnd = value.lastIndexOf(']');
    const objectStart = value.indexOf('{');
    const objectEnd = value.lastIndexOf('}');
    if (objectStart >= 0 && objectEnd > objectStart && (arrayStart < 0 || objectStart < arrayStart)) {
      return value.slice(objectStart, objectEnd + 1);
    }
    if (arrayStart >= 0 && arrayEnd > arrayStart) {
      return value.slice(arrayStart, arrayEnd + 1);
    }
    return value;
  };

  const normalizeLeadingZeroNumbers = (value) => {
    let normalized = '';
    let inString = false;
    let escaped = false;
    for (let index = 0; index < value.length; index += 1) {
      const character = value[index];
      if (inString) {
        normalized += character;
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') {
        inString = true;
        normalized += character;
        continue;
      }

      const previousToken = normalized.trimEnd().slice(-1);
      const canStartNumber = normalized.trim().length === 0 || ['[', '{', ',', ':'].includes(previousToken);
      if (canStartNumber && (character === '-' || character === '0')) {
        const match = value.slice(index).match(/^-?0\d+/);
        if (match) {
          const nextCharacter = value[index + match[0].length];
          if (nextCharacter == null || /[\s,\]}]/.test(nextCharacter)) {
            const negative = match[0].startsWith('-');
            const digits = match[0].replace(/^-?0+/, '') || '0';
            normalized += `${negative ? '-' : ''}${digits}`;
            index += match[0].length - 1;
            continue;
          }
        }
      }
      normalized += character;
    }
    return normalized;
  };

  const parseCandidate = (value, depth = 0) => {
    const stripped = stripCodeFence(value);
    const candidates = [stripped];
    const extracted = extractJsonRegion(stripped);
    if (extracted !== stripped) candidates.push(extracted);
    let lastError = null;

    for (const candidate of candidates) {
      for (const attempt of [candidate, normalizeLeadingZeroNumbers(candidate)]) {
        try {
          const parsed = JSON.parse(attempt || '[]');
          if (typeof parsed === 'string' && depth < 3) {
            return parseCandidate(parsed, depth + 1);
          }
          return parsed;
        } catch (error) {
          lastError = error;
        }
      }
    }

    if (depth < 3 && candidates.some(candidate => candidate.includes('\\"'))) {
      const unescaped = candidates
        .find(candidate => candidate.includes('\\"'))
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
      return parseCandidate(unescaped, depth + 1);
    }
    throw lastError || new SyntaxError('Unable to parse AI JSON response');
  };

  return parseCandidate(String(text ?? ''));
}
