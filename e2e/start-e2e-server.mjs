import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';

const rawDbUrl = process.env.E2E_DATABASE_URL || process.env.TEST_DATABASE_URL;
if (!rawDbUrl) {
  console.error('Set E2E_DATABASE_URL (or TEST_DATABASE_URL) to a dedicated lottoluck_qa database.');
  process.exit(1);
}

let parsedDbUrl;
try {
  parsedDbUrl = new URL(rawDbUrl);
} catch {
  console.error('E2E_DATABASE_URL is not a valid PostgreSQL connection URL.');
  process.exit(1);
}

const databaseName = parsedDbUrl.pathname.slice(1);
if (!/^lottoluck_qa(?:_|$)/.test(databaseName)) {
  console.error(
    `Refusing to run E2E against database "${databaseName}". Database name must start with "lottoluck_qa".`,
  );
  process.exit(1);
}

const serverEntry = path.join(process.cwd(), 'dist', 'server.js');
try {
  await access(serverEntry);
} catch {
  console.error('Compiled dist/server.js not found. Run "npm run build" before running E2E tests.');
  process.exit(1);
}

const port = Number(process.env.E2E_PORT || 4173);
const schema = `e2e_${process.pid}_${Date.now()}`;
const schemaDbUrl = new URL(rawDbUrl);
schemaDbUrl.searchParams.set('options', `-c search_path=${schema},public`);

const DRAW_WEEKDAYS = new Set([1, 3, 6]); // Monday, Wednesday, Saturday

function buildDeterministicDraws(count = 30) {
  const dates = [];
  const cursor = new Date('2026-09-16T00:00:00Z'); // Wednesday -> draw 26106
  while (dates.length < count) {
    if (DRAW_WEEKDAYS.has(cursor.getUTCDay())) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  dates.reverse();

  return dates.map((drawDate, index) => {
    const drawNum = String(26106 - (count - 1 - index));
    const front = Array.from({ length: 5 }, (_, slot) => ((index * 3 + slot * 6) % 35) + 1)
      .sort((a, b) => a - b)
      .map(n => String(n).padStart(2, '0'));
    const back = [(index % 12) + 1, ((index + 5) % 12) + 1]
      .sort((a, b) => a - b)
      .map(n => String(n).padStart(2, '0'));
    const result = [...front, ...back].join(' ');
    const poolBalance = '850000000';
    return {
      lotteryDrawNum: drawNum,
      lotteryDrawResult: result,
      lotteryDrawTime: drawDate,
      poolBalanceAfterdraw: poolBalance,
      payload: {
        lotteryDrawNum: drawNum,
        lotteryDrawResult: result,
        lotteryDrawTime: drawDate,
        poolBalanceAfterdraw: poolBalance,
        provenance: { provider: 'sporttery' },
      },
    };
  });
}

const adminPool = new Pool({ connectionString: rawDbUrl, max: 2, connectionTimeoutMillis: 10_000 });
let schemaCreated = false;
let dataDir = null;
let child = null;
let cleaningUp = false;

async function cleanup(exitCode) {
  if (cleaningUp) return;
  cleaningUp = true;

  if (child && child.exitCode === null && child.signalCode === null) {
    const waitExit = new Promise(resolve => {
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve();
      }, 3_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
    await waitExit;
  }

  if (schemaCreated) {
    try {
      await adminPool.query(`drop schema if exists ${schema} cascade`);
    } catch (err) {
      console.error(`Failed to drop E2E schema ${schema}:`, err);
    }
  }

  if (dataDir) {
    try {
      await rm(dataDir, { recursive: true, force: true });
    } catch (err) {
      console.error(`Failed to remove E2E dataDir ${dataDir}:`, err);
    }
  }

  try {
    await adminPool.end();
  } catch {
    // ignore
  }

  process.exit(exitCode);
}

process.on('SIGINT', () => {
  void cleanup(0);
});
process.on('SIGTERM', () => {
  void cleanup(0);
});

try {
  await adminPool.query(`create schema ${schema}`);
  schemaCreated = true;

  const schemaSql = await readFile(path.join(process.cwd(), 'db', 'schema.sql'), 'utf8');
  const seedPool = new Pool({ connectionString: schemaDbUrl.toString(), max: 2, connectionTimeoutMillis: 10_000 });
  try {
    await seedPool.query(schemaSql);
    const draws = buildDeterministicDraws(30);
    for (const draw of draws) {
      await seedPool.query(
        `insert into official_draws
          (lottery_draw_num, lottery_draw_result, lottery_draw_time, pool_balance_after_draw, source, official_payload)
         values ($1, $2, $3, $4, 'official_api', $5::jsonb)
         on conflict (lottery_draw_num) do nothing`,
        [
          draw.lotteryDrawNum,
          draw.lotteryDrawResult,
          draw.lotteryDrawTime,
          draw.poolBalanceAfterdraw,
          JSON.stringify(draw.payload),
        ],
      );
    }
  } finally {
    await seedPool.end();
  }

  dataDir = await mkdtemp(path.join(tmpdir(), 'lottoluck-e2e-'));

  child = spawn(process.execPath, [serverEntry], {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DATABASE_URL: schemaDbUrl.toString(),
      DATA_DIR: dataDir,
      ADMIN_USERNAME: 'e2e_admin',
      ADMIN_PASSWORD: 'InitialPass123!',
      DISABLE_UPSTREAM_LOTTERY_REFRESH: 'true',
    },
  });

  child.once('error', err => {
    console.error('Failed to spawn dist/server.js:', err);
    void cleanup(1);
  });

  child.once('exit', (code, signal) => {
    if (cleaningUp) return;
    const exitCode = code ?? (signal ? 1 : 0);
    void cleanup(exitCode);
  });
} catch (err) {
  console.error('Failed to initialize E2E server environment:', err);
  await cleanup(1);
}
