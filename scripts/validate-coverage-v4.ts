import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildProbabilityReceipt, createSeededRandom, generateCoverageDraws, portfolioDiagnostics } from '../src/shared/coverage-core';
import { createExactAnyPrizeCounter } from '../src/shared/exact-coverage';
import { expectedTicketReturn } from '../src/shared/expected-return';
import { PACKAGES, type DrawSet } from '../src/shared/lottery';
import { exactPortfolioRisk } from './lib/exact-portfolio-risk';

const baselineRoot = path.resolve(process.env.COVERAGE_BASELINE_ROOT || 'releases/2.5.0-coverage-research-20261020/baseline');
const baseline = await import(pathToFileURL(path.join(baselineRoot, 'src/shared/coverage-core.ts')).href);
assert.equal(baseline.COVERAGE_STRATEGY_VERSION, 'coverage-objective-v3', 'Supply the frozen v3 source snapshot');
const replicates = Number(process.env.COVERAGE_VALIDATION_REPLICATES || 8);
assert.ok(Number.isInteger(replicates) && replicates >= 2 && replicates <= 100);
const baseSeed = 202610209; // Holdout seeds; none used in the initial exploratory probe.
const output = path.resolve(process.argv[2] || 'releases/2.5.0-coverage-research-20261020/comparison.json');
const packageFilter = process.env.COVERAGE_VALIDATION_PACKAGE;
const packages = PACKAGES.filter(pkg => !packageFilter || pkg.id === packageFilter);
assert.ok(packages.length > 0);
const purchased: DrawSet[] = [
  { front: [1, 2, 3, 4, 5, 6], back: [1, 2] },
  { front: [10, 11, 12, 13, 14], back: [3, 4] },
];
const locked = { front: [25, 26, 27, 28, 29], back: [9, 10] };
const scenarios = [
  { id: 'empty_pool', excludedDraws: [] as DrawSet[], fixedDraws: [] as Array<DrawSet | null>, existingCost: 0 },
  { id: 'purchased_and_locked', excludedDraws: purchased, fixedDraws: [locked], existingCost: 14 },
];
const cases: any[] = [];
const majorChecks: any[] = [];
const multiChecks: any[] = [];
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
function paired(values: number[]) {
  const average = mean(values);
  const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
  // Across generated portfolios, not Monte Carlo error or future-draw certainty.
  const critical = values.length === 8 ? 2.364624251 : undefined;
  return { mean: average, min: Math.min(...values), max: Math.max(...values),
    ...(critical ? { approximateMean95Interval: [average - critical * sd / Math.sqrt(values.length), average + critical * sd / Math.sqrt(values.length)] } : {}),
  };
}
function assertPortfolio(draws: DrawSet[], pkg: typeof PACKAGES[number], scenario: typeof scenarios[number]) {
  const diagnostics = portfolioDiagnostics(draws, scenario.excludedDraws);
  assert.equal(diagnostics.uniqueStandardLineCount, pkg.price / 2);
  assert.equal(diagnostics.internalDuplicateLineCount, 0);
  assert.equal(diagnostics.externalDuplicateLineCount, 0);
  if (scenario.fixedDraws.length) assert.deepEqual(draws[0], locked);
}
for (const pkg of packages) {
  const pkgIndex = PACKAGES.findIndex(item => item.id === pkg.id);
  for (const [scenarioIndex, scenario] of scenarios.entries()) {
    const countCombined = createExactAnyPrizeCounter(scenario.excludedDraws);
    const existingCount = countCombined([]);
    for (let replicate = 0; replicate < replicates; replicate += 1) {
      const seed = baseSeed + pkgIndex * 1_000_003 + scenarioIndex * 100_003 + replicate * 65_537;
      const common = { pkg, ...scenario, probabilitySampleSize: 0, objective: 'any_prize' as const };
      const startedV3 = performance.now();
      const old = baseline.generateCoverageDraws({ ...common, random: baseline.createSeededRandom(seed) });
      const v3Ms = performance.now() - startedV3;
      const startedV4 = performance.now();
      const current = generateCoverageDraws({ ...common, random: createSeededRandom(seed) });
      const v4Ms = performance.now() - startedV4;
      assertPortfolio(old.draws, pkg, scenario); assertPortfolio(current.draws, pkg, scenario);
      const before = exactPortfolioRisk(old.draws, pkg.price);
      const after = exactPortfolioRisk(current.draws, pkg.price);
      const beforeCombined = scenario.excludedDraws.length ? exactPortfolioRisk([...scenario.excludedDraws, ...old.draws], scenario.existingCost + pkg.price) : before;
      const afterCombined = scenario.excludedDraws.length ? exactPortfolioRisk([...scenario.excludedDraws, ...current.draws], scenario.existingCost + pkg.price) : after;
      assert.equal(countCombined(old.draws), beforeCombined.anyPrizeOutcomeCount);
      assert.equal(countCombined(current.draws), afterCombined.anyPrizeOutcomeCount);
      assert.ok(afterCombined.anyPrizeOutcomeCount >= beforeCombined.anyPrizeOutcomeCount, `${pkg.id}/${scenario.id}/${seed}: exact target regressed`);
      for (const result of [before, after]) {
        assert.ok(Math.abs(result.profitBounds.normal.expectedFixedReturn - expectedTicketReturn(pkg.price / 2, 0).fixedTierReturn) < 1e-10);
        assert.ok(Math.abs(result.profitBounds.high.expectedFixedReturn - expectedTicketReturn(pkg.price / 2, 800_000_000).fixedTierReturn) < 1e-10);
      }
      cases.push({ packageId: pkg.id, scenario: scenario.id, replicate, seed, cost: pkg.price,
        baselineDraws: old.draws, candidateDraws: current.draws, before, after, beforeCombined, afterCombined,
        exactMarginalBefore: beforeCombined.anyPrizeOutcomeCount - existingCount,
        exactMarginalAfter: afterCombined.anyPrizeOutcomeCount - existingCount,
        generationMs: { v3: v3Ms, v4: v4Ms },
        candidatePortfolios: current.diagnostics.candidatePortfoliosEvaluated,
        refinements: current.diagnostics.refinementCandidatesEvaluated,
      });
    }
    // Separate exact major-prize comparison and unchanged multi-prize selection.
    const seed = baseSeed + pkgIndex * 1_000_003 + scenarioIndex * 100_003 + 777_777;
    const common = { pkg, ...scenario, probabilitySampleSize: 0 };
    const oldMajor = baseline.generateCoverageDraws({ ...common, objective: 'major_prize', random: baseline.createSeededRandom(seed) });
    const newMajor = generateCoverageDraws({ ...common, objective: 'major_prize', random: createSeededRandom(seed) });
    assertPortfolio(newMajor.draws, pkg, scenario);
    const oldReceipt = buildProbabilityReceipt(oldMajor.draws, scenario.excludedDraws, 1);
    const newReceipt = buildProbabilityReceipt(newMajor.draws, scenario.excludedDraws, 1);
    assert.ok(newReceipt.combinedMajorPrizeOutcomeCount >= oldReceipt.combinedMajorPrizeOutcomeCount);
    assert.equal(newReceipt.ticketFirstPrizeOutcomeCount, pkg.price / 2);
    majorChecks.push({ packageId: pkg.id, scenario: scenario.id, before: oldReceipt.combinedMajorPrizeOutcomeCount, after: newReceipt.combinedMajorPrizeOutcomeCount });
    const oldMulti = baseline.generateCoverageDraws({ ...common, objective: 'multi_prize', random: baseline.createSeededRandom(seed) });
    const newMulti = generateCoverageDraws({ ...common, objective: 'multi_prize', random: createSeededRandom(seed) });
    assert.deepEqual(newMulti.draws, oldMulti.draws);
    multiChecks.push({ packageId: pkg.id, scenario: scenario.id, unchanged: true });
    console.log(JSON.stringify({ packageId: pkg.id, scenario: scenario.id, replicates, exactTargetPassed: true }));
  }
}
const summary = packages.flatMap(pkg => scenarios.map(scenario => {
  const rows = cases.filter(row => row.packageId === pkg.id && row.scenario === scenario.id);
  const lift = (read: (row: any) => number) => paired(rows.map(row => read(row) * 100));
  return {
    packageId: pkg.id, scenario: scenario.id, replicates, strictImprovements: rows.filter(row => row.afterCombined.anyPrizeOutcomeCount > row.beforeCombined.anyPrizeOutcomeCount).length,
    ticketAnyBefore: mean(rows.map(row => row.before.anyPrizeProbability)), ticketAnyAfter: mean(rows.map(row => row.after.anyPrizeProbability)),
    targetAnyLiftPercentagePoints: lift(row => row.afterCombined.anyPrizeProbability - row.beforeCombined.anyPrizeProbability),
    multiPrizeLiftPercentagePoints: lift(row => row.after.multiPrizeProbability - row.before.multiPrizeProbability),
    fixedProfitLiftPercentagePoints: {
      normal: lift(row => row.after.profitBounds.normal.fixedProfit - row.before.profitBounds.normal.fixedProfit),
      high: lift(row => row.after.profitBounds.high.fixedProfit - row.before.profitBounds.high.fixedProfit),
    },
    meanGenerationMs: { v3: mean(rows.map(row => row.generationMs.v3)), v4: mean(rows.map(row => row.generationMs.v4)) },
  };
}));
const sourceFiles = ['src/shared/coverage-core.ts', 'src/shared/exact-coverage.ts', 'src/shared/prize-rules.ts', 'src/shared/lottery.ts', 'scripts/lib/exact-portfolio-risk.ts', 'scripts/validate-coverage-v4.ts'];
const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async name => [name, createHash('sha256').update(await readFile(name)).digest('hex')])));
const baselineHash = createHash('sha256').update(await readFile(path.join(baselineRoot, 'src/shared/coverage-core.ts'))).digest('hex');
const report = {
  createdAt: new Date().toISOString(), version: '2.5.0', strategyVersion: 'coverage-objective-v4', baselineVersion: 'coverage-objective-v3',
  baselineHash, sourceHashes, node: process.version, replicates, baseSeed, candidatePortfolios: 32, refinementAttempts: 24,
  outcomeCountPerPortfolio: 21_425_712, evaluation: 'Exact full-space reference enumeration independent of optimizer masks and candidate scoring; holdout portfolio seeds.',
  interpretation: {
    target: 'Combined any-prize coverage including the fixed purchased pool; same package, cost, locks and pool for each pair.',
    profit: 'Strict net profit (return > cost). Lower bound counts current fixed-tier payouts only. Upper bound additionally includes every floating-tier hit as potentially profitable. Normal/high are separate pool tiers; no invented jackpot amounts.',
    confidence: 'Any-prize and risk counts are exact under uniform independent draws. Optional 95% intervals summarize variation across generated portfolios; they are not winning confidence or Monte Carlo intervals.',
    tradeoffs: 'Any-prize optimization need not improve profit or multi-prize probability. All negative and zero differences are retained. First-prize probability and fixed-tier expected return remain determined by line count.',
    scope: 'Synthetic portfolios only; no live database, purchase, deployment or external model API calls.',
  },
  acceptancePassed: true, summary, majorChecks, multiChecks, cases,
};
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ output, cases: cases.length, acceptancePassed: true }));
