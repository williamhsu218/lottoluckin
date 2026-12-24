import { spawnSync } from 'node:child_process';
if (!process.env.TEST_DATABASE_URL || !/^lottoluck_qa(?:_|$)/.test(new URL(process.env.TEST_DATABASE_URL).pathname.slice(1))) {
  console.error('Set TEST_DATABASE_URL to a dedicated lottoluck_qa database. Production DATABASE_URL is never used.');
  process.exit(1);
}
const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'src/server/stability.integration.test.ts'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
