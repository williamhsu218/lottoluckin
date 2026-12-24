import { PACKAGES, type GenMode, type LottoResult } from '../../shared/lottery';
import { asyncHandler, HttpError } from '../http-errors';
import { Router } from 'express';
import type { AdminAuthService } from '../admin-auth';
import {
  createInlineGenerationExecutor,
  type GenerationExecutor,
} from '../generation-executor';
import type { historyService as defaultHistoryService } from '../history-core';
import type { LocalStore } from '../local-store';
import { createRequireAdminMiddleware } from '../middlewares/auth.middleware';
import {
  createRequestRateLimiter,
  type RequestRateLimiter,
} from '../middlewares/rate-limit.middleware';
import { isCoverageObjective, RANDOM_STRATEGY_VERSION } from '../../shared/coverage-core';
import { validateTicketDraws, type GenerationSource } from '../../shared/ticket';
import {
  assertDrawsMatchPackage,
  assertStrategyVersion,
  buildGeneratedPersistencePayload,
  canonicalizeGenerationSource,
  normalizeParentRecordId,
  normalizeRevision,
} from '../ticket-persistence';

const VALID_GEN_MODES = new Set<GenMode>(['random', 'stats', 'iching']);
const ALLOWED_GENERATION_SOURCES = new Set<GenerationSource>([
  'random_local',
  'weighted_local',
  'iching_local',
  'local_fallback',
  'custom_llm',
  'gemini',
  'coverage_engine',
  'manual_entry',
]);

function isGenMode(value: unknown): value is GenMode {
  return typeof value === 'string' && VALID_GEN_MODES.has(value as GenMode);
}

function parsePersistFlag(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value === 'boolean') return value;
  throw new HttpError(400, 'persist 参数无效');
}

function resolveProbabilitySource(
  mode: GenMode,
  rawSource: unknown,
  rawSourceDetail: unknown,
): { source: GenerationSource; sourceDetail: string | null } {
  if (
    typeof rawSource === 'string'
    && ALLOWED_GENERATION_SOURCES.has(rawSource as GenerationSource)
    && rawSource !== 'coverage_engine'
    && rawSource !== 'iching_local'
    && rawSource !== 'random_local'
  ) {
    const detailText = typeof rawSourceDetail === 'string' && rawSourceDetail.trim()
      ? rawSourceDetail.trim()
      : null;
    return { source: rawSource as GenerationSource, sourceDetail: detailText };
  }
  return canonicalizeGenerationSource(mode, rawSource, rawSourceDetail);
}

