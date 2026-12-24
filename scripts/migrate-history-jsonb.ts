import 'dotenv/config';
import { Pool } from 'pg';
import { migrateHistoryJsonb } from '../src/server/history-migration';
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const expectedDigest = args.find(arg => arg.startsWith('--expected-digest='))?.split('=')[1];
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
if (apply && !/^[a-f0-9]{64}$/.test(expectedDigest || '')) throw new Error('Apply requires --expected-digest from a fresh preview');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 30000 });
try { console.log(JSON.stringify(await migrateHistoryJsonb(pool, { apply, expectedDigest }), null, 2)); }
finally { await pool.end(); }
