import type { DrawSet, GenMode, LottoResult, PackageDef } from './lottery';
import {
  buildHistoryAnalysis as buildHistoryAnalysisCore,
  buildAiPrompt as buildAiPromptCore,
  finalizeAiDraws as finalizeAiDrawsCore,
  parseAiDraws as parseAiDrawsCore,
  parseJsonishArray as parseJsonishArrayCore,
} from './ai-core.js';

export interface AiGenerateRequest {
  mode: Exclude<GenMode, 'random'>;
  pkg: PackageDef;
  results: LottoResult[];
  recentDraws?: DrawSet[];
}

export type AiPostProcess = {
  requestedCount: number;
  candidateCount: number;
  acceptedAiCount: number;
  supplementedCount: number;
  relaxedOverlapCount: number;
  coverage?: {
    rawDrawCount: number;
    standardLineCount: number;
    uniqueFrontCount: number;
    uniqueBackCount: number;
    maxPairFrontOverlap: number;
    maxPairBackOverlap: number;
    exactRecentDuplicates: number;
    historySampleSize: number;
    trendWeight: number;
    exactFiveLineCoverage: boolean;
    avoidedOfficialDrawCount?: number;
  };
};

const MAX_AI_HISTORY_RESULTS = 50;

export function compactAiResults(results: LottoResult[]): LottoResult[] {
  return results.slice(0, MAX_AI_HISTORY_RESULTS).flatMap(result => {
    if (!result?.lotteryDrawNum || !result?.lotteryDrawResult || !result?.lotteryDrawTime) return [];
    return [{
      lotteryDrawNum: String(result.lotteryDrawNum),
      lotteryDrawResult: String(result.lotteryDrawResult),
      lotteryDrawTime: String(result.lotteryDrawTime),
    }];
  });
}

export function buildAiPrompt(input: AiGenerateRequest): { prompt: string; systemInstruction: string } {
  return buildAiPromptCore(input);
}

export function buildHistoryAnalysis(results: LottoResult[]): string {
  return buildHistoryAnalysisCore(results);
}

export function finalizeAiDraws(
  rawDraws: DrawSet[],
  pkg: PackageDef,
  results: LottoResult[],
  options?: { random?: () => number },
): { draws: DrawSet[]; postProcess: AiPostProcess } {
  return finalizeAiDrawsCore(rawDraws, pkg, results, options);
}

export function parseAiDraws(value: unknown): DrawSet[] {
  return parseAiDrawsCore(value);
}

export function parseJsonishArray(text: string) {
  return parseJsonishArrayCore(text);
}
