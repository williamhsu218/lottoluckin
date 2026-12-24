import { prizeLevelForRule, ruleForDraw } from './prize-rules';
import type { DrawSet, LottoResult, PackageDef } from './lottery';
import { createExactAnyPrizeCounter, exactAnyPrizeOutcomeCount } from './exact-coverage';

export const COVERAGE_STRATEGY_VERSION = 'coverage-objective-v4';
export const RANDOM_STRATEGY_VERSION = 'random-deduplicated-v2';
export const DEFAULT_TREND_WEIGHT = 0;
export const TOTAL_OUTCOME_COUNT = 21_425_712;

const FRONT_MAX = 35;
const BACK_MAX = 12;
const DEFAULT_CANDIDATE_PORTFOLIOS = 32;
const DEFAULT_PROBABILITY_SAMPLE_SIZE = 65_536;
const OBJECTIVE_PROBABILITY_SAMPLE_SIZE = 8_192;

export type CoverageObjective = 'any_prize' | 'major_prize' | 'multi_prize';

export const COVERAGE_OBJECTIVES: ReadonlyArray<{
  id: CoverageObjective;
  label: string;
  description: string;
}> = [
  { id: 'any_prize', label: '任意奖覆盖', description: '尽量扩大至少命中一个奖级的联合覆盖' },
  { id: 'major_prize', label: '三等奖以上', description: '优先扩大一至三等奖结果的联合覆盖' },
  { id: 'multi_prize', label: '多奖并中', description: '提高同一期开奖结果命中多注的集中度' },
];

export function isCoverageObjective(value: unknown): value is CoverageObjective {
  return COVERAGE_OBJECTIVES.some(objective => objective.id === value);
}

type DrawLike = {
  front: number[];
  back: number[];
};

export type WeakTrendWeights = {
  front: number[];
  back: number[];
  historySampleSize: number;
  trendWeight: number;
};

export type ProbabilityReceipt = {
  totalOutcomeCount: number;
  simulationSampleSize: number;
  /** Absent on legacy receipts, where any-prize values were sampled estimates. */
  anyPrizeMethod?: 'exact';
  ticketAnyPrizeOutcomeCount?: number;
  combinedAnyPrizeOutcomeCount?: number;
  marginalAnyPrizeOutcomeCount?: number;
  ticketAnyPrizeEstimate: number;
  combinedAnyPrizeEstimate: number;
  marginalAnyPrizeEstimate: number;
  ticketMultiAnyPrizeEstimate: number;
  combinedMultiAnyPrizeEstimate: number;
  ticketMajorPrizeOutcomeCount: number;
  ticketMajorPrizeProbability: number;
  combinedMajorPrizeOutcomeCount: number;
  combinedMajorPrizeProbability: number;
  marginalMajorPrizeOutcomeCount: number;
  marginalMajorPrizeProbability: number;
  ticketFirstPrizeOutcomeCount: number;
  ticketFirstPrizeProbability: number;
  combinedFirstPrizeOutcomeCount: number;
  combinedFirstPrizeProbability: number;
  marginalFirstPrizeOutcomeCount: number;
  marginalFirstPrizeProbability: number;
  ticketMultiMajorOutcomeCount: number;
  ticketMultiMajorProbability: number;
  combinedMultiMajorOutcomeCount: number;
  combinedMultiMajorProbability: number;
};

export type PortfolioDiagnostics = {
  rawDrawCount: number;
  standardLineCount: number;
  uniqueStandardLineCount: number;
  newStandardLineCount: number;
  internalDuplicateLineCount: number;
  externalDuplicateLineCount: number;
  excludedStandardLineCount: number;
  uniqueFrontCount: number;
  uniqueBackCount: number;
  maxPairFrontOverlap: number;
  maxPairBackOverlap: number;
  exactRecentDuplicates: number;
};

export type CoverageDiagnostics = PortfolioDiagnostics & {
  objective: CoverageObjective;
  historySampleSize: number;
  trendWeight: number;
  exactFiveLineCoverage: boolean;
  avoidedOfficialDrawCount: number;
  candidatePortfoliosEvaluated: number;
  refinementCandidatesEvaluated?: number;
  probability?: ProbabilityReceipt;
};

export type PortfolioEvaluationLabel = {
  line: number;
  frontHits: number;
  backHits: number;
  prizeLevel: number;
};

export type PortfolioEvaluation = {
  wonAny: boolean;
  bestLevel: number;
  winningLines: number;
  labels: PortfolioEvaluationLabel[];
};

