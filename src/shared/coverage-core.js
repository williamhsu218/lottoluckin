export const COVERAGE_STRATEGY_VERSION = 'coverage-any-prize-v2';
export const DEFAULT_TREND_WEIGHT = 0;

const FRONT_MAX = 35;
const BACK_MAX = 12;

function intersectionSize(left, right) {
  const rightSet = new Set(right);
  return left.reduce((count, number) => count + (rightSet.has(number) ? 1 : 0), 0);
}

function drawKey(draw) {
  return `${draw.front.join(',')}|${draw.back.join(',')}`;
}

function normalizeHistoryDraw(result) {
  const values = String(result?.lotteryDrawResult || '').match(/\d+/g)?.map(Number) || [];
  const front = values.slice(0, 5).sort((a, b) => a - b);
  const back = values.slice(5, 7).sort((a, b) => a - b);
  if (
    front.length !== 5 || back.length !== 2 ||
    new Set(front).size !== 5 || new Set(back).size !== 2 ||
    front.some(number => number < 1 || number > FRONT_MAX) ||
    back.some(number => number < 1 || number > BACK_MAX)
  ) return null;
  return { front, back };
}

export function createSeededRandom(seed = 1) {
  let state = Number(seed) >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function frequencyRates(draws, field, maximum, drawSize, window) {
  const sample = draws.slice(0, window);
  const counts = Array(maximum + 1).fill(0);
  sample.forEach(draw => draw[field].forEach(number => { counts[number] += 1; }));
  const baseRate = drawSize / maximum;
  return counts.map((count, number) => number === 0
    ? 0
    : (count + 10 * baseRate) / (sample.length + 10));
}

export function buildWeakTrendWeights(results, trendWeight = DEFAULT_TREND_WEIGHT) {
  const draws = (Array.isArray(results) ? results : [])
    .slice(0, 50)
    .map(normalizeHistoryDraw)
    .filter(Boolean);
  const blend = Math.max(0, Math.min(Number(trendWeight) || 0, 0.25));

  function side(field, maximum, drawSize) {
    if (draws.length === 0 || blend === 0) return Array(maximum + 1).fill(1);
    const windows = [
      { size: 12, coefficient: 0.5 },
      { size: 30, coefficient: 0.3 },
      { size: 50, coefficient: 0.2 },
    ];
    const baseRate = drawSize / maximum;
    const scores = Array(maximum + 1).fill(0);
    windows.forEach(window => {
      const rates = frequencyRates(draws, field, maximum, drawSize, window.size);
      for (let number = 1; number <= maximum; number += 1) {
        scores[number] += window.coefficient * Math.log(Math.max(rates[number], 1e-9) / baseRate);
      }
    });
    return scores.map((score, number) => {
      if (number === 0) return 0;
      const trend = Math.exp(Math.max(-0.8, Math.min(0.8, score)));
      return (1 - blend) + blend * trend;
    });
  }

  return {
    front: side('front', FRONT_MAX, 5),
    back: side('back', BACK_MAX, 2),
    historySampleSize: draws.length,
    trendWeight: blend,
  };
}

function weightedSample(maximum, count, weights, random, usage = null) {
  const available = Array.from({ length: maximum }, (_, index) => index + 1);
  const selected = [];
  while (selected.length < count && available.length > 0) {
    const effective = available.map(number => {
      const usagePenalty = usage ? 1 / Math.pow(1 + usage[number], 2.4) : 1;
      return Math.max(1e-9, (weights[number] || 1) * usagePenalty);
    });
    let cursor = random() * effective.reduce((sum, value) => sum + value, 0);
    let selectedIndex = effective.length - 1;
    for (let index = 0; index < effective.length; index += 1) {
      cursor -= effective[index];
      if (cursor <= 0) {
        selectedIndex = index;
        break;
      }
    }
    selected.push(available.splice(selectedIndex, 1)[0]);
  }
  return selected.sort((a, b) => a - b);
}

function specsForPackage(pkg) {
  return (pkg?.configs || []).flatMap(config =>
    Array.from({ length: config.count }, () => ({ f: config.f, b: config.b })),
  );
}

function shuffle(values, random) {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [values[index], values[swap]] = [values[swap], values[index]];
  }
  return values;
}

