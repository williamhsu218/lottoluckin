import { createCatalogJobs } from '../catalog-jobs';
import { asyncHandler, HttpError } from '../http-errors';
import { Router } from 'express';
import type { AdminAuthService } from '../admin-auth';
import { extractOfficialResultList, fetchPrizeInfo, historyService as defaultHistoryService } from '../history-core';
import type { LocalStore } from '../local-store';
import { createRequireAdminMiddleware } from '../middlewares/auth.middleware';

export function createLotteryRoutes({
  adminAuth,
  localStore,
  historyService = defaultHistoryService,
}: {
  adminAuth: AdminAuthService;
  localStore: LocalStore;
  historyService?: typeof defaultHistoryService;
}) {
  const router = Router();
  const requireAdmin = createRequireAdminMiddleware(adminAuth);

  router.use(requireAdmin(false));
  const catalogJobs = createCatalogJobs(localStore);
  router.get('/sync/status', asyncHandler(async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ job: await catalogJobs.status() });
  }));
  router.post('/sync/full', asyncHandler(async (_req, res) => {
    res.status(202).json(await catalogJobs.start());
  }));
  let backgroundRefresh: Promise<unknown> | null = null;
  function refreshInBackground() {
    if (process.env.DISABLE_UPSTREAM_LOTTERY_REFRESH === 'true' || backgroundRefresh) return;
    backgroundRefresh = historyService.refreshHistory().then(async payload => {
      if (payload.sync?.state === 'updated') await localStore.upsertOfficialDraws(extractOfficialResultList(payload));
    }).catch(() => console.warn('Background lottery refresh unavailable')).finally(() => { backgroundRefresh = null; });
  }

  // Kept as an API alias for older clients; this endpoint updates recent draws only.
  router.post('/sync-all', asyncHandler(async (_req, res) => {
    if (!localStore.enabled) throw new HttpError(503, '本地数据库未启用');
    const payload = await historyService.refreshHistory({ force: true });
    const results = extractOfficialResultList(payload);
    if (!results.length || payload.sync?.state === 'unavailable') throw new HttpError(502, '近期数据源暂时不可用，本地历史已保留');
    const upserted = await localStore.upsertOfficialDraws(results, 'manual_recent_sync');
    res.json({ success: true, scope: 'recent', fetched: payload.sync?.fetched ?? results.length,
      upserted, stats: await localStore.getDatabaseStats() });
  }));

  router.get('/history', asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const local = localStore.enabled ? await localStore.listOfficialDraws(5000) : [];
    if (local.length && req.query.force !== '1') {
      refreshInBackground();
      return res.json({ value: { list: local }, source: 'local_database', sync: { state: 'local', fetched: 0 }, latestDrawNum: local[0]?.lotteryDrawNum });
    }
    const payload = await historyService.refreshHistory({ force: req.query.force === '1' });
    const results = extractOfficialResultList(payload);
    const unavailable = payload.sync?.state === 'unavailable' || results.length === 0;
    if (localStore.enabled && results.length && !unavailable) await localStore.upsertOfficialDraws(results);
    const list = localStore.enabled && results.length && !unavailable ? await localStore.listOfficialDraws(5000)
      : local.length ? local : results;
    if (!list.length) throw new HttpError(503, '开奖数据暂时不可用，请稍后重试');
    res.json({ value: { list }, source: localStore.enabled ? 'local_database' : 'upstream',
      sync: { state: unavailable ? 'unavailable' : payload.sync?.state || 'updated', fetched: payload.sync?.fetched ?? results.length },
      latestDrawNum: list[0]?.lotteryDrawNum });
  }));

  router.get('/prizeInfo', asyncHandler(async (req, res) => {
    const drawNum = req.query.drawNum as string;
    if (typeof drawNum !== 'string' || !/^\d{5,7}$/.test(drawNum)) throw new HttpError(400, '开奖期号无效');

    let directError: any = null;
    try {
      const prizeInfo = await fetchPrizeInfo(drawNum);
      if (prizeInfo.poolBalanceAfterdraw) {
        return res.json(prizeInfo);
      }
      directError = new Error('Prize info response did not include pool balance');
    } catch (err: any) {
      directError = err;
      console.warn(`Direct prize info fetch failed for ${drawNum}; trying history fallback`, err);
    }

    const history = extractOfficialResultList(await historyService.refreshHistory());
    const fallback = (history as Array<{ lotteryDrawNum?: string; poolBalanceAfterdraw?: string }>)
      .find(result => result.lotteryDrawNum === drawNum);

    if (fallback?.poolBalanceAfterdraw) {
      return res.json({ drawNum, poolBalanceAfterdraw: fallback.poolBalanceAfterdraw });
    }

    res.status(directError?.status || 502).json({ error: directError?.message || 'Prize info unavailable' });
  }));

  return router;
}
