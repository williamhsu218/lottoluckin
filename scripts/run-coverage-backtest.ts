import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import {
  COVERAGE_STRATEGY_VERSION,
  createSeededRandom,
  evaluatePortfolio,
  generateCoverageDraws,
  generateRandomDraws,
} from '../src/shared/coverage-core';
import { PACKAGES, type DrawSet, type PackageDef } from '../src/shared/lottery';

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const TARGET_PERIODS = positiveInteger(process.env.BACKTEST_TARGET_PERIODS, 1000);
const HISTORY_WINDOW = positiveInteger(process.env.BACKTEST_HISTORY_WINDOW, 50);
const BASE_SEED = positiveInteger(process.env.BACKTEST_SEED, 20260804);
const CANDIDATE_PORTFOLIOS = positiveInteger(process.env.BACKTEST_CANDIDATE_PORTFOLIOS, 8);
const snapshotPath = path.resolve(process.argv[2] || 'analysis/official_history_snapshot.json');
const snapshotText = await readFile(snapshotPath, 'utf8');
const snapshot = JSON.parse(snapshotText);

type PeriodDraw = {
  lotteryDrawNum: string;
  lotteryDrawResult: string;
  lotteryDrawTime: string;
  front: number[];
  back: number[];
};

const rowsByPeriod = new Map<string, PeriodDraw>();
for (const row of snapshot.list || []) {
  const values = String(row?.lotteryDrawResult || '').match(/\d+/g)?.map(Number) || [];
  if (!row?.lotteryDrawNum || values.length < 7) continue;
  rowsByPeriod.set(String(row.lotteryDrawNum), {
    lotteryDrawNum: String(row.lotteryDrawNum),
    lotteryDrawResult: String(row.lotteryDrawResult),
    lotteryDrawTime: String(row.lotteryDrawTime || ''),
    front: values.slice(0, 5),
    back: values.slice(5, 7),
  });
}

const draws = [...rowsByPeriod.values()].sort((left, right) => Number(left.lotteryDrawNum) - Number(right.lotteryDrawNum));
if (draws.length < TARGET_PERIODS + HISTORY_WINDOW) {
  throw new Error(`Need at least ${TARGET_PERIODS + HISTORY_WINDOW} valid draws, received ${draws.length}`);
}

function outcomeLabel(evaluation: any) {
  const best = [...evaluation.labels].sort((left: any, right: any) =>
    (right.frontHits * 3 + right.backHits * 2) - (left.frontHits * 3 + left.backHits * 2))[0] as any;
  const levelCounts: Record<number, number> = {};
  evaluation.labels.forEach((label: any) => {
    if (label.prizeLevel > 0) levelCounts[label.prizeLevel] = (levelCounts[label.prizeLevel] || 0) + 1;
  });
  return {
    bestFrontHits: best?.frontHits || 0,
    bestBackHits: best?.backHits || 0,
    levelCounts,
    anyPrize: evaluation.wonAny,
  };
}

type Strategy = {
  id: string;
  generate: (opts: { pkg: PackageDef; history?: any[]; random: () => number }) => DrawSet[];
};

const strategies: Strategy[] = [
  {
    id: 'random_deduplicated_v2',
    generate: ({ pkg, random }) => generateRandomDraws({ pkg, random }),
  },
  {
    id: COVERAGE_STRATEGY_VERSION,
    generate: ({ pkg, history, random }) => generateCoverageDraws({
      pkg,
      results: history,
      random,
      trendWeight: 0,
      objective: 'any_prize',
      candidatePortfolios: CANDIDATE_PORTFOLIOS,
      probabilitySampleSize: 0,
    }).draws,
  },
];

