import { isCoverageObjective } from '../shared/coverage-core';
import { getPackageStandardLineCount, type DrawSet, type GenMode, type PackageDef } from '../shared/lottery';
import type { TargetDrawContext } from '../shared/target-draw';
import { validateTicketDraws, type GenerationContext, type GenerationSource } from '../shared/ticket';
import { HttpError, requireUuid } from './http-errors';
import type { GenerationInput, HistoryInput } from './local-store';

export const ALLOWED_STRATEGY_VERSIONS = [
  'random-v1',
  'coverage-any-prize-v1',
  'coverage-any-prize-v2',
  'random-deduplicated-v2',
  'coverage-objective-v3',
  'coverage-objective-v4',
  'iching-seeded-uniform-v1',
] as const;

const STRATEGY_VERSION_SET = new Set<string>(ALLOWED_STRATEGY_VERSIONS);

export function assertStrategyVersion(version: unknown): string | undefined {
  if (version === undefined || version === null || version === '') return undefined;
  if (typeof version !== 'string' || !STRATEGY_VERSION_SET.has(version)) {
    throw new HttpError(400, '策略版本无效');
  }
  return version;
}

export function assertDrawsMatchPackage(
  draws: DrawSet[],
  pkg: PackageDef,
  errorMessage = '号码数量与套票不一致',
): void {
  const configs = pkg.configs.flatMap(config => Array.from({ length: config.count }, () => config));
  if (
    draws.length !== configs.length
    || draws.some((draw, i) => draw.front.length !== configs[i].f || draw.back.length !== configs[i].b)
  ) {
    throw new HttpError(400, errorMessage);
  }
}

export function normalizeRevision(value: unknown): number {
  if (value === undefined || value === null) return 1;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100000) {
    throw new HttpError(400, '票面版本号无效');
  }
  return value;
}

export function normalizeParentRecordId(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return requireUuid(value);
}

export function canonicalizeGenerationSource(
  _mode: GenMode,
  rawSource: unknown,
  rawSourceDetail: unknown,
): { source: GenerationSource; sourceDetail: string } {
  const detailText = typeof rawSourceDetail === 'string' && rawSourceDetail.trim() ? rawSourceDetail.trim() : '';
  if (rawSource === 'coverage_engine') {
    return {
      source: 'coverage_engine',
      sourceDetail: detailText || '目标期联合覆盖优化 · 历史开奖不参与概率加权',
    };
  }
  if (rawSource === 'iching_local') {
    return {
      source: 'iching_local',
      sourceDetail: detailText || '起卦为种子 · 均匀随机 · 已购池去重',
    };
  }
  return {
    source: 'random_local',
    sourceDetail: detailText || '服务端均匀随机 · 已购池去重',
  };
}

export function buildGeneratedPersistencePayload({
  pkg,
  mode,
  draws,
  source,
  sourceDetail,
  revision,
  parentRecordId,
  generation,
  target,
  id,
}: {
  pkg: PackageDef;
  mode: GenMode;
  draws: DrawSet[];
  source: GenerationSource;
  sourceDetail: string | null;
  revision: number;
  parentRecordId?: string;
  generation: GenerationContext;
  target: TargetDrawContext;
  id?: string;
}): {
  historyInput: HistoryInput;
  generationInput: Omit<GenerationInput, 'historyRecordId'>;
} {
  let validatedDraws: DrawSet[];
  try {
    validatedDraws = validateTicketDraws(draws);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : '票面格式无效');
  }
  assertDrawsMatchPackage(validatedDraws, pkg);
  const normalizedRevision = normalizeRevision(revision);
  const normalizedParentRecordId = normalizeParentRecordId(parentRecordId);
  const strategyVersion = assertStrategyVersion(generation.strategyVersion);
  if (generation.objective !== undefined && !isCoverageObjective(generation.objective)) {
    throw new HttpError(400, '覆盖目标无效');
  }
  if (
    generation.historySampleSize !== undefined
    && (!Number.isInteger(generation.historySampleSize) || generation.historySampleSize < 0 || generation.historySampleSize > 5000)
  ) {
    throw new HttpError(400, '历史样本数量无效');
  }

  const metadata: Record<string, unknown> = {
    mode,
    package_id: pkg.id,
    pkg: pkg.name,
    price: pkg.price,
    additional: false,
    standard_lines: getPackageStandardLineCount(pkg),
    source,
    source_detail: sourceDetail,
    ticket_revision: normalizedRevision,
    target_draw_num: target.targetDrawNum,
    target_draw_date: target.targetDrawDate,
    ...(isCoverageObjective(generation.objective) ? { coverage_objective: generation.objective } : {}),
    ...(normalizedParentRecordId ? { parent_record_id: normalizedParentRecordId } : {}),
  };

  return {
    historyInput: {
      ...(id ? { id: requireUuid(id) } : {}),
      front: JSON.stringify(validatedDraws),
      back: '[]',
      excluded: JSON.stringify(metadata),
      purchased: false,
      draws: validatedDraws,
      metadata,
    },
    generationInput: {
      packageId: pkg.id,
      mode,
      source,
      sourceDetail,
      strategyVersion: strategyVersion || null,
      historyCutoffDrawNum: generation.historyCutoffDrawNum || null,
      historySampleSize: generation.historySampleSize || 0,
      targetDrawNum: target.targetDrawNum,
      targetDrawDate: target.targetDrawDate,
      draws: validatedDraws,
      diagnostics: {
        ...(generation.diagnostics || {}),
        ticketRevision: normalizedRevision,
        parentRecordId: normalizedParentRecordId || null,
      },
    },
  };
}
