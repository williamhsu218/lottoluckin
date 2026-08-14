import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';
import type { DrawSet, LottoResult } from '../shared/lottery';

type HistoryInput = {
  id?: string;
  userId?: string | null;
  front: string;
  back?: string;
  excluded?: string;
  purchased?: boolean;
  createdAt?: string;
  sourceSystem?: string;
};

type GenerationInput = {
  historyRecordId?: string | null;
  packageId: string;
  mode: string;
  strategyVersion?: string | null;
  source: string;
  sourceDetail?: string | null;
  historyCutoffDrawNum?: string | null;
  historySampleSize?: number;
  draws: DrawSet[];
  diagnostics?: Record<string, unknown>;
};

function mapHistoryRow(row: any) {
  return {
    id: row.id,
    user_id: row.source_user_id,
    front: row.front,
    back: row.back,
    excluded: row.excluded,
    purchased: row.purchased,
    created_at: new Date(row.created_at).toISOString(),
  };
}

function mapOfficialRow(row: any): LottoResult {
  return {
    lotteryDrawNum: row.lottery_draw_num,
    lotteryDrawResult: row.lottery_draw_result,
    lotteryDrawTime: row.lottery_draw_time,
    ...(row.pool_balance_after_draw ? { poolBalanceAfterdraw: row.pool_balance_after_draw } : {}),
  };
}

export function createLocalStore({
  databaseUrl = process.env.DATABASE_URL,
  schemaFile = path.join(process.cwd(), 'db', 'schema.sql'),
}: {
  databaseUrl?: string;
  schemaFile?: string;
} = {}) {
  const enabled = Boolean(databaseUrl);
  const pool = enabled ? new Pool({ connectionString: databaseUrl, max: 8 }) : null;

  function requirePool() {
    if (!pool) throw new Error('Local PostgreSQL is not configured');
    return pool;
  }

  async function initialize() {
    if (!pool) return false;
    const schema = await readFile(schemaFile, 'utf8');
    await pool.query(schema);
    await pool.query('select 1 as ok');
    return true;
  }

  async function withTransaction<T>(callback: (client: PoolClient) => Promise<T>) {
    const client = await requirePool().connect();
    try {
      await client.query('begin');
      const result = await callback(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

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
      return { enabled: true, ready: false, error: error?.message || 'PostgreSQL unavailable' };
    }
  }

  async function listHistory({ limit = 50, offset = 0 }: { limit?: number; offset?: number } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 5000);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const [records, count] = await Promise.all([
      requirePool().query(
        `select id, source_user_id, front, back, excluded, purchased, created_at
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

  async function insertHistory(input: HistoryInput) {
    const { rows } = await requirePool().query(
      `insert into draw_history
        (id, source_user_id, front, back, excluded, purchased, created_at, imported_at, source_system)
       values
        (coalesce($1::uuid, gen_random_uuid()), $2::uuid, $3, $4, $5, $6, coalesce($7::timestamptz, now()),
         case when $8 = 'local' then null else now() end, $8)
       on conflict (id) do update set
         source_user_id = excluded.source_user_id,
         front = excluded.front,
         back = excluded.back,
         excluded = excluded.excluded,
         purchased = excluded.purchased,
         created_at = excluded.created_at,
         imported_at = excluded.imported_at,
         source_system = excluded.source_system
       returning id, source_user_id, front, back, excluded, purchased, created_at`,
      [
        input.id || null,
        input.userId || null,
        input.front,
        input.back || '[]',
        input.excluded || '{}',
        input.purchased === true,
        input.createdAt || null,
        input.sourceSystem || 'local',
      ],
    );
    return mapHistoryRow(rows[0]);
  }

  async function updateHistory(id: string, input: { purchased?: boolean; excluded?: string }) {
    const { rows } = await requirePool().query(
      `update draw_history
          set purchased = coalesce($2::boolean, purchased),
              excluded = coalesce($3::text, excluded)
        where id = $1::uuid
        returning id, source_user_id, front, back, excluded, purchased, created_at`,
      [id, typeof input.purchased === 'boolean' ? input.purchased : null, input.excluded ?? null],
    );
    return rows[0] ? mapHistoryRow(rows[0]) : null;
  }

  async function deleteHistory(id: string) {
    const result = await requirePool().query('delete from draw_history where id = $1::uuid', [id]);
    return result.rowCount === 1;
  }

  async function upsertOfficialDraws(results: LottoResult[], source = 'official_api') {
    if (!Array.isArray(results) || results.length === 0) return 0;
    return withTransaction(async client => {
      let affected = 0;
      for (const result of results) {
        if (!result?.lotteryDrawNum || !result?.lotteryDrawResult || !result?.lotteryDrawTime) continue;
        const query = await client.query(
          `insert into official_draws
            (lottery_draw_num, lottery_draw_result, lottery_draw_time, pool_balance_after_draw, source)
           values ($1, $2, $3, $4, $5)
           on conflict (lottery_draw_num) do update set
             lottery_draw_result = excluded.lottery_draw_result,
             lottery_draw_time = excluded.lottery_draw_time,
             pool_balance_after_draw = coalesce(excluded.pool_balance_after_draw, official_draws.pool_balance_after_draw),
             source = excluded.source,
             updated_at = now()`,
          [
            String(result.lotteryDrawNum),
            String(result.lotteryDrawResult),
            String(result.lotteryDrawTime),
            result.poolBalanceAfterdraw ? String(result.poolBalanceAfterdraw) : null,
            source,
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
      `select lottery_draw_num, lottery_draw_result, lottery_draw_time, pool_balance_after_draw
         from official_draws
        order by lottery_draw_num desc
        limit $1`,
      [safeLimit],
    );
    return rows.map(mapOfficialRow);
  }

  async function insertGeneration(input: GenerationInput) {
    const { rows } = await requirePool().query(
      `insert into generation_batches
        (history_record_id, package_id, mode, strategy_version, source, source_detail,
         history_cutoff_draw_num, history_sample_size, draws, diagnostics)
       values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb)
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
        JSON.stringify(input.draws),
        JSON.stringify(input.diagnostics || {}),
      ],
    );
    return rows[0];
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

  async function close() {
    if (pool) await pool.end();
  }

  return {
    enabled,
    pool,
    initialize,
    status,
    listHistory,
    insertHistory,
    updateHistory,
    deleteHistory,
    upsertOfficialDraws,
    listOfficialDraws,
    insertGeneration,
    recentGenerationDraws,
    latestBacktestSummary,
    close,
  };
}