export function createGenerationRoutes({
  adminAuth,
  localStore,
  generationExecutor = createInlineGenerationExecutor(),
  generationRateLimiter = createRequestRateLimiter({ errorMessage: '号码计算请求过于频繁，请稍后再试' }),
}: {
  adminAuth: AdminAuthService;
  localStore: LocalStore;
  historyService?: typeof defaultHistoryService;
  generationExecutor?: GenerationExecutor;
  generationRateLimiter?: RequestRateLimiter;
}) {
  const router = Router();
  const requireAdmin = createRequireAdminMiddleware(adminAuth);

  router.use(requireAdmin(false));
  router.use(generationRateLimiter.middleware());

  router.post('/', asyncHandler(async (req, res) => {
    const { mode, results } = req.body || {};
    const pkg = PACKAGES.find(p => p.id === req.body?.pkg?.id);
    if (!isGenMode(mode) || !pkg || (results !== undefined && !Array.isArray(results))) {
      return res.status(400).json({ error: 'Invalid generation request' });
    }
    if (!localStore.enabled) throw new HttpError(503, '本地数据库未启用，无法核对同期开奖已购号码');
    if (req.body?.objective !== undefined && !isCoverageObjective(req.body.objective)) {
      throw new HttpError(400, '覆盖目标无效');
    }
    const persist = parsePersistFlag(req.body?.persist);
    const revision = persist ? normalizeRevision(req.body?.revision) : 1;
    const parentRecordId = persist ? normalizeParentRecordId(req.body?.parentRecordId) : undefined;
    const objective = isCoverageObjective(req.body?.objective) ? req.body.objective : 'any_prize';
    const specs = pkg.configs.flatMap(config => Array.from({ length: config.count }, () => config));
    const fixedDraws = specs.map((spec, index) => {
      const raw = Array.isArray(req.body?.fixedDraws) ? req.body.fixedDraws[index] : null;
      if (!raw) return null;
      let draw;
      try {
        [draw] = validateTicketDraws([raw]);
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? error.message : '锁定号码格式无效');
      }
      if (draw.front.length !== spec.f || draw.back.length !== spec.b) {
        throw new HttpError(400, '锁定号码与套票结构不一致');
      }
      return draw;
    });

    // Generation uses the authoritative local snapshot in every mode. Upstream
    // refresh belongs to the history endpoints and must never block a ticket.
    const generationHistory = await localStore.listOfficialDraws(1000);
    const target = await localStore.getTargetDrawContext();
    if (!target) throw new HttpError(503, '最新开奖期号不可用，无法确定本次投注目标期');
    const purchasedDraws = await localStore.purchasedDrawsForTarget(target);
    const generated = await generationExecutor.generate({
      mode,
      pkg,
      results: generationHistory as LottoResult[],
      excludedDraws: purchasedDraws,
      fixedDraws,
      objective,
    });
    const lockedLines = fixedDraws.flatMap((draw, index) => (draw ? [index] : []));
    const generation = {
      strategyVersion: generated.strategyVersion || undefined,
      historyCutoffDrawNum: (generationHistory as LottoResult[])[0]?.lotteryDrawNum,
      historySampleSize: generationHistory.length,
      targetDrawNum: target.targetDrawNum,
      targetDrawDate: target.targetDrawDate,
      objective,
      diagnostics: persist
        ? { ...(generated.postProcess || {}), lockedLines }
        : generated.postProcess,
    };
    const baseResponse = {
      ...generated,
      generation,
      ...(mode === 'stats' ? { historyResults: generationHistory } : {}),
    };
    if (!persist) {
      return res.json(baseResponse);
    }
    const canonical = canonicalizeGenerationSource(mode, generated.source, generated.sourceDetail);
    const { historyInput, generationInput } = buildGeneratedPersistencePayload({
      pkg,
      mode,
      draws: generated.draws,
      source: canonical.source,
      sourceDetail: canonical.sourceDetail,
      revision,
      parentRecordId,
      generation,
      target,
    });
    const { record } = await localStore.saveGeneratedTicket({
      expectedTarget: target,
      draws: generated.draws,
      historyInput,
      generationInput,
    });
    return res.status(201).json({
      ...baseResponse,
      persistedSource: canonical.source,
      persistedSourceDetail: canonical.sourceDetail,
      record,
    });
  }));

  // Re-evaluate the submitted numbers, optionally persisting the recalculated ticket atomically.
  router.post('/probability', asyncHandler(async (req, res) => {
    if (!localStore.enabled) throw new HttpError(503, '本地数据库未启用');
    let draws;
    try { draws = validateTicketDraws(req.body?.draws); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : '票面无效'); }
    const objective = req.body?.objective;
    if (!isCoverageObjective(objective)) throw new HttpError(400, '覆盖目标无效');
    const persist = parsePersistFlag(req.body?.persist);
    const persistParams = persist
      ? (() => {
        const pkg = PACKAGES.find(p => p.id === req.body?.packageId);
        if (!pkg) throw new HttpError(400, '套票类型无效');
        assertDrawsMatchPackage(draws, pkg, '票面号码与套票结构不一致');
        const mode = req.body?.mode;
        if (!isGenMode(mode)) throw new HttpError(400, '生成模式无效');
        const strategyVersion = assertStrategyVersion(req.body?.strategyVersion);
        const revision = normalizeRevision(req.body?.revision);
        const parentRecordId = normalizeParentRecordId(req.body?.parentRecordId);
        const resolved = resolveProbabilitySource(mode, req.body?.source, req.body?.sourceDetail);
        return {
          pkg,
          mode,
          strategyVersion,
          revision,
          parentRecordId,
          source: resolved.source,
          sourceDetail: resolved.sourceDetail,
        };
      })()
      : null;

    const target = await localStore.getTargetDrawContext();
    if (!target) throw new HttpError(503, '最新开奖期号不可用');
    if (req.body?.targetDrawNum !== target.targetDrawNum || req.body?.targetDrawDate !== target.targetDrawDate) {
      throw new HttpError(409, '目标期已变化，原票面仍保留；请刷新开奖后重新生成');
    }
    const purchasedDraws = await localStore.purchasedDrawsForTarget(target);
    const coverage = await generationExecutor.analyze({ draws, excludedDraws: purchasedDraws, objective });
    const latest = (await localStore.listOfficialDraws(1))[0];
    const generation = {
      ...(persistParams?.strategyVersion ? { strategyVersion: persistParams.strategyVersion } : {}),
      targetDrawNum: target.targetDrawNum,
      targetDrawDate: target.targetDrawDate,
      objective,
      historyCutoffDrawNum: latest?.lotteryDrawNum,
      historySampleSize: 0,
      diagnostics: {
        probabilityReceiptInvalidated: false,
        receiptRecalculated: true,
        coverage: {
          ...coverage,
          historySampleSize: 0,
          trendWeight: 0,
          exactFiveLineCoverage: false,
          avoidedOfficialDrawCount: 0,
          candidatePortfoliosEvaluated: 1,
        },
      },
    };
    if (!persistParams) {
      return res.json({ generation });
    }
    const { historyInput, generationInput } = buildGeneratedPersistencePayload({
      pkg: persistParams.pkg,
      mode: persistParams.mode,
      draws,
      source: persistParams.source,
      sourceDetail: persistParams.sourceDetail,
      revision: persistParams.revision,
      parentRecordId: persistParams.parentRecordId,
      generation,
      target,
    });
    const { record } = await localStore.saveGeneratedTicket({
      expectedTarget: target,
      draws,
      historyInput,
      generationInput,
    });
    return res.status(201).json({ generation, record });
  }));

  router.post('/reroll', asyncHandler(async (req, res) => {
    if (!localStore.enabled) throw new HttpError(503, '本地数据库未启用，无法核对同期开奖已购号码');
    const pkg = PACKAGES.find(p => p.id === req.body?.packageId);
    if (!pkg) throw new HttpError(400, '套票类型无效');
    let draws;
    try { draws = validateTicketDraws(req.body?.draws); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : '票面无效'); }
    assertDrawsMatchPackage(draws, pkg, '票面号码与套票结构不一致');
    const index = req.body?.index;
    if (!Number.isInteger(index) || index < 0 || index >= draws.length) {
      throw new HttpError(400, '换注序号无效');
    }
    const persist = parsePersistFlag(req.body?.persist);
    const persistParams = persist
      ? (() => {
        const mode = req.body?.mode === undefined ? 'random' : req.body.mode;
        if (!isGenMode(mode)) throw new HttpError(400, '生成模式无效');
        const revision = normalizeRevision(req.body?.revision);
        const parentRecordId = normalizeParentRecordId(req.body?.parentRecordId);
        if (req.body?.objective !== undefined && !isCoverageObjective(req.body.objective)) {
          throw new HttpError(400, '覆盖目标无效');
        }
        const objective = isCoverageObjective(req.body?.objective) ? req.body.objective : undefined;
        return { mode, revision, parentRecordId, objective };
      })()
      : null;

    const target = await localStore.getTargetDrawContext();
    if (!target) throw new HttpError(503, '最新开奖期号不可用，无法确定本次投注目标期');
    if (req.body?.targetDrawNum !== target.targetDrawNum || req.body?.targetDrawDate !== target.targetDrawDate) {
      throw new HttpError(409, '目标期已变化，原票面仍保留；请刷新开奖后重新生成');
    }
    const purchasedDraws = await localStore.purchasedDrawsForTarget(target);
    const fixedDraws = draws.map((draw, i) => i === index ? null : draw);
    let nextDraws;
    try {
      nextDraws = await generationExecutor.reroll({ pkg, excludedDraws: purchasedDraws, fixedDraws });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (
        error instanceof Error &&
        (error.message.includes('Unable to create') || error.message.includes('Locked draw conflicts'))
      ) {
        throw new HttpError(409, '无法在当前约束下生成不重复替换号码，请重新生成整票');
      }
      throw error;
    }
    const sourceDetail = `单组重抽 · 第 ${index + 1} 组`;
    const generation = {
      strategyVersion: RANDOM_STRATEGY_VERSION,
      targetDrawNum: target.targetDrawNum,
      targetDrawDate: target.targetDrawDate,
      ...(persistParams?.objective ? { objective: persistParams.objective } : {}),
      diagnostics: {
        rerolledLine: index,
        probabilityReceiptInvalidated: true,
      },
    };
    const baseResponse = {
      draws: nextDraws,
      rerolledIndex: index,
      source: 'random_engine',
      sourceDetail,
      strategyVersion: RANDOM_STRATEGY_VERSION,
      probabilityReceiptInvalidated: true,
      generation,
    };
    if (!persistParams) {
      return res.json(baseResponse);
    }
    const { historyInput, generationInput } = buildGeneratedPersistencePayload({
      pkg,
      mode: persistParams.mode,
      draws: nextDraws,
      source: 'random_local',
      sourceDetail,
      revision: persistParams.revision,
      parentRecordId: persistParams.parentRecordId,
      generation,
      target,
    });
    const { record } = await localStore.saveGeneratedTicket({
      expectedTarget: target,
      draws: nextDraws,
      historyInput,
      generationInput,
    });
    return res.status(201).json({ ...baseResponse, record });
  }));

  return router;
}
