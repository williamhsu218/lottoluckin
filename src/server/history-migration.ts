import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { inTransaction } from './persistence';
import { validateTicketDraws } from '../shared/ticket';

export const HISTORY_MIGRATION = 'history-jsonb-v2.1.0';
const canonical = (value: any): any => value && typeof value === 'object' && !(value instanceof Date) ? (Array.isArray(value) ? value.map(canonical) : Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))) : value;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const rawFields = (row: any) => ({ id: row.id, source_user_id: row.source_user_id, front: row.front, back: row.back, excluded: row.excluded, purchased: row.purchased, created_at: row.created_at, imported_at: row.imported_at, source_system: row.source_system });
function parseDraws(row: any) {
  const front = JSON.parse(row.front);
  return validateTicketDraws(Array.isArray(front) && typeof front[0] === 'number' ? [{ front, back: JSON.parse(row.back) }] : front);
}
export async function migrateHistoryJsonb(pool: Pool, options: { apply?: boolean; expectedDigest?: string } = {}) {
  return inTransaction(pool, async client => {
    // Prevent inserts/updates during digest verification, without blocking ordinary readers.
    if (options.apply) await client.query('lock table draw_history in share row exclusive mode');
    const { rows } = await client.query('select * from draw_history order by id');
    const beforeDigest = digest(rows.map(rawFields));
    if (options.apply && options.expectedDigest !== beforeDigest) throw new Error('迁移预检摘要不匹配；请重新预览');
    let eligible = 0, applied = 0, invalid = 0, conflicts = 0;
    for (const row of rows) {
      let draws, metadata;
      try { draws = parseDraws(row); } catch { invalid++; }
      try { const parsed = JSON.parse(row.excluded || '{}'); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(); metadata = parsed; } catch { invalid++; }
      if ((row.draws != null && draws && digest(row.draws) !== digest(draws)) || (row.metadata != null && metadata && digest(row.metadata) !== digest(metadata))) conflicts++;
      if ((row.draws == null && draws) || (row.metadata == null && metadata)) {
        eligible++;
        if (options.apply) {
          await client.query('update draw_history set draws=coalesce(draws,$2::jsonb), metadata=coalesce(metadata,$3::jsonb) where id=$1', [row.id, draws ? JSON.stringify(draws) : null, metadata ? JSON.stringify(metadata) : null]);
          applied++;
        }
      }
    }
    const after = (await client.query('select * from draw_history order by id')).rows;
    const afterDigest = digest(after.map(rawFields));
    if (beforeDigest !== afterDigest) throw new Error('历史原始字段发生变化；迁移已回滚');
    const generation = (await client.query(`select count(*) filter (where history_record_id is null)::int as legacy_unresolved,
      count(*) filter (where history_record_id is not null)::int as linked from generation_batches`)).rows[0];
    const report = { migration: HISTORY_MIGRATION, mode: options.apply ? 'apply' : 'preview', count: rows.length, beforeDigest, afterDigest, eligible, applied, invalidFields: invalid, conflictingRows: conflicts, generation, verified: true };
    if (options.apply && applied) await client.query('insert into migration_audits (source_system, table_name, source_count, local_count, source_digest, local_digest, verified, details) values ($1,$2,$3,$3,$4,$5,true,$6::jsonb)', [HISTORY_MIGRATION, 'draw_history', rows.length, beforeDigest, afterDigest, JSON.stringify(report)]);
    return report;
  });
}
