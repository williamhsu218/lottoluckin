import { Router } from 'express';
import type { AdminAuthService } from '../admin-auth';
import type { GenerationExecutor } from '../generation-executor';
import type { historyService as defaultHistoryService } from '../history-core';
import type { LocalStore } from '../local-store';
import type { LoginRateLimiter, RequestRateLimiter } from '../middlewares/rate-limit.middleware';
import { createAuthRoutes } from './auth.routes';
import { createBacktestRoutes, createDataRoutes } from './data.routes';
import { createHealthRoutes } from './health.routes';
import { createHistoryRoutes } from './history.routes';
import { createGenerationRoutes } from './generation.routes';
import { createLotteryRoutes } from './lottery.routes';

export type ApiRouterDependencies = {
  adminAuth: AdminAuthService;
  localStore: LocalStore;
  historyService?: typeof defaultHistoryService;
  rateLimiter?: LoginRateLimiter;
  generationExecutor?: GenerationExecutor;
  generationRateLimiter?: RequestRateLimiter;
};

export function createApiRouter(deps: ApiRouterDependencies): Router {
  const router = Router();

  router.use(createHealthRoutes({ localStore: deps.localStore }));
  router.use('/auth', createAuthRoutes({ adminAuth: deps.adminAuth, rateLimiter: deps.rateLimiter }));
  router.use('/lottery', createLotteryRoutes({
    adminAuth: deps.adminAuth,
    localStore: deps.localStore,
    historyService: deps.historyService,
  }));
  router.use('/history', createHistoryRoutes({ adminAuth: deps.adminAuth, localStore: deps.localStore }));
  router.use('/data', createDataRoutes({ adminAuth: deps.adminAuth, localStore: deps.localStore }));
  router.use('/backtests', createBacktestRoutes({ adminAuth: deps.adminAuth, localStore: deps.localStore }));
  router.use('/generate', createGenerationRoutes({
    adminAuth: deps.adminAuth,
    localStore: deps.localStore,
    historyService: deps.historyService,
    generationExecutor: deps.generationExecutor,
    generationRateLimiter: deps.generationRateLimiter,
  }));

  router.use((_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  return router;
}
