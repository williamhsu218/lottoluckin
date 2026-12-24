import { BACKUP_VERSION, backupDigest } from '../history-backup';
import { HttpError, asyncHandler } from '../http-errors';
import { Router } from 'express';
import { validateUserPreferences } from '../../shared/user-preferences';
import type { AdminAuthService } from '../admin-auth';
import type { LocalStore } from '../local-store';
import { createRequireAdminMiddleware } from '../middlewares/auth.middleware';

export function createDataRoutes({
  adminAuth,
  localStore,
}: {
  adminAuth: AdminAuthService;
  localStore: LocalStore;
}) {
  const router = Router();
  const requireAdmin = createRequireAdminMiddleware(adminAuth);

  router.use(requireAdmin(false));

  router.get('/status', asyncHandler(async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await localStore.status());
  }));

  router.get('/stats', asyncHandler(async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await localStore.getDatabaseStats());
  }));

  router.get('/export', asyncHandler(async (_req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="lottoluck_backup_${new Date().toISOString().slice(0, 10)}.json"`);
    const records = await localStore.exportAllHistory();
    res.json({
      version: BACKUP_VERSION,
      digest: backupDigest(records),
      exported_at: new Date().toISOString(),
      count: records.length,
      records,
    });
  }));

  router.post('/import/preview', asyncHandler(async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    res.json(await localStore.previewHistoryImport(req.body));
  }));

  router.post('/import', asyncHandler(async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    res.json({ success: true, ...await localStore.importHistoryBatch(req.body) });
  }));

  router.get('/preferences', asyncHandler(async (_req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    res.setHeader('Cache-Control', 'no-store');
    res.json(await localStore.getUserPreferences());
  }));

  router.put('/preferences', asyncHandler(async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    let validated;
    try {
      validated = validateUserPreferences(req.body);
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : '偏好设置格式无效');
    }
    res.json(await localStore.saveUserPreferences(validated));
  }));

  return router;
}

export function createBacktestRoutes({
  adminAuth,
  localStore,
}: {
  adminAuth: AdminAuthService;
  localStore: LocalStore;
}) {
  const router = Router();
  const requireAdmin = createRequireAdminMiddleware(adminAuth);

  router.use(requireAdmin(false));

  router.get('/latest', asyncHandler(async (_req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ backtest: await localStore.latestBacktestSummary() });
  }));

  return router;
}
