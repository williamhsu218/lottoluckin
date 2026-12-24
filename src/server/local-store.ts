import { normalizeDrawNum } from '../shared/prize-rules';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { portfolioDiagnostics } from '../shared/coverage-core';
import {
  cloneDefaultHolidayClosures,
  sanitizeHolidayClosures,
  validateHolidayClosures,
  type HolidayClosureRange,
} from '../shared/holiday-closures';
import type { DrawSet, LottoResult } from '../shared/lottery';
import { resolveTargetDrawContext, type TargetDrawContext } from '../shared/target-draw';
import { sanitizeUserPreferences, validateUserPreferences, type UserPreferences } from '../shared/user-preferences';
import { backupDigest, classifyBackup, validateHistoryBackup, type BackupRecord } from './history-backup';
import { HttpError } from './http-errors';
import { inTransaction } from './persistence';

export const TICKET_WRITE_LOCK_KEY = 2102027;
const HOLIDAY_CLOSURES_KEY = 'draw_holiday_closures_v1';

export type HistoryInput = {
  id?: string;
  userId?: string | null;
  front: string;
  back?: string;
  excluded?: string;
  purchased?: boolean;
  createdAt?: string;
  sourceSystem?: string;
  draws?: any;
  metadata?: any;
};

export type GenerationInput = {
  historyRecordId?: string | null;
  packageId: string;
  mode: string;
  strategyVersion?: string | null;
  source: string;
  sourceDetail?: string | null;
  historyCutoffDrawNum?: string | null;
  historySampleSize?: number;
  targetDrawNum?: string | null;
  targetDrawDate?: string | null;
  draws: DrawSet[];
  diagnostics?: Record<string, unknown>;
};

function extractJsonbPayloads(input: HistoryInput) {
  let drawsJson = input.draws ? JSON.stringify(input.draws) : null;
  if (!drawsJson && input.front) {
    try {
      const parsed = JSON.parse(input.front);
      if (Array.isArray(parsed)) drawsJson = JSON.stringify(parsed);
    } catch {
      // not a JSON array
    }
  }

  let metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;
  if (!metadataJson && input.excluded) {
    try {
      const parsed = JSON.parse(input.excluded);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        metadataJson = JSON.stringify(parsed);
      }
    } catch {
      // not a JSON object
    }
  }

  return { drawsJson, metadataJson };
}

function mapHistoryRow(row: any): BackupRecord {
  return {
    id: row.id,
    user_id: row.source_user_id ?? null,
    source_system: row.source_system,
    front: row.front,
    back: row.back,
    excluded: row.excluded,
    purchased: row.purchased,
    created_at: new Date(row.created_at).toISOString(),
    draws: row.draws ?? null,
    metadata: row.metadata ?? null,
  };
}

function mapOfficialRow(row: any): LottoResult {
  return {
    ...(row.official_payload || {}),
    lotteryDrawNum: row.lottery_draw_num,
    lotteryDrawResult: row.lottery_draw_result,
    lotteryDrawTime: row.lottery_draw_time,
    ...(row.pool_balance_after_draw ? { poolBalanceAfterdraw: row.pool_balance_after_draw } : {}),
  };
}

