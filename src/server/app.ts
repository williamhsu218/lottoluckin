import { createRuntimeMetrics } from './runtime-metrics';
import { releaseInfo } from './release-info';
import express, { type Express } from 'express';
import { createRequireAdminMiddleware } from './middlewares/auth.middleware';
import { apiErrorHandler, asyncHandler } from './http-errors';
import path from 'node:path';
import type { AdminAuthService } from './admin-auth';
import {
  createInlineGenerationExecutor,
  type GenerationExecutor,
} from './generation-executor';
import type { historyService as defaultHistoryService } from './history-core';
import type { LocalStore } from './local-store';
import {
  createLoginRateLimiter,
  type LoginRateLimiter,
  type RequestRateLimiter,
} from './middlewares/rate-limit.middleware';
import { createSecurityHeadersMiddleware } from './middlewares/security-headers.middleware';
import { createApiRouter } from './routes';

export type AppDependencies = {
  adminAuth: AdminAuthService;
  localStore: LocalStore;
  historyService?: typeof defaultHistoryService;
  rateLimiter?: LoginRateLimiter;
  generationExecutor?: GenerationExecutor;
  generationRateLimiter?: RequestRateLimiter;
  distPath?: string;
  enableStaticOrVite?: boolean;
};

export async function createApp(deps: AppDependencies): Promise<Express> {
  const app = express();
  app.disable('x-powered-by');
  app.use(createSecurityHeadersMiddleware());

  // Middleware
  app.set('trust proxy', 'loopback');
  app.use('/api/data/import', createRequireAdminMiddleware(deps.adminAuth)(false), express.json({ limit: '32mb' }));
  app.use(express.json({ limit: '256kb' }));

  const metrics = createRuntimeMetrics();
  app.use('/api', metrics.middleware);
  app.get('/api/data/runtime', createRequireAdminMiddleware(deps.adminAuth)(false), asyncHandler(async (_req, res) => {
    const database = await deps.localStore.status();
    const schema = deps.localStore.pool ? (await deps.localStore.pool.query('select version from schema_versions order by version')).rows.map(row => row.version) : [];
    const generation = deps.localStore.pool ? (await deps.localStore.pool.query('select count(*) filter (where history_record_id is null)::int as legacy_unresolved from generation_batches')).rows[0] : null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ release: releaseInfo, database, schema, generation, metrics: metrics.snapshot() });
  }));
  // API router
  const apiRouter = createApiRouter({
    adminAuth: deps.adminAuth,
    localStore: deps.localStore,
    historyService: deps.historyService,
    rateLimiter: deps.rateLimiter || createLoginRateLimiter(),
    generationExecutor: deps.generationExecutor ?? createInlineGenerationExecutor(),
    generationRateLimiter: deps.generationRateLimiter,
  });
  app.use('/api', apiRouter);

  // Frontend static or dev server
  if (deps.enableStaticOrVite !== false) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, allowedHosts: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = deps.distPath || path.join(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.use(apiErrorHandler);
  return app;
}
