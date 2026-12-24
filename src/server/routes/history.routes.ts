import { PACKAGES } from '../../shared/lottery';
import { isCoverageObjective } from '../../shared/coverage-core';
import { validateTicketDraws } from '../../shared/ticket';
import { asyncHandler, HttpError, integerParam, requireUuid } from '../http-errors';
import { Router } from 'express';
import type { AdminAuthService } from '../admin-auth';
import type { LocalStore } from '../local-store';
import { createRequireAdminMiddleware } from '../middlewares/auth.middleware';
import {
  assertDrawsMatchPackage,
  assertStrategyVersion,
  normalizeParentRecordId,
  normalizeRevision,
} from '../ticket-persistence';

export function createHistoryRoutes({
  adminAuth,
  localStore,
}: {
  adminAuth: AdminAuthService;
  localStore: LocalStore;
}) {
  const router = Router();
  const requireAdmin = createRequireAdminMiddleware(adminAuth);

  router.use(requireAdmin(false));

  router.get('/', asyncHandler(async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    const limit = integerParam(req.query.limit, 50, 1, 5000);
    const offset = integerParam(req.query.offset, 0, 0, 1000000);
    res.json(await localStore.listHistory({ limit, offset }));
  }));

  router.post('/', asyncHandler(async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    let draws, metadata;
    try {
      draws = validateTicketDraws(JSON.parse(req.body?.front));
      metadata = JSON.parse(req.body?.excluded || '{}');
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('票面元数据无效');
    } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : '票面格式无效'); }
    const pkg = PACKAGES.find(p => p.id === metadata.package_id);
    const generated = ['random', 'stats', 'iching'].includes(metadata.mode);
    const context = req.body?.generation && typeof req.body.generation === 'object' && !Array.isArray(req.body.generation)
      ? req.body.generation
      : {};
    const target = generated
      ? await localStore.getTargetDrawContext()
      : null;
    if (generated && !target) {
      throw new HttpError(503, '最新开奖期号不可用，无法确定投注目标期');
    }
    const strategyVersion = assertStrategyVersion(context.strategyVersion);
    if (context.historySampleSize !== undefined && (!Number.isInteger(context.historySampleSize) || context.historySampleSize < 0 || context.historySampleSize > 5000)) {
      throw new HttpError(400, '历史样本数量无效');
    }
    if (generated) {
      if (!pkg) throw new HttpError(400, '套票类型无效');
      assertDrawsMatchPackage(draws, pkg);
      metadata.price = pkg.price;
      metadata.pkg = pkg.name;
      metadata.additional = false;
      if (req.body?.purchased === true) throw new HttpError(400, '请先保存生成票面，再标记实购');
      metadata.ticket_revision = normalizeRevision(metadata.ticket_revision);
      const parentRecordId = normalizeParentRecordId(metadata.parent_record_id);
      if (parentRecordId) metadata.parent_record_id = parentRecordId;
      if (context.targetDrawNum !== target!.targetDrawNum || context.targetDrawDate !== target!.targetDrawDate) {
        throw new HttpError(409, '目标期已变化，请刷新开奖后重新生成号码');
      }
      if (context.objective !== undefined && !isCoverageObjective(context.objective)) {
        throw new HttpError(400, '覆盖目标无效');
      }
      if (isCoverageObjective(context.objective)) metadata.coverage_objective = context.objective;
      metadata.target_draw_num = target!.targetDrawNum;
      metadata.target_draw_date = target!.targetDrawDate;
      const contextDiagnostics = context.diagnostics && typeof context.diagnostics === 'object' && !Array.isArray(context.diagnostics)
        ? context.diagnostics as Record<string, unknown>
        : {};
      const historyInput = {
        ...(req.body?.id ? { id: requireUuid(req.body.id) } : {}),
        front: JSON.stringify(draws),
        back: '[]',
        excluded: JSON.stringify(metadata),
        purchased: false,
        draws,
        metadata,
      };
      const generationInput = {
        packageId: pkg.id,
        mode: metadata.mode,
        source: typeof metadata.source === 'string' ? metadata.source : 'random_local',
        sourceDetail: typeof metadata.source_detail === 'string' ? metadata.source_detail : null,
        strategyVersion: strategyVersion || null,
        historyCutoffDrawNum: typeof context.historyCutoffDrawNum === 'string' && context.historyCutoffDrawNum
          ? context.historyCutoffDrawNum
          : null,
        historySampleSize: context.historySampleSize || 0,
        targetDrawNum: target!.targetDrawNum,
        targetDrawDate: target!.targetDrawDate,
        draws,
        diagnostics: {
          ...contextDiagnostics,
          ticketRevision: metadata.ticket_revision,
          parentRecordId: parentRecordId || null,
        },
      };
      const { record } = await localStore.saveGeneratedTicket({
        expectedTarget: target!,
        draws,
        historyInput,
        generationInput,
      });
      return res.status(201).json(record);
    }
    const isPurchased = req.body?.purchased === true;
    const record = await localStore.saveTicket(
      {
        ...(req.body?.id ? { id: requireUuid(req.body.id) } : {}),
        front: JSON.stringify(draws),
        back: '[]',
        excluded: JSON.stringify(metadata),
        purchased: isPurchased,
      },
      undefined,
      isPurchased ? { bindCurrentTargetWhenPurchased: true } : undefined,
    );
    res.status(201).json(record);
  }));

  router.get('/:id/generation', asyncHandler(async (req, res) => {
    if (!localStore.pool) throw new HttpError(503, '本地数据库未启用');
    const id = requireUuid(req.params.id);
    const { rows } = await localStore.pool.query(`select g.id, g.strategy_version, g.target_draw_num,
      g.target_draw_date::text, g.history_cutoff_draw_num, g.history_sample_size, g.diagnostics
      from generation_batches g join draw_history h on h.id=g.history_record_id
      where h.id=$1 order by g.created_at desc, g.id desc limit 1`, [id]);
    res.setHeader('Cache-Control', 'no-store');
    const row = rows[0];
    res.json({ generation: row ? {
      strategyVersion: row.strategy_version, targetDrawNum: row.target_draw_num,
      targetDrawDate: row.target_draw_date, historyCutoffDrawNum: row.history_cutoff_draw_num,
      historySampleSize: row.history_sample_size, diagnostics: row.diagnostics,
    } : null });
  }));

  router.get('/:id/events', asyncHandler(async (req, res) => {
    if (!localStore.pool) throw new HttpError(503, '本地数据库未启用');
    const id = requireUuid(req.params.id);
    const after = integerParam(req.query.after, 0, 0, Number.MAX_SAFE_INTEGER);
    const { rows } = await localStore.pool.query('select id, kind, before_value, after_value, occurred_at from history_events where record_id=$1 and id>$2 order by id limit 100', [id, after]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ events: rows, nextCursor: rows.length === 100 ? rows[99].id : null });
  }));

  router.patch('/:id', asyncHandler(async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    if (req.body?.purchased !== undefined && typeof req.body.purchased !== 'boolean') throw new HttpError(400, '实购标记无效');
    if (req.body?.purchased === true && typeof req.body?.excluded !== 'string') throw new HttpError(400, '标记实购时缺少票面元数据');
    let normalizedExcluded = typeof req.body?.excluded === 'string' ? req.body.excluded : undefined;
    if (req.body?.excluded !== undefined) {
      if (typeof req.body.excluded !== 'string') throw new HttpError(400, '元数据格式无效');
      try {
        const metadata = JSON.parse(req.body.excluded);
        if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error();
        normalizedExcluded = JSON.stringify(metadata);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, '元数据格式无效');
      }
    }
    const record = await localStore.updateHistory(requireUuid(req.params.id), {
      purchased: typeof req.body?.purchased === 'boolean' ? req.body.purchased : undefined,
      excluded: normalizedExcluded,
      ...(req.body?.purchased === true ? { bindCurrentTargetWhenPurchased: true } : {}),
    });
    if (!record) return res.status(404).json({ error: '历史记录不存在' });
    res.json(record);
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    const deleted = await localStore.deleteHistory(requireUuid(req.params.id));
    res.status(deleted ? 200 : 404).json({ success: deleted });
  }));

  return router;
}
