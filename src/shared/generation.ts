import type { DrawSet, GenMode, LottoResult, PackageDef } from './lottery';
import type { CoverageDiagnostics, CoverageObjective } from './coverage-core';

export interface GenerateRequest {
  mode: GenMode;
  pkg: PackageDef;
  results: LottoResult[];
  excludedDraws?: DrawSet[];
  fixedDraws?: Array<DrawSet | null>;
  objective?: CoverageObjective;
}

/** 生成诊断。字段名与历史批次记录保持兼容。 */
export type GenerationPostProcess = {
  requestedCount: number;
  candidateCount: number;
  acceptedAiCount: number;
  supplementedCount: number;
  relaxedOverlapCount: number;
  coverage?: CoverageDiagnostics;
  iching?: {
    number: number;
    name: string;
    lines: number[];
    changingLines: number[];
    changedName: string | null;
    seedDigest: string;
  };
};

const MAX_HISTORY_RESULTS = 50;

/** 只把必要字段的近期开奖发给服务端，服务端会重新以本地数据库为准。 */
export function compactResults(results: LottoResult[]): LottoResult[] {
  return results.slice(0, MAX_HISTORY_RESULTS).flatMap(result => {
    if (!result?.lotteryDrawNum || !result?.lotteryDrawResult || !result?.lotteryDrawTime) return [];
    return [{
      lotteryDrawNum: String(result.lotteryDrawNum),
      lotteryDrawResult: String(result.lotteryDrawResult),
      lotteryDrawTime: String(result.lotteryDrawTime),
    }];
  });
}