export function createLocalStore({
  databaseUrl = process.env.DATABASE_URL,
  schemaFile = path.join(process.cwd(), 'db', 'schema.sql'),
  pool: injectedPool,
}: {
  databaseUrl?: string;
  schemaFile?: string;
  pool?: Pool;
} = {}) {
  const enabled = Boolean(injectedPool || databaseUrl);
  const pool = injectedPool ?? (databaseUrl ? new Pool({ connectionString: databaseUrl, max: 8, connectionTimeoutMillis: 5000, statement_timeout: 30000 }) : null);

  if (!injectedPool) pool?.on('error', () => console.error('PostgreSQL idle connection unavailable'));

  function requirePool() {
    if (!pool) throw new Error('Local PostgreSQL is not configured');
    return pool;
  }

  async function initialize() {
    if (!pool) return false;
    const schema = await readFile(schemaFile, 'utf8');
    await inTransaction(pool, async client => {
      await client.query('select pg_advisory_xact_lock(2102026)');
      await client.query(schema);
    });
    await pool.query('select 1 as ok');
    return true;
  }

  const withTransaction = <T>(callback: Parameters<typeof inTransaction<T>>[1]) => inTransaction(requirePool(), callback);

  async function status() {
    if (!pool) return { enabled: false, ready: false };
    try {
      const { rows } = await pool.query(`
        select
          (select count(*)::int from draw_history) as history_count,
          (select count(*)::int from official_draws) as official_count,
          (select count(*)::int from generation_batches) as generation_count,
          (select count(*)::int from backtest_runs where status = 'completed') as backtest_count
      `);
      return { enabled: true, ready: true, ...rows[0] };
    } catch (error: any) {
      return { enabled: true, ready: false, error: '本地数据库暂时不可用' };
    }
  }

  async function listHistory({ limit = 50, offset = 0 }: { limit?: number; offset?: number } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 5000);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const [records, count] = await Promise.all([
      requirePool().query(
        `select id, source_user_id, front, back, excluded, purchased, created_at, source_system, draws, metadata
           from draw_history
          order by created_at desc, id desc
          limit $1 offset $2`,
        [safeLimit, safeOffset],
      ),
      requirePool().query('select count(*)::int as count from draw_history'),
    ]);
    return {
      records: records.rows.map(mapHistoryRow),
      total: count.rows[0].count,
      hasMore: safeOffset + records.rows.length < count.rows[0].count,
    };
  }

  async function insertHistory(input: HistoryInput, connection: Pool | PoolClient = requirePool()) {
    const { drawsJson, metadataJson } = extractJsonbPayloads(input);
    const { rows } = await connection.query(
      `insert into draw_history
        (id, source_user_id, front, back, excluded, purchased, created_at, imported_at, source_system, draws, metadata)
       values
        (coalesce($1::uuid, gen_random_uuid()), $2::uuid, $3, $4, $5, $6, coalesce($7::timestamptz, now()),
         case when $8 = 'local' then null else now() end, $8, $9::jsonb, $10::jsonb)
       on conflict (id) do nothing
       returning id, source_user_id, front, back, excluded, purchased, created_at, source_system, draws, metadata`,
      [
        input.id || null,
        input.userId || null,
        input.front,
        input.back || '[]',
        input.excluded || '{}',
        input.purchased === true,
        input.createdAt || null,
        input.sourceSystem || 'local',
        drawsJson,
        metadataJson,
      ],
    );
    if (!rows[0]) throw new HttpError(409, '记录 ID 已存在，已有票面未被修改');
    return mapHistoryRow(rows[0]);
  }

  async function updateHistory(
    id: string,
    input: {
      purchased?: boolean;
      excluded?: string;
      metadata?: any;
      bindCurrentTargetWhenPurchased?: boolean;
    },
  ) {
    let parsedBoundExcluded: Record<string, unknown> | null = null;
    if (input.purchased === true && input.bindCurrentTargetWhenPurchased === true && typeof input.excluded === 'string') {
      try {
        const parsed = JSON.parse(input.excluded);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error();
        }
        parsedBoundExcluded = parsed as Record<string, unknown>;
      } catch {
        throw new HttpError(400, '元数据格式无效');
      }
    }

    const executeUpdate = async (connection: Pool | PoolClient) => {
      let excludedText: string | null = input.excluded ?? null;
      let metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

      if (parsedBoundExcluded) {
        const target = await getTargetDrawContext(connection);
        if (!target) throw new HttpError(503, '最新开奖期号不可用，无法标记实购');
        const boundExcluded: Record<string, unknown> = {
          ...parsedBoundExcluded,
          target_draw_num: target.targetDrawNum,
          target_draw_date: target.targetDrawDate,
        };
        excludedText = JSON.stringify(boundExcluded);
        const boundMetadata = input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
          ? { ...input.metadata, target_draw_num: target.targetDrawNum, target_draw_date: target.targetDrawDate }
          : boundExcluded;
        metadataJson = JSON.stringify(boundMetadata);
      } else if (!metadataJson && excludedText) {
        try {
          const parsed = JSON.parse(excludedText);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            metadataJson = JSON.stringify(parsed);
          }
        } catch {
          // ignore
        }
      }

      const { rows } = await connection.query(
        `update draw_history
            set purchased = coalesce($2::boolean, purchased),
                excluded = coalesce($3::text, excluded),
                metadata = coalesce($4::jsonb, metadata)
          where id = $1::uuid
          returning id, source_user_id, front, back, excluded, purchased, created_at, source_system, draws, metadata`,
        [id, typeof input.purchased === 'boolean' ? input.purchased : null, excludedText, metadataJson],
      );
      return rows[0] ? mapHistoryRow(rows[0]) : null;
    };

    if (input.purchased === true) {
      return withTransaction(async client => {
        await client.query(`select pg_advisory_xact_lock(${TICKET_WRITE_LOCK_KEY})`);
        return executeUpdate(client);
      });
    }

    return executeUpdate(requirePool());
  }

  async function deleteHistory(id: string) {
    const result = await requirePool().query('delete from draw_history where id = $1::uuid', [id]);
    return result.rowCount === 1;
  }

  async function upsertOfficialDraws(results: LottoResult[], source = 'official_api') {
    if (!Array.isArray(results) || results.length === 0) return 0;
    return withTransaction(async client => {
      await client.query(`select pg_advisory_xact_lock(${TICKET_WRITE_LOCK_KEY})`);
      let affected = 0;
      for (const result of results) {
        if (!result?.lotteryDrawNum || !result?.lotteryDrawResult || !result?.lotteryDrawTime) continue;
        const query = await client.query(
          `insert into official_draws
            (lottery_draw_num, lottery_draw_result, lottery_draw_time, pool_balance_after_draw, source, official_payload)
           values ($1, $2, $3, $4, $5, $6::jsonb)
           on conflict (lottery_draw_num) do update set
             pool_balance_after_draw = case
               when excluded.official_payload->'provenance'->>'provider' = 'sporttery'
                 then coalesce(excluded.pool_balance_after_draw, official_draws.pool_balance_after_draw)
               when official_draws.official_payload->'provenance'->>'provider' = 'sporttery'
                 and nullif(official_draws.official_payload->>'poolBalanceAfterdraw', '') is not null
                 then official_draws.official_payload->>'poolBalanceAfterdraw'
               else coalesce(excluded.pool_balance_after_draw, official_draws.pool_balance_after_draw) end,
             official_payload = case when excluded.official_payload->'provenance'->>'provider' = 'sporttery'
               then official_draws.official_payload || excluded.official_payload else official_draws.official_payload end,
             source = case when excluded.official_payload->'provenance'->>'provider' = 'sporttery' then excluded.source else official_draws.source end,
             updated_at = now()
           where official_draws.lottery_draw_result = excluded.lottery_draw_result
             and left(official_draws.lottery_draw_time, 10) = left(excluded.lottery_draw_time, 10)`,
          [
            normalizeDrawNum(result.lotteryDrawNum) || String(result.lotteryDrawNum),
            String(result.lotteryDrawResult),
            String(result.lotteryDrawTime),
            result.poolBalanceAfterdraw ? String(result.poolBalanceAfterdraw) : null,
            source,
            JSON.stringify(result),
          ],
        );
        affected += query.rowCount || 0;
      }
      return affected;
    });
  }

  async function listOfficialDraws(limit = 1000) {
    const safeLimit = Math.min(Math.max(Number(limit) || 1000, 1), 5000);
    const { rows } = await requirePool().query(
      `select lottery_draw_num, lottery_draw_result, lottery_draw_time, pool_balance_after_draw, official_payload
         from official_draws
        order by lottery_draw_num desc
        limit $1`,
      [safeLimit],
    );
    return rows.map(mapOfficialRow);
  }

  async function insertGeneration(input: GenerationInput, connection: Pool | PoolClient = requirePool()) {
    const { rows } = await connection.query(
      `insert into generation_batches
        (history_record_id, package_id, mode, strategy_version, source, source_detail,
         history_cutoff_draw_num, history_sample_size, target_draw_num, target_draw_date, draws, diagnostics)
       values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10::date, $11::jsonb, $12::jsonb)
       returning id, created_at`,
      [
        input.historyRecordId || null,
        input.packageId,
        input.mode,
        input.strategyVersion || null,
        input.source,
        input.sourceDetail || null,
        input.historyCutoffDrawNum || null,
        input.historySampleSize || 0,
        input.targetDrawNum || null,
        input.targetDrawDate || null,
        JSON.stringify(input.draws),
        JSON.stringify(input.diagnostics || {}),
      ],
    );
    return rows[0];
  }

  async function saveTicket(
    input: HistoryInput,
    generation?: Omit<GenerationInput, 'historyRecordId'>,
    options?: { bindCurrentTargetWhenPurchased?: boolean },
  ) {
    let parsedBoundExcluded: Record<string, unknown> | null = null;
    if (input.purchased === true && options?.bindCurrentTargetWhenPurchased) {
      try {
        const rawExcluded = input.excluded === undefined ? '{}' : input.excluded;
        if (typeof rawExcluded !== 'string') throw new Error();
        const parsed = JSON.parse(rawExcluded);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error();
        }
        parsedBoundExcluded = parsed as Record<string, unknown>;
      } catch {
        throw new HttpError(400, '票面元数据无效');
      }
    }

    return withTransaction(async client => {
      await client.query(`select pg_advisory_xact_lock(${TICKET_WRITE_LOCK_KEY})`);
      let nextInput = input;
      if (parsedBoundExcluded) {
        const target = await getTargetDrawContext(client);
        if (!target) throw new HttpError(503, '最新开奖期号不可用，无法确定投注目标期');
        const boundExcluded: Record<string, unknown> = {
          ...parsedBoundExcluded,
          target_draw_num: target.targetDrawNum,
          target_draw_date: target.targetDrawDate,
        };
        const boundMetadata = input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
          ? { ...input.metadata, target_draw_num: target.targetDrawNum, target_draw_date: target.targetDrawDate }
          : boundExcluded;
        nextInput = {
          ...input,
          excluded: JSON.stringify(boundExcluded),
          metadata: boundMetadata,
        };
      }
      const record = await insertHistory(nextInput, client);
      if (generation) await insertGeneration({ ...generation, historyRecordId: record.id }, client);
      return record;
    });
  }

  async function saveGeneratedTicket({
    expectedTarget,
    draws,
    historyInput,
    generationInput,
  }: {
    expectedTarget: TargetDrawContext;
    draws: DrawSet[];
    historyInput: HistoryInput;
    generationInput: Omit<GenerationInput, 'historyRecordId'>;
  }): Promise<{ record: BackupRecord; target: TargetDrawContext }> {
    return withTransaction(async client => {
      await client.query(`select pg_advisory_xact_lock(${TICKET_WRITE_LOCK_KEY})`);
      const currentTarget = await getTargetDrawContext(client);
      if (!currentTarget) throw new HttpError(503, '最新开奖期号不可用，无法确定投注目标期');
      if (
        currentTarget.targetDrawNum !== expectedTarget.targetDrawNum
        || currentTarget.targetDrawDate !== expectedTarget.targetDrawDate
      ) {
        throw new HttpError(409, '目标期已变化，请刷新开奖后重新生成号码');
      }
      const purchasedDraws = await purchasedDrawsForTarget(currentTarget, client);
      const uniqueness = portfolioDiagnostics(draws, purchasedDraws);
      if (uniqueness.internalDuplicateLineCount > 0) {
        throw new HttpError(400, '复式展开后存在重复标准注，请重新生成');
      }
      if (uniqueness.externalDuplicateLineCount > 0) {
        throw new HttpError(409, '号码与本期已购票重复，请重新生成');
      }
      const record = await insertHistory(historyInput, client);
      await insertGeneration({ ...generationInput, historyRecordId: record.id }, client);
      return { record, target: currentTarget };
    });
  }

  async function recentGenerationDraws(packageId: string, limit = 20) {
    const { rows } = await requirePool().query(
      `select draws
         from generation_batches
        where package_id = $1
        order by created_at desc
        limit $2`,
      [packageId, Math.min(Math.max(limit, 1), 100)],
    );
    return rows.flatMap(row => Array.isArray(row.draws) ? row.draws : []);
  }

  async function getHolidayClosures(
    connection: Pool | PoolClient = requirePool(),
  ): Promise<{ closures: HolidayClosureRange[]; isCustomized: boolean; updatedAt: string | null }> {
    const { rows } = await connection.query(
      'select value, updated_at from system_settings where key = $1',
      [HOLIDAY_CLOSURES_KEY],
    );
    if (!rows[0]) {
      return {
        closures: cloneDefaultHolidayClosures(),
        isCustomized: false,
        updatedAt: null,
      };
    }
    return {
      closures: sanitizeHolidayClosures(rows[0].value),
      isCustomized: true,
      updatedAt: new Date(rows[0].updated_at).toISOString(),
    };
  }

  async function saveHolidayClosures(
    closures: HolidayClosureRange[],
  ): Promise<{ closures: HolidayClosureRange[]; isCustomized: true; updatedAt: string }> {
    const validated = validateHolidayClosures(closures);
    return withTransaction(async client => {
      await client.query(`select pg_advisory_xact_lock(${TICKET_WRITE_LOCK_KEY})`);
      const { rows } = await client.query(
        `insert into system_settings (key, value, updated_at)
         values ($1, $2::jsonb, now())
         on conflict (key) do update set value = excluded.value, updated_at = now()
         returning value, updated_at`,
        [HOLIDAY_CLOSURES_KEY, JSON.stringify(validated)],
      );
      return {
        closures: sanitizeHolidayClosures(rows[0].value),
        isCustomized: true as const,
        updatedAt: new Date(rows[0].updated_at).toISOString(),
      };
    });
  }

  async function resetHolidayClosures(): Promise<{ closures: HolidayClosureRange[]; isCustomized: false; updatedAt: null }> {
    return withTransaction(async client => {
      await client.query(`select pg_advisory_xact_lock(${TICKET_WRITE_LOCK_KEY})`);
      await client.query('delete from system_settings where key = $1', [HOLIDAY_CLOSURES_KEY]);
      return {
        closures: cloneDefaultHolidayClosures(),
        isCustomized: false as const,
        updatedAt: null,
      };
    });
  }

  async function getTargetDrawContext(connection: Pool | PoolClient = requirePool()): Promise<TargetDrawContext | null> {
    const { rows } = await connection.query(
      `select lottery_draw_num, lottery_draw_time
         from official_draws
        order by lottery_draw_num desc
        limit 1`,
    );
    if (!rows[0]) return null;
    const holidayState = await getHolidayClosures(connection);
    return resolveTargetDrawContext(
      rows[0].lottery_draw_num,
      rows[0].lottery_draw_time,
      holidayState.closures,
    );
  }

  async function purchasedDrawsForTarget(
    context: TargetDrawContext,
    connection: Pool | PoolClient = requirePool(),
  ): Promise<DrawSet[]> {
    const { rows } = await connection.query(
      `select front, draws, metadata, created_at
         from draw_history
        where purchased = true
          and (
            metadata->>'target_draw_num' = $1
            or metadata->>'target_draw_num' is null
            or metadata->>'target_draw_num' = ''
          )
        order by created_at asc, id asc`,
      [context.targetDrawNum],
    );
    const latestCutoff = Date.parse(`${context.latestDrawDate}T13:00:00.000Z`);
    return rows.flatMap(row => {
      const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? row.metadata
        : {};
      const storedTarget = typeof metadata.target_draw_num === 'string' ? metadata.target_draw_num : '';
      if (storedTarget && storedTarget !== context.targetDrawNum) return [];
      if (!storedTarget) {
        const purchasedAt = Date.parse(String(metadata.purchased_at || row.created_at || ''));
        if (!Number.isFinite(purchasedAt) || purchasedAt <= latestCutoff) return [];
      }
      let parsed = row.draws;
      if (!Array.isArray(parsed)) {
        try { parsed = JSON.parse(row.front); } catch { return []; }
      }
      if (!Array.isArray(parsed)) return [];
      return parsed.flatMap((draw: any) => {
        if (!draw || !Array.isArray(draw.front) || !Array.isArray(draw.back)) return [];
        const front = draw.front.map(Number).sort((a: number, b: number) => a - b);
        const back = draw.back.map(Number).sort((a: number, b: number) => a - b);
        if (
          front.length < 5 || back.length < 2 ||
          new Set(front).size !== front.length || new Set(back).size !== back.length ||
          front.some((number: number) => !Number.isInteger(number) || number < 1 || number > 35) ||
          back.some((number: number) => !Number.isInteger(number) || number < 1 || number > 12)
        ) return [];
        return [{ front, back }];
      });
    });
  }

  async function latestBacktestSummary() {
    const { rows } = await requirePool().query(
      `select id, strategy_version, target_periods, history_window, completed_at, summary
         from backtest_runs
        where status = 'completed'
        order by completed_at desc
        limit 1`,
    );
    return rows[0] || null;
  }

  async function exportAllHistory() {
    const { rows } = await requirePool().query(
      `select id, source_user_id, front, back, excluded, purchased, created_at, source_system, draws, metadata
         from draw_history
        order by created_at desc, id desc`,
    );
    return rows.map(mapHistoryRow);
  }

  async function previewHistoryImport(payload: unknown) {
    const validation = validateHistoryBackup(payload);
    const existing = await exportAllHistory();
    return { valid: validation.invalid.length === 0, total: validation.total,
      invalid: validation.invalid, ...classifyBackup(validation.records, existing) };
  }

  async function importHistoryBatch(payload: unknown) {
    const validation = validateHistoryBackup(payload);
    if (validation.invalid.length) throw new HttpError(400, `备份校验失败：第 ${validation.invalid[0].row} 条${validation.invalid[0].reason}。未导入任何记录。`);
    return withTransaction(async client => {
      await client.query(`select pg_advisory_xact_lock(${TICKET_WRITE_LOCK_KEY})`);
      // Keep classification and insertion in one transaction; existing history is immutable here.
      await client.query('lock table draw_history in share row exclusive mode');
      const existing = await client.query('select id, source_user_id, front, back, excluded, purchased, created_at, source_system, draws, metadata from draw_history');
      const summary = classifyBackup(validation.records, existing.rows.map(mapHistoryRow));
      let inserted = 0;
      for (const rec of validation.records) {
        const result = await client.query(`insert into draw_history
          (id, source_user_id, front, back, excluded, purchased, created_at, imported_at, source_system, draws, metadata)
          values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::timestamptz, now(), $8, $9::jsonb, $10::jsonb)
          on conflict (id) do nothing`,
          [rec.id, rec.user_id, rec.front, rec.back, rec.excluded, rec.purchased, rec.created_at,
            rec.source_system, rec.draws === null ? null : JSON.stringify(rec.draws), rec.metadata === null ? null : JSON.stringify(rec.metadata)]);
        inserted += result.rowCount || 0;
      }
      const readback = await client.query('select id, source_user_id, front, back, excluded, purchased, created_at, source_system, draws, metadata from draw_history where id = any($1::uuid[])', [validation.records.map(r => r.id)]);
      const sourceDigest = backupDigest(validation.records), localDigest = backupDigest(readback.rows.map(mapHistoryRow));
      await client.query(`insert into migration_audits (source_system, table_name, source_count, local_count, source_digest, local_digest, verified, details)
        values ('backup_import_v2', 'draw_history', $1, $2, $3, $4, $5, $6::jsonb)`,
        [validation.total, readback.rows.length, sourceDigest, localDigest, sourceDigest === localDigest, JSON.stringify({ ...summary, inserted, policy: 'preserve_existing' })]);
      return { inserted, duplicates: summary.duplicates, conflicts: summary.conflicts, sourceDigest, localDigest };
    });
  }

  async function getDatabaseStats() {
    if (!pool) return { enabled: false, ready: false };
    try {
      const [countRes, officialRangeRes, purchasedRes] = await Promise.all([
        pool.query(`
          select
            (select count(*)::int from draw_history) as history_count,
            (select count(*)::int from official_draws) as official_count,
            (select count(*)::int from generation_batches) as generation_count,
            (select count(*)::int from backtest_runs where status = 'completed') as backtest_count
        `),
        pool.query(`
          select
            max(lottery_draw_num) as latest_draw_num,
            min(lottery_draw_num) as oldest_draw_num,
            max(lottery_draw_time) as latest_draw_time,
            min(lottery_draw_time) as oldest_draw_time
          from official_draws
        `),
        pool.query(`
          select count(*)::int as purchased_count
          from draw_history
          where purchased = true
        `),
      ]);
      return {
        enabled: true,
        ready: true,
        ...countRes.rows[0],
        ...officialRangeRes.rows[0],
        ...purchasedRes.rows[0],
      };
    } catch (error: any) {
      return { enabled: true, ready: false, error: '本地数据库暂时不可用' };
    }
  }

  const USER_PREFERENCES_KEY = 'user_preferences_v1';

  async function getUserPreferences(): Promise<{ preferences: UserPreferences | null; updatedAt: string | null }> {
    const { rows } = await requirePool().query(
      'select value, updated_at from system_settings where key = $1',
      [USER_PREFERENCES_KEY],
    );
    if (!rows[0]) return { preferences: null, updatedAt: null };
    return {
      preferences: sanitizeUserPreferences(rows[0].value),
      updatedAt: new Date(rows[0].updated_at).toISOString(),
    };
  }

  async function saveUserPreferences(preferences: UserPreferences): Promise<{ preferences: UserPreferences; updatedAt: string }> {
    const validated = validateUserPreferences(preferences);
    const { rows } = await requirePool().query(
      `insert into system_settings (key, value, updated_at)
       values ($1, $2::jsonb, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()
       returning value, updated_at`,
      [USER_PREFERENCES_KEY, JSON.stringify(validated)],
    );
    return {
      preferences: sanitizeUserPreferences(rows[0].value),
      updatedAt: new Date(rows[0].updated_at).toISOString(),
    };
  }

  async function close() {
    if (pool && !injectedPool) await pool.end();
  }

  return {
    enabled,
    pool,
    initialize,
    status,
    getDatabaseStats,
    listHistory,
    exportAllHistory,
    importHistoryBatch,
    previewHistoryImport,
    insertHistory,
    saveTicket,
    saveGeneratedTicket,
    updateHistory,
    deleteHistory,
    upsertOfficialDraws,
    listOfficialDraws,
    insertGeneration,
    recentGenerationDraws,
    getHolidayClosures,
    saveHolidayClosures,
    resetHolidayClosures,
    getTargetDrawContext,
    purchasedDrawsForTarget,
    latestBacktestSummary,
    getUserPreferences,
    saveUserPreferences,
    close,
  };
}

export type LocalStore = ReturnType<typeof createLocalStore>;
