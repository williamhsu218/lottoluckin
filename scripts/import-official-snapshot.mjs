import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';

const snapshotPath = path.resolve(process.argv[2] || 'analysis/official_history_snapshot.json');
const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
const rows = Array.isArray(snapshot.list) ? snapshot.list : [];
const normalized = rows.flatMap(row => {
  if (!row?.lotteryDrawNum || !row?.lotteryDrawResult || !row?.lotteryDrawTime) return [];
  return [{
    lotteryDrawNum: String(row.lotteryDrawNum),
    lotteryDrawResult: String(row.lotteryDrawResult),
    lotteryDrawTime: String(row.lotteryDrawTime),
    ...(row.poolBalanceAfterdraw ? { poolBalanceAfterdraw: String(row.poolBalanceAfterdraw) } : {}),
  }];
});
const canonical = [...normalized]
  .sort((left, right) => left.lotteryDrawNum.localeCompare(right.lotteryDrawNum))
  .map(row => `${row.lotteryDrawNum}|${row.lotteryDrawResult}|${row.lotteryDrawTime}`)
  .join('\n');
const sourceDigest = createHash('sha256').update(canonical).digest('hex');

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const pool = new Pool({ connectionString: databaseUrl });

try {
  await pool.query(await readFile(path.resolve('db/schema.sql'), 'utf8'));
  const client = await pool.connect();
  try {
    await client.query('begin');
    for (const result of normalized) {
      await client.query(
        `insert into official_draws
          (lottery_draw_num, lottery_draw_result, lottery_draw_time, pool_balance_after_draw, source)
         values ($1, $2, $3, $4, 'official_snapshot')
         on conflict (lottery_draw_num) do update set
           lottery_draw_result = excluded.lottery_draw_result,
           lottery_draw_time = excluded.lottery_draw_time,
           pool_balance_after_draw = coalesce(excluded.pool_balance_after_draw, official_draws.pool_balance_after_draw),
           source = excluded.source,
           updated_at = now()`,
        [result.lotteryDrawNum, result.lotteryDrawResult, result.lotteryDrawTime, result.poolBalanceAfterdraw || null],
      );
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
  const { rows: localRowsRaw } = await pool.query(
    `select lottery_draw_num as "lotteryDrawNum", lottery_draw_result as "lotteryDrawResult",
            lottery_draw_time as "lotteryDrawTime"
       from official_draws order by lottery_draw_num desc limit 5000`,
  );
  const localRows = localRowsRaw;
  const relevant = localRows.filter(row => normalized.some(source => source.lotteryDrawNum === row.lotteryDrawNum));
  const localCanonical = [...relevant]
    .sort((left, right) => left.lotteryDrawNum.localeCompare(right.lotteryDrawNum))
    .map(row => `${row.lotteryDrawNum}|${row.lotteryDrawResult}|${row.lotteryDrawTime}`)
    .join('\n');
  const localDigest = createHash('sha256').update(localCanonical).digest('hex');
  const verified = normalized.length === relevant.length && sourceDigest === localDigest;

  await pool.query(
    `insert into migration_audits
      (source_system, source_project, table_name, source_count, local_count,
       source_digest, local_digest, verified, details)
     values ('official_snapshot', $1, 'official_draws', $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      snapshot.source || 'public_history',
      normalized.length,
      relevant.length,
      sourceDigest,
      localDigest,
      verified,
      JSON.stringify({ snapshotPath: path.basename(snapshotPath), fetchedAt: snapshot.fetchedAt || null }),
    ],
  );
  console.log(JSON.stringify({ table: 'official_draws', sourceCount: normalized.length, localCount: relevant.length, verified }));
  if (!verified) process.exitCode = 2;
} finally {
  await pool.end();
}