function intersectionSize(left: number[], right: number[]): number {
  const rightSet = new Set(right);
  return left.reduce((count, number) => count + (rightSet.has(number) ? 1 : 0), 0);
}

export function standardLineKey(draw: DrawLike): string {
  return `${draw.front.join(',')}|${draw.back.join(',')}`;
}

function normalizeHistoryDraw(result: unknown): DrawLike | null {
  if (!result || typeof result !== 'object') return null;
  const values = String((result as any).lotteryDrawResult || '').match(/\d+/g)?.map(Number) || [];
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

export function createSeededRandom(seed = 1): () => number {
  let state = Number(seed) >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function frequencyRates(
  draws: DrawLike[],
  field: 'front' | 'back',
  maximum: number,
  drawSize: number,
  window: number,
): number[] {
  const sample = draws.slice(0, window);
  const counts = Array(maximum + 1).fill(0);
  sample.forEach(draw => draw[field].forEach(number => { counts[number] += 1; }));
  const baseRate = drawSize / maximum;
  return counts.map((count, number) => number === 0
    ? 0
    : (count + 10 * baseRate) / (sample.length + 10));
}

export function buildWeakTrendWeights(
  results: LottoResult[] | unknown[],
  trendWeight: number = DEFAULT_TREND_WEIGHT,
): WeakTrendWeights {
  const draws = (Array.isArray(results) ? results : [])
    .slice(0, 50)
    .map(normalizeHistoryDraw)
    .filter((item): item is DrawLike => item !== null);
  const blend = Math.max(0, Math.min(Number(trendWeight) || 0, 0.25));

  function side(field: 'front' | 'back', maximum: number, drawSize: number): number[] {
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

function weightedSample(
  maximum: number,
  count: number,
  weights: number[],
  random: () => number,
  usage: number[] | null = null,
  required: number[] = [],
): number[] {
  const selected = [...new Set(required)].filter(number => number >= 1 && number <= maximum).slice(0, count);
  const available = Array.from({ length: maximum }, (_, index) => index + 1)
    .filter(number => !selected.includes(number));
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

function specsForPackage(pkg: PackageDef): Array<{ f: number; b: number }> {
  return (pkg?.configs || []).flatMap(config =>
    Array.from({ length: config.count }, () => ({ f: config.f, b: config.b })),
  );
}

function shuffle<T>(values: T[], random: () => number): T[] {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [values[index], values[swap]] = [values[swap], values[index]];
  }
  return values;
}

function combinationCount(total: number, selected: number): number {
  if (selected < 0 || selected > total) return 0;
  let result = 1;
  for (let index = 1; index <= selected; index += 1) {
    result = result * (total - selected + index) / index;
  }
  return result;
}

function combinations(values: number[], count: number): number[][] {
  if (count === 0) return [[]];
  if (values.length < count) return [];
  const [head, ...tail] = values;
  return [
    ...combinations(tail, count - 1).map(rest => [head, ...rest]),
    ...combinations(tail, count),
  ];
}

export function expandPortfolio(draws: DrawSet[]): DrawSet[] {
  return draws.flatMap(draw => combinations(draw.front, 5).flatMap(front =>
    combinations(draw.back, 2).map(back => ({ front, back })),
  ));
}

function uniqueStandardLines(draws: DrawSet[]): DrawSet[] {
  const seen = new Set<string>();
  return expandPortfolio(draws).filter(line => {
    const key = standardLineKey(line);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function candidateExpandedKeys(candidate: DrawSet): string[] {
  return expandPortfolio([candidate]).map(standardLineKey);
}

function isCandidateCompatible(candidate: DrawSet, usedLineKeys: Set<string>): boolean {
  const keys = candidateExpandedKeys(candidate);
  return new Set(keys).size === keys.length && keys.every(key => !usedLineKeys.has(key));
}

function addCandidateKeys(candidate: DrawSet, usedLineKeys: Set<string>) {
  candidateExpandedKeys(candidate).forEach(key => usedLineKeys.add(key));
}

function normalizeFixedDraws(
  fixedDraws: Array<DrawSet | null | undefined>,
  specs: Array<{ f: number; b: number }>,
  excludedKeys: Set<string>,
): Array<DrawSet | null> {
  const normalized = specs.map((_spec, index) => fixedDraws[index] || null);
  const used = new Set(excludedKeys);
  normalized.forEach((draw, index) => {
    if (!draw) return;
    const spec = specs[index];
    if (
      draw.front.length !== spec.f || draw.back.length !== spec.b ||
      new Set(draw.front).size !== spec.f || new Set(draw.back).size !== spec.b ||
      draw.front.some(number => !Number.isInteger(number) || number < 1 || number > FRONT_MAX) ||
      draw.back.some(number => !Number.isInteger(number) || number < 1 || number > BACK_MAX) ||
      !isCandidateCompatible(draw, used)
    ) throw new Error('Locked draw conflicts with the selected package or purchased pool');
    addCandidateKeys(draw, used);
  });
  return normalized;
}

function rawCandidateScore(
  candidate: DrawLike,
  selected: DrawLike[],
  frontUsage: number[],
  backUsage: number[],
): number {
  let score = 0;
  selected.forEach(existing => {
    const frontOverlap = intersectionSize(candidate.front, existing.front);
    const backOverlap = intersectionSize(candidate.back, existing.back);
    score += frontOverlap * frontOverlap * 5 + backOverlap * backOverlap * 8;
  });
  candidate.front.forEach(number => { score += frontUsage[number] * frontUsage[number] * 3; });
  candidate.back.forEach(number => { score += backUsage[number] * backUsage[number] * 5; });
  return score;
}

function spreadPortfolio(
  specs: Array<{ f: number; b: number }>,
  weights: WeakTrendWeights,
  excludedKeys: Set<string>,
  random: () => number,
  fixedDraws: Array<DrawSet | null>,
): DrawSet[] {
  const slots = [...fixedDraws];
  const selected = fixedDraws.filter((draw): draw is DrawSet => draw !== null);
  const frontUsage = Array(FRONT_MAX + 1).fill(0);
  const backUsage = Array(BACK_MAX + 1).fill(0);
  const usedLineKeys = new Set(excludedKeys);
  selected.forEach(draw => {
    draw.front.forEach(number => { frontUsage[number] += 1; });
    draw.back.forEach(number => { backUsage[number] += 1; });
    addCandidateKeys(draw, usedLineKeys);
  });

  specs.forEach((spec, index) => {
    if (slots[index]) return;
    let best: DrawSet | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 420; attempt += 1) {
      const candidate = {
        front: weightedSample(FRONT_MAX, spec.f, weights.front, random, frontUsage),
        back: weightedSample(BACK_MAX, spec.b, weights.back, random, backUsage),
      };
      if (!isCandidateCompatible(candidate, usedLineKeys)) continue;
      const score = rawCandidateScore(candidate, selected, frontUsage, backUsage) + random() * 0.001;
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    if (!best) throw new Error('Unable to create a unique coverage portfolio');
    slots[index] = best;
    selected.push(best);
    best.front.forEach(number => { frontUsage[number] += 1; });
    best.back.forEach(number => { backUsage[number] += 1; });
    addCandidateKeys(best, usedLineKeys);
  });
  return slots as DrawSet[];
}

function concentratedPortfolio(
  specs: Array<{ f: number; b: number }>,
  weights: WeakTrendWeights,
  excludedKeys: Set<string>,
  random: () => number,
  fixedDraws: Array<DrawSet | null>,
): DrawSet[] {
  const slots = [...fixedDraws];
  const firstFixed = fixedDraws.find((draw): draw is DrawSet => draw !== null);
  const anchorFront = firstFixed
    ? firstFixed.front.slice(0, 3)
    : weightedSample(FRONT_MAX, 3, weights.front, random);
  const anchorBack = firstFixed
    ? firstFixed.back.slice(0, 1)
    : weightedSample(BACK_MAX, 1, weights.back, random);
  const usedLineKeys = new Set(excludedKeys);
  fixedDraws.forEach(draw => { if (draw) addCandidateKeys(draw, usedLineKeys); });

  specs.forEach((spec, index) => {
    if (slots[index]) return;
    let selected: DrawSet | null = null;
    for (let attempt = 0; attempt < 900; attempt += 1) {
      const candidate = {
        front: weightedSample(FRONT_MAX, spec.f, weights.front, random, null, anchorFront),
        back: weightedSample(BACK_MAX, spec.b, weights.back, random, null, anchorBack),
      };
      if (!isCandidateCompatible(candidate, usedLineKeys)) continue;
      selected = candidate;
      break;
    }
    if (!selected) throw new Error('Unable to create a unique concentrated portfolio');
    slots[index] = selected;
    addCandidateKeys(selected, usedLineKeys);
  });
  return slots as DrawSet[];
}

function exactFiveLineCoverage(
  specs: Array<{ f: number; b: number }>,
  weights: WeakTrendWeights,
  random: () => number,
  excludedKeys: Set<string>,
): DrawSet[] | null {
  if (
    specs.length !== 5 ||
    !specs.every(spec => spec.f === 5 && spec.b === 2)
  ) return null;
  for (let outerAttempt = 0; outerAttempt < 60; outerAttempt += 1) {
    const fronts = weightedSample(FRONT_MAX, 25, weights.front, random);
    const backs = weightedSample(BACK_MAX, 10, weights.back, random);
    for (let attempt = 0; attempt < 80; attempt += 1) {
      shuffle(fronts, random);
      shuffle(backs, random);
      const draws = specs.map((_spec, index) => ({
        front: fronts.slice(index * 5, index * 5 + 5).sort((a, b) => a - b),
        back: backs.slice(index * 2, index * 2 + 2).sort((a, b) => a - b),
      }));
      if (draws.every(draw => !excludedKeys.has(standardLineKey(draw)))) return draws;
    }
  }
  return null;
}

type MaskedDraw = { frontLow: number; frontHigh: number; back: number };
const maskedSimulationCache = new Map<string, MaskedDraw[]>();

function maskedDraw(draw: DrawLike): MaskedDraw {
  let frontLow = 0;
  let frontHigh = 0;
  let back = 0;
  draw.front.forEach(number => {
    if (number <= 31) frontLow |= 1 << (number - 1);
    else frontHigh |= 1 << (number - 32);
  });
  draw.back.forEach(number => { back |= 1 << (number - 1); });
  return { frontLow: frontLow >>> 0, frontHigh: frontHigh >>> 0, back: back >>> 0 };
}

function popcount32(value: number): number {
  let current = value >>> 0;
  current -= (current >>> 1) & 0x55555555;
  current = (current & 0x33333333) + ((current >>> 2) & 0x33333333);
  return (((current + (current >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
}

function maskedOutcomeSample(size: number, seed: number): MaskedDraw[] {
  const key = `${size}:${seed}`;
  const cached = maskedSimulationCache.get(key);
  if (cached) return cached;
  const outcomes = uniformOutcomeSample(size, seed).map(maskedDraw);
  maskedSimulationCache.set(key, outcomes);
  return outcomes;
}

function multiAnyPrizeSampleCount(lines: DrawSet[]): number {
  const maskedLines = uniqueStandardLines(lines).map(maskedDraw);
  const outcomes = maskedOutcomeSample(OBJECTIVE_PROBABILITY_SAMPLE_SIZE, 0x2_302_023);
  let matchingOutcomes = 0;
  outcomes.forEach(outcome => {
    let winners = 0;
    for (const line of maskedLines) {
      const frontHits = popcount32(line.frontLow & outcome.frontLow)
        + popcount32(line.frontHigh & outcome.frontHigh);
      const backHits = popcount32(line.back & outcome.back);
      if (getPrizeLevel(frontHits, backHits) > 0) winners += 1;
      if (winners >= 2) {
        matchingOutcomes += 1;
        break;
      }
    }
  });
  return matchingOutcomes;
}

function objectiveScore(
  draws: DrawSet[],
  excludedDraws: DrawSet[],
  objective: CoverageObjective,
): number {
  if (objective === 'multi_prize') return multiAnyPrizeSampleCount(draws);
  // Existing-pool coverage is constant across candidates. Maximizing the combined
  // union therefore also maximizes the new ticket's marginal coverage.
  if (objective === 'any_prize') return exactAnyPrizeOutcomeCount([...excludedDraws, ...draws]);
  return majorOutcomeCounts([...excludedDraws, ...draws]).size;
}

export function portfolioDiagnostics(draws: DrawSet[], excludedDraws: DrawLike[] = []): PortfolioDiagnostics {
  const frontNumbers = new Set(draws.flatMap(draw => draw.front));
  const backNumbers = new Set(draws.flatMap(draw => draw.back));
  const standardLines = expandPortfolio(draws);
  const uniqueLines = new Map<string, DrawSet>();
  standardLines.forEach(line => uniqueLines.set(standardLineKey(line), line));
  const excludedLines = uniqueStandardLines(excludedDraws as DrawSet[]);
  const excludedKeys = new Set(excludedLines.map(standardLineKey));
  let maxFrontOverlap = 0;
  let maxBackOverlap = 0;
  for (let left = 0; left < draws.length; left += 1) {
    for (let right = left + 1; right < draws.length; right += 1) {
      maxFrontOverlap = Math.max(maxFrontOverlap, intersectionSize(draws[left].front, draws[right].front));
      maxBackOverlap = Math.max(maxBackOverlap, intersectionSize(draws[left].back, draws[right].back));
    }
  }
  const externalDuplicateLineCount = [...uniqueLines.keys()].filter(key => excludedKeys.has(key)).length;
  return {
    rawDrawCount: draws.length,
    standardLineCount: standardLines.length,
    uniqueStandardLineCount: uniqueLines.size,
    newStandardLineCount: [...uniqueLines.keys()].filter(key => !excludedKeys.has(key)).length,
    internalDuplicateLineCount: standardLines.length - uniqueLines.size,
    externalDuplicateLineCount,
    excludedStandardLineCount: excludedKeys.size,
    uniqueFrontCount: frontNumbers.size,
    uniqueBackCount: backNumbers.size,
    maxPairFrontOverlap: maxFrontOverlap,
    maxPairBackOverlap: maxBackOverlap,
    exactRecentDuplicates: externalDuplicateLineCount,
  };
}

function outcomeKey(draw: DrawSet): bigint {
  let key = 0n;
  draw.front.forEach(number => { key |= 1n << BigInt(number - 1); });
  draw.back.forEach(number => { key |= 1n << BigInt(FRONT_MAX + number - 1); });
  return key;
}

function majorOutcomeCounts(lines: DrawSet[]): Map<bigint, number> {
  const counts = new Map<bigint, number>();
  uniqueStandardLines(lines).forEach(line => {
    const outsideFront = Array.from({ length: FRONT_MAX }, (_, index) => index + 1)
      .filter(number => !line.front.includes(number));
    const outsideBack = Array.from({ length: BACK_MAX }, (_, index) => index + 1)
      .filter(number => !line.back.includes(number));
    const patterns = [
      { frontHits: 5, backHits: 2 },
      { frontHits: 5, backHits: 1 },
      { frontHits: 5, backHits: 0 },
      { frontHits: 4, backHits: 2 },
    ];
    patterns.forEach(pattern => {
      const fronts = combinations(line.front, pattern.frontHits).flatMap(inside =>
        combinations(outsideFront, 5 - pattern.frontHits).map(outside => [...inside, ...outside].sort((a, b) => a - b)),
      );
      const backs = combinations(line.back, pattern.backHits).flatMap(inside =>
        combinations(outsideBack, 2 - pattern.backHits).map(outside => [...inside, ...outside].sort((a, b) => a - b)),
      );
      fronts.forEach(front => backs.forEach(back => {
        const key = outcomeKey({ front, back });
        counts.set(key, (counts.get(key) || 0) + 1);
      }));
    });
  });
  return counts;
}

const simulationCache = new Map<string, DrawSet[]>();

function uniformOutcomeSample(size: number, seed: number): DrawSet[] {
  const key = `${size}:${seed}`;
  const cached = simulationCache.get(key);
  if (cached) return cached;
  const random = createSeededRandom(seed);
  const outcomes = Array.from({ length: size }, () => ({
    front: weightedSample(FRONT_MAX, 5, Array(FRONT_MAX + 1).fill(1), random),
    back: weightedSample(BACK_MAX, 2, Array(BACK_MAX + 1).fill(1), random),
  }));
  simulationCache.set(key, outcomes);
  return outcomes;
}

function maskedWinningLineCount(lines: MaskedDraw[], actual: MaskedDraw): number {
  let winners = 0;
  for (const line of lines) {
    const frontHits = popcount32(line.frontLow & actual.frontLow) + popcount32(line.frontHigh & actual.frontHigh);
    const backHits = popcount32(line.back & actual.back);
    if (getPrizeLevel(frontHits, backHits) > 0) winners += 1;
    // Receipts only need the events "one or more" and "two or more".
    if (winners >= 2) return 2;
  }
  return winners;
}

export function buildProbabilityReceipt(
  draws: DrawSet[],
  excludedDraws: DrawSet[] = [],
  sampleSize = DEFAULT_PROBABILITY_SAMPLE_SIZE,
): ProbabilityReceipt {
  const newLines = uniqueStandardLines(draws);
  const newKeys = new Set(newLines.map(standardLineKey));
  const existingLines = uniqueStandardLines(excludedDraws).filter(line => !newKeys.has(standardLineKey(line)));
  const existingKeys = new Set(existingLines.map(standardLineKey));
  const combinedLines = [...existingLines, ...newLines];
  const samples = maskedOutcomeSample(Math.max(1, sampleSize), 0x230_2026);
  const maskedNew = newLines.map(maskedDraw);
  const maskedExisting = existingLines.map(maskedDraw);
  let ticketMultiAny = 0;
  let combinedMultiAny = 0;
  samples.forEach(actual => {
    const existingWins = maskedWinningLineCount(maskedExisting, actual);
    const ticketWins = maskedWinningLineCount(maskedNew, actual);
    if (ticketWins >= 2) ticketMultiAny += 1;
    if (existingWins + ticketWins >= 2) combinedMultiAny += 1;
  });

  const ticketAny = exactAnyPrizeOutcomeCount(draws);
  const existingAny = exactAnyPrizeOutcomeCount(excludedDraws);
  const combinedAny = excludedDraws.length ? exactAnyPrizeOutcomeCount([...excludedDraws, ...draws]) : ticketAny;
  const marginalAny = combinedAny - existingAny;

  const ticketMajor = majorOutcomeCounts(newLines);
  const existingMajor = majorOutcomeCounts(existingLines);
  const combinedMajor = majorOutcomeCounts(combinedLines);
  const marginalMajorOutcomeCount = [...ticketMajor.keys()].filter(key => !existingMajor.has(key)).length;
  const ticketMultiMajorOutcomeCount = [...ticketMajor.values()].filter(count => count >= 2).length;
  const combinedMultiMajorOutcomeCount = [...combinedMajor.values()].filter(count => count >= 2).length;
  const ticketFirstPrizeOutcomeCount = newKeys.size;
  const combinedFirstPrizeOutcomeCount = new Set([...existingKeys, ...newKeys]).size;
  const marginalFirstPrizeOutcomeCount = [...newKeys].filter(key => !existingKeys.has(key)).length;

  return {
    totalOutcomeCount: TOTAL_OUTCOME_COUNT,
    simulationSampleSize: samples.length,
    anyPrizeMethod: 'exact',
    ticketAnyPrizeOutcomeCount: ticketAny,
    combinedAnyPrizeOutcomeCount: combinedAny,
    marginalAnyPrizeOutcomeCount: marginalAny,
    // Retain legacy field names so persisted receipts remain readable.
    ticketAnyPrizeEstimate: ticketAny / TOTAL_OUTCOME_COUNT,
    combinedAnyPrizeEstimate: combinedAny / TOTAL_OUTCOME_COUNT,
    marginalAnyPrizeEstimate: marginalAny / TOTAL_OUTCOME_COUNT,
    ticketMultiAnyPrizeEstimate: ticketMultiAny / samples.length,
    combinedMultiAnyPrizeEstimate: combinedMultiAny / samples.length,
    ticketMajorPrizeOutcomeCount: ticketMajor.size,
    ticketMajorPrizeProbability: ticketMajor.size / TOTAL_OUTCOME_COUNT,
    combinedMajorPrizeOutcomeCount: combinedMajor.size,
    combinedMajorPrizeProbability: combinedMajor.size / TOTAL_OUTCOME_COUNT,
    marginalMajorPrizeOutcomeCount: marginalMajorOutcomeCount,
    marginalMajorPrizeProbability: marginalMajorOutcomeCount / TOTAL_OUTCOME_COUNT,
    ticketFirstPrizeOutcomeCount,
    ticketFirstPrizeProbability: ticketFirstPrizeOutcomeCount / TOTAL_OUTCOME_COUNT,
    combinedFirstPrizeOutcomeCount,
    combinedFirstPrizeProbability: combinedFirstPrizeOutcomeCount / TOTAL_OUTCOME_COUNT,
    marginalFirstPrizeOutcomeCount,
    marginalFirstPrizeProbability: marginalFirstPrizeOutcomeCount / TOTAL_OUTCOME_COUNT,
    ticketMultiMajorOutcomeCount,
    ticketMultiMajorProbability: ticketMultiMajorOutcomeCount / TOTAL_OUTCOME_COUNT,
    combinedMultiMajorOutcomeCount,
    combinedMultiMajorProbability: combinedMultiMajorOutcomeCount / TOTAL_OUTCOME_COUNT,
  };
}

export function analyzeCoveragePortfolio({
  draws,
  excludedDraws = [],
  objective = 'any_prize',
  probabilitySampleSize = DEFAULT_PROBABILITY_SAMPLE_SIZE,
}: {
  draws: DrawSet[];
  excludedDraws?: DrawSet[];
  objective?: CoverageObjective;
  probabilitySampleSize?: number;
}): PortfolioDiagnostics & { objective: CoverageObjective; probability?: ProbabilityReceipt } {
  const diagnostics = portfolioDiagnostics(draws, excludedDraws);
  return {
    ...diagnostics,
    objective,
    ...(probabilitySampleSize > 0
      ? { probability: buildProbabilityReceipt(draws, excludedDraws, probabilitySampleSize) }
      : {}),
  };
}

export type GenerateCoverageDrawsOptions = {
  pkg: PackageDef;
  results?: LottoResult[] | unknown[];
  excludedDraws?: DrawSet[];
  fixedDraws?: Array<DrawSet | null | undefined>;
  random?: () => number;
  trendWeight?: number;
  objective?: CoverageObjective;
  candidatePortfolios?: number;
  refinementAttempts?: number;
  probabilitySampleSize?: number;
};

export type GenerateCoverageResult = {
  draws: DrawSet[];
  strategyVersion: string;
  diagnostics: CoverageDiagnostics;
};

export function generateCoverageDraws({
  pkg,
  results = [],
  excludedDraws = [],
  fixedDraws = [],
  random = Math.random,
  trendWeight = DEFAULT_TREND_WEIGHT,
  objective = 'any_prize',
  candidatePortfolios = DEFAULT_CANDIDATE_PORTFOLIOS,
  refinementAttempts = 24,
  probabilitySampleSize = DEFAULT_PROBABILITY_SAMPLE_SIZE,
}: GenerateCoverageDrawsOptions): GenerateCoverageResult {
  const specs = specsForPackage(pkg);
  if (specs.length === 0) throw new Error('Package has no draw specifications');
  if (!isCoverageObjective(objective)) throw new Error('Unknown coverage objective');
  const weights = buildWeakTrendWeights(results, trendWeight);
  const excludedLines = uniqueStandardLines(excludedDraws);
  const excludedKeys = new Set(excludedLines.map(standardLineKey));
  const fixed = normalizeFixedDraws(fixedDraws, specs, excludedKeys);
  const hasFixedDraws = fixed.some(Boolean);
  let bestDraws: DrawSet[] | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  let exactCoverage = false;
  const attempts = Math.max(1, Math.min(128, Math.floor(candidatePortfolios) || 1));
  const exactAnyCount = objective === 'any_prize' ? createExactAnyPrizeCounter(excludedDraws) : undefined;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const exact = objective !== 'multi_prize' && !hasFixedDraws
      ? exactFiveLineCoverage(specs, weights, random, excludedKeys)
      : null;
    const candidate = exact || (objective === 'multi_prize'
      ? attempt % 3 === 0
        ? concentratedPortfolio(specs, weights, excludedKeys, random, fixed)
        : attempt % 3 === 1
          ? spreadPortfolio(specs, weights, excludedKeys, random, fixed)
          : generateRandomDraws({ pkg, random, excludedDraws: excludedLines, fixedDraws: fixed })
      : spreadPortfolio(specs, weights, excludedKeys, random, fixed));
    const diagnostics = portfolioDiagnostics(candidate, excludedLines);
    if (diagnostics.internalDuplicateLineCount > 0 || diagnostics.externalDuplicateLineCount > 0) continue;
    const score = exactAnyCount ? exactAnyCount(candidate) : objectiveScore(candidate, excludedLines, objective);
    if (!bestDraws || score > bestScore) {
      bestDraws = candidate;
      bestScore = score;
      exactCoverage = Boolean(exact);
    }
  }
  if (!bestDraws) throw new Error('Unable to create a portfolio without duplicate standard lines');
  let selectedDraws: DrawSet[] = bestDraws;
  // Keep the best original candidate, then accept only exact-union improvements.
  // This preserves the v3 candidate pool as a floor under identical seeds and
  // constraints. Never optimize against the receipt's Monte Carlo sample.
  let refinementCandidatesEvaluated = 0;
  const mutableSlots = specs.flatMap((_spec, index) => fixed[index] ? [] : [index]);
  const refinements = objective === 'multi_prize' || mutableSlots.length === 0
    || (specs.length === 1 && specs[0].f === 5 && specs[0].b === 2)
    || (exactCoverage && excludedDraws.length === 0)
    ? 0 : Math.max(0, Math.min(128, Math.floor(refinementAttempts) || 0));
  for (let attempt = 0; attempt < refinements; attempt += 1) {
    const slot = mutableSlots[Math.floor(random() * mutableSlots.length)];
    const field = random() < 0.5 ? 'front' : 'back';
    const numbers = selectedDraws[slot][field];
    const remove = Math.floor(random() * numbers.length);
    const remaining = numbers.filter((_number, index) => index !== remove);
    const next = weightedSample(field === 'front' ? FRONT_MAX : BACK_MAX, numbers.length,
      field === 'front' ? weights.front : weights.back, random, null, remaining);
    const candidate: DrawSet[] = selectedDraws.map((draw, index) => index === slot ? { ...draw, [field]: next } : draw);
    const uniqueness = portfolioDiagnostics(candidate, excludedLines);
    if (uniqueness.internalDuplicateLineCount || uniqueness.externalDuplicateLineCount) continue;
    refinementCandidatesEvaluated += 1;
    const score = exactAnyCount ? exactAnyCount(candidate) : objectiveScore(candidate, excludedLines, objective);
    if (score > bestScore) { selectedDraws = candidate; bestScore = score; exactCoverage = false; }
  }
  const analysis = analyzeCoveragePortfolio({
    draws: selectedDraws,
    excludedDraws: excludedLines,
    objective,
    probabilitySampleSize,
  });
  return {
    draws: selectedDraws,
    strategyVersion: COVERAGE_STRATEGY_VERSION,
    diagnostics: {
      ...analysis,
      historySampleSize: weights.historySampleSize,
      trendWeight: weights.trendWeight,
      exactFiveLineCoverage: exactCoverage,
      avoidedOfficialDrawCount: 0,
      candidatePortfoliosEvaluated: attempts,
      refinementCandidatesEvaluated,
    },
  };
}

export function generateRandomDraws({
  pkg,
  random = Math.random,
  excludedDraws = [],
  fixedDraws = [],
}: {
  pkg: PackageDef;
  random?: () => number;
  excludedDraws?: DrawSet[];
  fixedDraws?: Array<DrawSet | null | undefined>;
}): DrawSet[] {
  const specs = specsForPackage(pkg);
  const excludedKeys = new Set(uniqueStandardLines(excludedDraws).map(standardLineKey));
  const fixed = normalizeFixedDraws(fixedDraws, specs, excludedKeys);
  const slots = [...fixed];
  const usedKeys = new Set(excludedKeys);
  fixed.forEach(draw => { if (draw) addCandidateKeys(draw, usedKeys); });
  specs.forEach((spec, index) => {
    if (slots[index]) return;
    let candidate: DrawSet | null = null;
    for (let attempt = 0; attempt < 2_000; attempt += 1) {
      const next = {
        front: weightedSample(FRONT_MAX, spec.f, Array(FRONT_MAX + 1).fill(1), random),
        back: weightedSample(BACK_MAX, spec.b, Array(BACK_MAX + 1).fill(1), random),
      };
      if (!isCandidateCompatible(next, usedKeys)) continue;
      candidate = next;
      break;
    }
    if (!candidate) throw new Error('Unable to create a unique random portfolio');
    slots[index] = candidate;
    addCandidateKeys(candidate, usedKeys);
  });
  return slots as DrawSet[];
}

export function generateTrendDraws({
  pkg,
  results = [],
  random = Math.random,
  trendWeight = DEFAULT_TREND_WEIGHT,
}: {
  pkg: PackageDef;
  results?: LottoResult[] | unknown[];
  random?: () => number;
  trendWeight?: number;
}): DrawSet[] {
  const weights = buildWeakTrendWeights(results, trendWeight);
  return specsForPackage(pkg).map(spec => ({
    front: weightedSample(FRONT_MAX, spec.f, weights.front, random),
    back: weightedSample(BACK_MAX, spec.b, weights.back, random),
  }));
}

export function getPrizeLevel(frontHits: number, backHits: number): number {
  if (frontHits === 5 && backHits === 2) return 1;
  if (frontHits === 5 && backHits === 1) return 2;
  if ((frontHits === 5 && backHits === 0) || (frontHits === 4 && backHits === 2)) return 3;
  if (frontHits === 4 && backHits === 1) return 4;
  if ((frontHits === 3 && backHits === 2) || (frontHits === 4 && backHits === 0)) return 5;
  if ((frontHits === 3 && backHits === 1) || (frontHits === 2 && backHits === 2)) return 6;
  if ((frontHits === 3 && backHits === 0) || (frontHits === 2 && backHits === 1) || (frontHits <= 1 && backHits === 2)) return 7;
  return 0;
}

export function evaluatePortfolio(
  draws: DrawSet[],
  actual: DrawLike | LottoResult | unknown,
): PortfolioEvaluation {
  const actualDraw = (actual as any)?.front ? (actual as DrawLike) : normalizeHistoryDraw(actual);
  if (!actualDraw) return { wonAny: false, bestLevel: 0, winningLines: 0, labels: [] };
  const labels = expandPortfolio(draws).map((line, index) => {
    const frontHits = intersectionSize(line.front, actualDraw.front);
    const backHits = intersectionSize(line.back, actualDraw.back);
    const drawNum = (actual as any)?.lotteryDrawNum;
    const prizeLevel = drawNum ? prizeLevelForRule(frontHits, backHits, ruleForDraw(drawNum)) : getPrizeLevel(frontHits, backHits);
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