function exactFiveLineCoverage(specs, weights, random, avoidedDraws) {
  if (
    specs.length !== 5 ||
    !specs.every(spec => spec.f === 5 && spec.b === 2)
  ) return null;
  const fronts = weightedSample(FRONT_MAX, 25, weights.front, random);
  const backs = weightedSample(BACK_MAX, 10, weights.back, random);
  const avoidedKeys = new Set(avoidedDraws.map(drawKey));
  let draws = [];
  for (let attempt = 0; attempt < 80; attempt += 1) {
    shuffle(fronts, random);
    shuffle(backs, random);
    draws = specs.map((_spec, index) => ({
      front: fronts.slice(index * 5, index * 5 + 5).sort((a, b) => a - b),
      back: backs.slice(index * 2, index * 2 + 2).sort((a, b) => a - b),
    }));
    if (draws.every(draw => !avoidedKeys.has(drawKey(draw)))) break;
  }
  return draws;
}

function candidateScore(candidate, selected, recentDraws, frontUsage, backUsage) {
  let score = 0;
  selected.forEach(existing => {
    const frontOverlap = intersectionSize(candidate.front, existing.front);
    const backOverlap = intersectionSize(candidate.back, existing.back);
    score += frontOverlap * frontOverlap * 5 + backOverlap * backOverlap * 8;
    if (drawKey(candidate) === drawKey(existing)) score += 10_000;
  });
  candidate.front.forEach(number => { score += frontUsage[number] * frontUsage[number] * 3; });
  candidate.back.forEach(number => { score += backUsage[number] * backUsage[number] * 5; });
  recentDraws.slice(0, 100).forEach((recent, index) => {
    const decay = 1 / (1 + index / 12);
    const frontOverlap = intersectionSize(candidate.front, recent.front || []);
    const backOverlap = intersectionSize(candidate.back, recent.back || []);
    if (drawKey(candidate) === drawKey(recent)) score += 5000 * decay;
    score += Math.max(0, frontOverlap - 2) * 3 * decay;
    score += Math.max(0, backOverlap - 1) * 5 * decay;
  });
  return score;
}

function spreadPortfolio(specs, weights, recentDraws, random) {
  const selected = [];
  const frontUsage = Array(FRONT_MAX + 1).fill(0);
  const backUsage = Array(BACK_MAX + 1).fill(0);

  specs.forEach(spec => {
    let best = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 260; attempt += 1) {
      const candidate = {
        front: weightedSample(FRONT_MAX, spec.f, weights.front, random, frontUsage),
        back: weightedSample(BACK_MAX, spec.b, weights.back, random, backUsage),
      };
      const score = candidateScore(candidate, selected, recentDraws, frontUsage, backUsage) + random() * 0.001;
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    selected.push(best);
    best.front.forEach(number => { frontUsage[number] += 1; });
    best.back.forEach(number => { backUsage[number] += 1; });
  });
  return selected;
}

function combinationCount(total, selected) {
  if (selected < 0 || selected > total) return 0;
  let result = 1;
  for (let index = 1; index <= selected; index += 1) {
    result = result * (total - selected + index) / index;
  }
  return result;
}

export function portfolioDiagnostics(draws, recentDraws = []) {
  const frontNumbers = new Set(draws.flatMap(draw => draw.front));
  const backNumbers = new Set(draws.flatMap(draw => draw.back));
  let maxFrontOverlap = 0;
  let maxBackOverlap = 0;
  for (let left = 0; left < draws.length; left += 1) {
    for (let right = left + 1; right < draws.length; right += 1) {
      maxFrontOverlap = Math.max(maxFrontOverlap, intersectionSize(draws[left].front, draws[right].front));
      maxBackOverlap = Math.max(maxBackOverlap, intersectionSize(draws[left].back, draws[right].back));
    }
  }
  const exactRecentDuplicates = draws.filter(draw => recentDraws.some(recent => drawKey(draw) === drawKey(recent))).length;
  return {
    rawDrawCount: draws.length,
    standardLineCount: draws.reduce((sum, draw) =>
      sum + combinationCount(draw.front.length, 5) * combinationCount(draw.back.length, 2), 0),
    uniqueFrontCount: frontNumbers.size,
    uniqueBackCount: backNumbers.size,
    maxPairFrontOverlap: maxFrontOverlap,
    maxPairBackOverlap: maxBackOverlap,
    exactRecentDuplicates,
  };
}

