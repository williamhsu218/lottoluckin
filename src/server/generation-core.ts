import {
  analyzeCoveragePortfolio,
  generateCoverageDraws,
  generateRandomDraws,
  RANDOM_STRATEGY_VERSION,
  type CoverageDiagnostics,
} from '../shared/coverage-core';
import type { GenerateRequest, GenerationPostProcess } from '../shared/generation';
import type { DrawSet } from '../shared/lottery';
import { castIChingSeed, describeCast, ICHING_STRATEGY_VERSION, type IChingSeed } from './iching';

export type GenerationSourceId = 'coverage_engine' | 'random_engine' | 'iching_local';

export type GenerateResult = {
  draws: DrawSet[];
  source: GenerationSourceId;
  sourceDetail?: string;
  strategyVersion: string;
  postProcess: GenerationPostProcess;
};

function diagnosticsFor(input: GenerateRequest, draws: DrawSet[]): CoverageDiagnostics {
  return {
    ...analyzeCoveragePortfolio({
      draws,
      excludedDraws: input.excludedDraws || [],
      objective: input.objective || 'any_prize',
    }),
    historySampleSize: input.results.length,
    trendWeight: 0,
    exactFiveLineCoverage: false,
    avoidedOfficialDrawCount: 0,
    candidatePortfoliosEvaluated: 1,
  };
}

function basePostProcess(draws: DrawSet[], coverage: CoverageDiagnostics): GenerationPostProcess {
  return {
    requestedCount: draws.length,
    candidateCount: draws.length,
    acceptedAiCount: 0,
    supplementedCount: 0,
    relaxedOverlapCount: 0,
    coverage,
  };
}

/**
 * 统一的本地号码生成入口。三种模式均不调用任何外部服务：
 * - stats：联合覆盖优化；
 * - random：均匀随机；
 * - iching：起卦得到种子，再用该种子均匀随机抽号（卦象不参与加权）。
 * 所有模式都会排除目标期已购标准注并保留锁定号码。
 */
export function generateDraws(
  input: GenerateRequest,
  options: { ichingSeed?: IChingSeed } = {},
): GenerateResult {
  if (input.mode === 'stats') {
    const optimized = generateCoverageDraws({
      pkg: input.pkg,
      results: input.results,
      excludedDraws: input.excludedDraws || [],
      fixedDraws: input.fixedDraws || [],
      objective: input.objective || 'any_prize',
    });
    return {
      draws: optimized.draws,
      source: 'coverage_engine',
      strategyVersion: optimized.strategyVersion,
      postProcess: basePostProcess(optimized.draws, optimized.diagnostics),
    };
  }

  if (input.mode === 'iching') {
    const seed = options.ichingSeed || castIChingSeed();
    const draws = generateRandomDraws({
      pkg: input.pkg,
      random: seed.random,
      excludedDraws: input.excludedDraws || [],
      fixedDraws: input.fixedDraws || [],
    });
    const { cast } = seed;
    return {
      draws,
      source: 'iching_local',
      sourceDetail: `${describeCast(cast)} · 以卦为种子均匀抽号`,
      strategyVersion: ICHING_STRATEGY_VERSION,
      postProcess: {
        ...basePostProcess(draws, diagnosticsFor(input, draws)),
        iching: {
          number: cast.number,
          name: cast.name,
          lines: cast.lines,
          changingLines: cast.changingLines,
          changedName: cast.changed?.name ?? null,
          seedDigest: seed.seedDigest,
        },
      },
    };
  }

  const draws = generateRandomDraws({
    pkg: input.pkg,
    excludedDraws: input.excludedDraws || [],
    fixedDraws: input.fixedDraws || [],
  });
  return {
    draws,
    source: 'random_engine',
    strategyVersion: RANDOM_STRATEGY_VERSION,
    postProcess: basePostProcess(draws, diagnosticsFor(input, draws)),
  };
}