const outcomes: any[] = [];
const targetStart = draws.length - TARGET_PERIODS;
for (let targetIndex = targetStart; targetIndex < draws.length; targetIndex += 1) {
  const actual = draws[targetIndex];
  const history = draws.slice(Math.max(0, targetIndex - HISTORY_WINDOW), targetIndex).reverse();
  for (let packageIndex = 0; packageIndex < PACKAGES.length; packageIndex += 1) {
    const pkg = PACKAGES[packageIndex];
    for (let strategyIndex = 0; strategyIndex < strategies.length; strategyIndex += 1) {
      const strategy = strategies[strategyIndex];
      const seed = BASE_SEED + targetIndex * 101 + packageIndex * 17 + strategyIndex * 1000003;
      const portfolio = strategy.generate({ pkg, history, random: createSeededRandom(seed) });
      const evaluation = evaluatePortfolio(portfolio, actual);
      outcomes.push({
        packageId: pkg.id,
        packageName: pkg.name,
        strategy: strategy.id,
        targetDrawNum: actual.lotteryDrawNum,
        wonAny: evaluation.wonAny,
        bestLevel: evaluation.bestLevel,
        winningLines: evaluation.winningLines,
        label: outcomeLabel(evaluation),
      });
    }
  }
  if ((targetIndex - targetStart + 1) % 100 === 0) {
    console.log(JSON.stringify({ progress: targetIndex - targetStart + 1, total: TARGET_PERIODS }));
  }
}

const summary: Record<string, any> = {};
for (const pkg of PACKAGES) {
  summary[pkg.id] = { name: pkg.name, strategies: {} };
  for (const strategy of strategies) {
    const subset = outcomes.filter(row => row.packageId === pkg.id && row.strategy === strategy.id);
    const wins = subset.filter(row => row.wonAny).length;
    const levelOneToSix = subset.filter(row => row.bestLevel > 0 && row.bestLevel <= 6).length;
    summary[pkg.id].strategies[strategy.id] = {
      tickets: subset.length,
      wins,
      anyPrizeRate: wins / subset.length,
      levelOneToSixRate: levelOneToSix / subset.length,
    };
  }
  const baseline = summary[pkg.id].strategies.random_deduplicated_v2.anyPrizeRate;
  Object.values(summary[pkg.id].strategies).forEach((metric: any) => {
    metric.absoluteLiftPp = (metric.anyPrizeRate - baseline) * 100;
    metric.relativeLift = baseline > 0 ? metric.anyPrizeRate / baseline - 1 : 0;
  });
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const pool = new Pool({ connectionString: databaseUrl });
const client = await pool.connect();
try {
  await client.query('begin');
  const run = await client.query(
    `insert into backtest_runs
      (strategy_version, snapshot_digest, target_periods, history_window, seed, status)
     values ($1, $2, $3, $4, $5, 'running') returning id`,
    [COVERAGE_STRATEGY_VERSION, createHash('sha256').update(snapshotText).digest('hex'), TARGET_PERIODS, HISTORY_WINDOW, BASE_SEED],
  );
  const runId = run.rows[0].id;
  for (let start = 0; start < outcomes.length; start += 300) {
    const chunk = outcomes.slice(start, start + 300);
    const values: any[] = [];
    const placeholders = chunk.map((row, index) => {
      const offset = index * 8;
      values.push(runId, row.packageId, row.strategy, row.targetDrawNum, row.wonAny, row.bestLevel, row.winningLines, JSON.stringify(row.label));
      return `($${offset + 1}::uuid,$${offset + 2},$${offset + 3},$${offset + 4},$${offset + 5},$${offset + 6},$${offset + 7},$${offset + 8}::jsonb)`;
    });
    await client.query(
      `insert into backtest_outcomes
        (run_id, package_id, strategy, target_draw_num, won_any, best_level, winning_lines, label)
       values ${placeholders.join(',')}`,
      values,
    );
  }
  await client.query(
    `update backtest_runs set status = 'completed', completed_at = now(), summary = $2::jsonb where id = $1::uuid`,
    [runId, JSON.stringify(summary)],
  );
  await client.query('commit');
  console.log(JSON.stringify({
    runId,
    targetPeriods: TARGET_PERIODS,
    historyWindow: HISTORY_WINDOW,
    candidatePortfolios: CANDIDATE_PORTFOLIOS,
    outcomes: outcomes.length,
    summary,
  }));
} catch (error) {
  await client.query('rollback');
  throw error;
} finally {
  client.release();
  await pool.end();
}
