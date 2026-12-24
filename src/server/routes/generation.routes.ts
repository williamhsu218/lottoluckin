import { PACKAGES } from '../../shared/lottery';
import { asyncHandler, HttpError } from '../http-errors';
import { Router } from 'express';
import type { AdminAuthService } from '../admin-auth';
import { generateDraws } from '../generation-core';
import type { historyService as defaultHistoryService } from '../history-core';
import type { LocalStore } from '../local-store';
import { createRequireAdminMiddleware } from '../middlewares/auth.middleware';
import type { LottoResult } from '../../shared/lottery';
import { analyzeCoveragePortfolio, isCoverageObjective } from '../../shared/coverage-core';
import { validateTicketDraws } from '../../shared/ticket';

export function createGenerationRoutes({
  adminAuth,
  localStore,
}: {
  adminAuth: AdminAuthService;
  localStore: LocalStore;
  historyService?: typeof defaultHistoryService;
}) {
  const router = Router();
  const requireAdmin = createRequireAdminMiddleware(adminAuth);

  router.use(requireAdmin(false));

  router.post('/', asyncHandler(async (req, res) => {
    const { mode, results } = req.body || {};
    const pkg = PACKAGES.find(p => p.id === req.body?.pkg?.id);
    if (!['random', 'stats', 'iching'].includes(mode) || !pkg || !Array.isArray(results)) {
      return res.status(400).json({ error: 'Invalid generation request' });
    }
    if (!localStore.enabled) throw new HttpError(503, '本地数据库未启用，无法核对同期开奖已购号码');
    if (req.body?.objective !== undefined && !isCoverageObjective(req.body.objective)) {
      throw new HttpError(400, '覆盖目标无效');
    }
    const objective = isCoverageObjective(req.body?.objective) ? req.body.objective : 'any_prize';
    const specs = pkg.configs.flatMap(config => Array.from({ length: config.count }, () => config));
    const fixedDraws = specs.map((spec, index) => {
      const raw = Array.isArray(req.body?.fixedDraws) ? req.body.fixedDraws[index] : null;
      if (!raw) return null;
      const [draw] = validateTicketDraws([raw]);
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
    const generated = generateDraws({
      mode,
      pkg,
      results: generationHistory as any,
      excludedDraws: purchasedDraws,
      fixedDraws,
      objective,
    });
    res.json({
      ...generated,
      generation: {
        strategyVersion: generated.strategyVersion || undefined,
        historyCutoffDrawNum: (generationHistory as LottoResult[])[0]?.lotteryDrawNum,
        historySampleSize: generationHistory.length,
        targetDrawNum: target.targetDrawNum,
        targetDrawDate: target.targetDrawDate,
        objective,
        diagnostics: generated.postProcess,
      },
      ...(mode === 'stats' ? { historyResults: generationHistory } : {}),
    });
  }));

  // Re-evaluate the submitted numbers; generation and persistence remain separate operations.
  router.post('/probability', asyncHandler(async (req, res) => {
    if (!localStore.enabled) throw new HttpError(503, '本地数据库未启用');
    let draws;
    try { draws = validateTicketDraws(req.body?.draws); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : '票面无效'); }
    const objective = req.body?.objective;
    if (!isCoverageObjective(objective)) throw new HttpError(400, '覆盖目标无效');
    const target = await localStore.getTargetDrawContext();
    if (!target) throw new HttpError(503, '最新开奖期号不可用');
    if (req.body.targetDrawNum !== target.targetDrawNum || req.body.targetDrawDate !== target.targetDrawDate) {
      throw new HttpError(409, '目标期已变化，原票面仍保留；请刷新开奖后重新生成');
    }
    const purchasedDraws = await localStore.purchasedDrawsForTarget(target);
    const coverage = analyzeCoveragePortfolio({ draws, excludedDraws: purchasedDraws, objective });
    const latest = (await localStore.listOfficialDraws(1))[0];
    res.json({ generation: {
      targetDrawNum: target.targetDrawNum, targetDrawDate: target.targetDrawDate, objective,
      historyCutoffDrawNum: latest?.lotteryDrawNum, historySampleSize: 0,
      diagnostics: { probabilityReceiptInvalidated: false, receiptRecalculated: true, coverage: {
        ...coverage, historySampleSize: 0, trendWeight: 0, exactFiveLineCoverage: false,
        avoidedOfficialDrawCount: 0, candidatePortfoliosEvaluated: 1,
      } },
    } });
  }));

  return router;
}
