import type { LocalStore } from './local-store';
import { HttpError } from './http-errors';
import { syncOfficialCatalog } from './official-catalog';

export function createCatalogJobs(store: LocalStore) {
  async function status() {
    if (!store.pool) throw new HttpError(503, '本地数据库未启用');
    await store.pool.query("update official_sync_runs set status='partial', finished_at=now(), progress=progress || '{\"error\":\"上次同步被中断，请重新同步\"}'::jsonb where status='running' and not exists(select 1 from pg_locks where locktype='advisory' and classid=0 and objid=2102027 and granted)");
    const { rows } = await store.pool.query('select id, started_at, finished_at, status, progress from official_sync_runs order by started_at desc limit 1');
    return rows[0] || null;
  }
  async function start() {
    if (!store.pool) throw new HttpError(503, '本地数据库未启用');
    const client = await store.pool.connect();
    const lock = (await client.query('select pg_try_advisory_lock(2102027) as acquired')).rows[0].acquired;
    if (!lock) { client.release(); return { accepted: false, job: await status() }; }
    let job: any;
    try {
      await client.query("update official_sync_runs set status='partial', finished_at=now(), progress=progress || '{\"error\":\"上次同步被中断，请重新同步\"}'::jsonb where status='running'");
      job = (await client.query('insert into official_sync_runs default values returning id, started_at, status, progress')).rows[0];
    } catch (error) { await client.query('select pg_advisory_unlock(2102027)').catch(() => undefined); client.release(); throw error; }
    void syncOfficialCatalog({
      savePage: rows => store.upsertOfficialDraws(rows, 'sporttery_full_sync'),
      onProgress: async progress => { await client.query('update official_sync_runs set status=$2, progress=$3::jsonb, finished_at=case when $2=\'running\' then null else now() end where id=$1', [job.id, progress.state, JSON.stringify(progress)]); },
    }).catch(() => console.error('Official catalog job failed; progress retained')).finally(async () => {
      await client.query('select pg_advisory_unlock(2102027)').catch(() => undefined); client.release();
    });
    return { accepted: true, job };
  }
  return { status, start };
}
