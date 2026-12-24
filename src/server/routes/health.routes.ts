import { asyncHandler } from '../http-errors';
import { releaseInfo } from '../release-info';
import { Router } from 'express';
import type { LocalStore } from '../local-store';

export function createHealthRoutes({ localStore }: { localStore: LocalStore }) {
  const router = Router();

  router.get('/health', asyncHandler(async (_req, res) => {
    const database = await localStore.status();
    const databaseRequired = localStore.enabled;
    const healthy = !databaseRequired || database.ready;
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      service: 'lottoluck',
      ...releaseInfo,
      uptimeSeconds: Math.floor(process.uptime()),
      database,
    });
  }));

  return router;
}
