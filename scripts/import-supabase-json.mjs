import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';

let input = '';
for await (const chunk of process.stdin) {
  input += chunk.toString('utf8');
  if (input.includes('\n')) break;
}
const rawInput = input.trim();
const decodedInput = rawInput.startsWith('base64:')
  ? Buffer.from(rawInput.slice('base64:'.length), 'base64').toString('utf8')
  : rawInput;
const payload = JSON.parse(decodedInput);
const historyRows = Array.isArray(payload.draw_history) ? payload.draw_history : [];
const officialRows = Array.isArray(payload.official_draws) ? payload.official_draws : [];

function digestHistory(rows) {
  return createHash('sha256').update([...rows]
    .sort((left, right) => String(left.id).localeCompare(String(right.id)))
    .map(row => `${row.id}|${row.front || ''}|${row.back || ''}|${row.excluded || ''}|${row.purchased === true}|${row.created_at || ''}`)
    .join('\n')).digest('hex');
}

function digestOfficial(rows) {
  return createHash('sha256').update([...rows]
    .sort((left, right) => String(left.lotteryDrawNum).localeCompare(String(right.lotteryDrawNum)))
    .map(row => `${row.lotteryDrawNum}|${row.lotteryDrawResult}|${row.lotteryDrawTime}`)
    .join('\n')).digest('hex');
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const pool = new Pool({ connectionString: databaseUrl });

try {
  await pool.query(await readFile(path.resolve('db/schema.sql'), 'utf8'));
  const client = await pool.connect();
  try {
    await client.query('begin');
    for (const row of historyRows) {
      await client.query(
        `insert into draw_history
          (id, source_user_id, front, back, excluded, purchased, created_at, imported_at, source_system)
         values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::timestamptz, now(), 'supabase')
         on conflict (id) do update set
           source_user_id = excluded.source_user_id, front = excluded.front, back = excluded.back,
           excluded = excluded.excluded, purchased = excluded.purchased, created_at = excluded.created_at,
           imported_at = excluded.imported_at, source_system = excluded.source_system`,
        [row.id, row.user_id || null, row.front || '[]', row.back || '[]', row.excluded || '{}', row.purchased === true, row.created_at],
      );
    }
    for (const row of officialRows) {
      await client.query(
        `insert into official_draws
          (lottery_draw_num, lottery_draw_result, lottery_draw_time, pool_balance_after_draw, source)
         values ($1, $2, $3, $4, 'supabase')
         on conflict (lottery_draw_num) do update set
           lottery_draw_result = excluded.lottery_draw_result, lottery_draw_time = excluded.lottery_draw_time,
           pool_balance_after_draw = coalesce(excluded.pool_balance_after_draw, official_draws.pool_balance_after_draw),
           source = excluded.source, updated_at = now()`,
        [row.lotteryDrawNum, row.lotteryDrawResult, row.lotteryDrawTime, row.poolBalanceAfterdraw || null],
      );
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }

  const importedIds = historyRows.map(row => row.id);
  const localHistoryResult = importedIds.length === 0
    ? { rows: [] }
    : await pool.query(
      `select id, front, back, excluded, purchased, created_at
         from draw_history where id = any($1::uuid[])`,
      [importedIds],
    );
  const localHistory = localHistoryResult.rows.map(row => ({ ...row, created_at: new Date(row.created_at).toISOString() }));
  const { rows: allLocalOfficial } = await pool.query(
    `select lottery_draw_num as "lotteryDrawNum", lottery_draw_result as "lotteryDrawResult",
            lottery_draw_time as "lotteryDrawTime"
       from official_draws order by lottery_draw_num desc limit 5000`,
  );
  const localOfficial = allLocalOfficial
    .filter(row => officialRows.some(source => source.lotteryDrawNum === row.lotteryDrawNum));

  const audits = [
    {
      table: 'draw_history',
      sourceCount: historyRows.length,
      localCount: localHistory.length,
      sourceDigest: digestHistory(historyRows.map(row => ({ ...row, created_at: new Date(row.created_at).toISOString() }))),
      localDigest: digestHistory(localHistory),
    },
    {
      table: 'official_draws',
      sourceCount: officialRows.length,
      localCount: localOfficial.length,
      sourceDigest: digestOfficial(officialRows),
      localDigest: digestOfficial(localOfficial),
    },
  ].map(audit => ({ ...audit, verified: audit.sourceCount === audit.localCount && audit.sourceDigest === audit.localDigest }));

  for (const audit of audits) {
    await pool.query(
      `insert into migration_audits
        (source_system, source_project, table_name, source_count, local_count,
         source_digest, local_digest, verified, details)
       values ('supabase', $1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [payload.project_id || null, audit.table, audit.sourceCount, audit.localCount,
        audit.sourceDigest, audit.localDigest, audit.verified, JSON.stringify({ readOnlySource: true })],
    );
  }
  console.log(JSON.stringify({ audits: audits.map(({ sourceDigest, localDigest, ...audit }) => audit) }));
  if (audits.some(audit => !audit.verified)) process.exitCode = 2;
} finally {
  await pool.end();
}