/**
 * @param {{pkg?: any, results?: any[], recentDraws?: any[], random?: () => number, trendWeight?: number}} [options]
 */
export function generateCoverageDraws({
  pkg,
  results = [],
  recentDraws = [],
  random = Math.random,
  trendWeight = DEFAULT_TREND_WEIGHT,
} = {}) {
  const specs = specsForPackage(pkg);
  if (specs.length === 0) throw new Error('Package has no draw specifications');
  const weights = buildWeakTrendWeights(results, trendWeight);
  const recentOfficialDraws = (Array.isArray(results) ? results : [])
    .slice(0, 12)
    .map(normalizeHistoryDraw)
    .filter(Boolean);
  const avoidedDraws = [...recentDraws, ...recentOfficialDraws];
  const exactCoverage = exactFiveLineCoverage(specs, weights, random, avoidedDraws);
  const draws = exactCoverage || spreadPortfolio(specs, weights, avoidedDraws, random);
  return {
    draws,
    strategyVersion: COVERAGE_STRATEGY_VERSION,
    diagnostics: {
      ...portfolioDiagnostics(draws, avoidedDraws),
      historySampleSize: weights.historySampleSize,
      trendWeight: weights.trendWeight,
      exactFiveLineCoverage: Boolean(exactCoverage),
      avoidedOfficialDrawCount: recentOfficialDraws.length,
    },
  };
}

export function generateRandomDraws({ pkg, random = Math.random } = {}) {
  return specsForPackage(pkg).map(spec => ({
    front: weightedSample(FRONT_MAX, spec.f, Array(FRONT_MAX + 1).fill(1), random),
    back: weightedSample(BACK_MAX, spec.b, Array(BACK_MAX + 1).fill(1), random),
  }));
}

export function generateTrendDraws({
  pkg,
  results = [],
  random = Math.random,
  trendWeight = DEFAULT_TREND_WEIGHT,
} = {}) {
  const weights = buildWeakTrendWeights(results, trendWeight);
  return specsForPackage(pkg).map(spec => ({
    front: weightedSample(FRONT_MAX, spec.f, weights.front, random),
    back: weightedSample(BACK_MAX, spec.b, weights.back, random),
  }));
}

function combinations(values, count) {
  if (count === 0) return [[]];
  if (values.length < count) return [];
  const [head, ...tail] = values;
  return [
    ...combinations(tail, count - 1).map(rest => [head, ...rest]),
    ...combinations(tail, count),
  ];
}

export function expandPortfolio(draws) {
  return draws.flatMap(draw => combinations(draw.front, 5).flatMap(front =>
    combinations(draw.back, 2).map(back => ({ front, back })),
  ));
}

export function getPrizeLevel(frontHits, backHits) {
  if (frontHits === 5 && backHits === 2) return 1;
  if (frontHits === 5 && backHits === 1) return 2;
  if ((frontHits === 5 && backHits === 0) || (frontHits === 4 && backHits === 2)) return 3;
  if (frontHits === 4 && backHits === 1) return 4;
  if ((frontHits === 3 && backHits === 2) || (frontHits === 4 && backHits === 0)) return 5;
  if ((frontHits === 3 && backHits === 1) || (frontHits === 2 && backHits === 2)) return 6;
  if ((frontHits === 3 && backHits === 0) || (frontHits === 2 && backHits === 1) || (frontHits <= 1 && backHits === 2)) return 7;
  return 0;
}

export function evaluatePortfolio(draws, actual) {
  const actualDraw = actual?.front ? actual : normalizeHistoryDraw(actual);
  if (!actualDraw) return { wonAny: false, bestLevel: 0, winningLines: 0, labels: [] };
  const labels = expandPortfolio(draws).map((line, index) => {
    const frontHits = intersectionSize(line.front, actualDraw.front);
    const backHits = intersectionSize(line.back, actualDraw.back);
    const prizeLevel = getPrizeLevel(frontHits, backHits);
    return { line: index + 1, frontHits, backHits, prizeLevel };
  });
  const winners = labels.filter(label => label.prizeLevel > 0);
  return {
    wonAny: winners.length > 0,
    bestLevel: winners.length > 0 ? Math.min(...winners.map(label => label.prizeLevel)) : 0,
    winningLines: winners.length,
    labels,
  };
}
