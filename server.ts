import 'dotenv/config';
import path from 'node:path';
import { createAdminAuthService } from './src/server/admin-auth';
import { createApp } from './src/server/app';
import { createGenerationExecutor } from './src/server/generation-executor';
import { createLocalStore } from './src/server/local-store';

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const dataDir = process.env.DATA_DIR || path.join(process.cwd(), 'data');

  const localStore = createLocalStore();
  // A configured database is the authority. Let startup fail and restart if it
  // is unavailable instead of accepting credentials from an obsolete JSON copy.
  await localStore.initialize();

  const pool = localStore.pool;
  const adminAuth = createAdminAuthService({
    dataDir,
    pool,
    defaultUsername: process.env.ADMIN_USERNAME,
    defaultPassword: process.env.ADMIN_PASSWORD,
  });

  await adminAuth.initialize();

  const generationExecutor = createGenerationExecutor();

  const app = await createApp({
    adminAuth,
    localStore,
    generationExecutor,
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, closing server...`);
    const serverClosed = new Promise<void>(resolve => {
      server.close(() => resolve());
    });
    const executorClosed = generationExecutor.close().catch(() => {});
    await Promise.all([serverClosed, executorClosed]);
    await localStore.close().catch(() => {});
    console.log('Server closed gracefully');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

startServer().catch(err => {
  console.error('Fatal server startup error:', { code: err?.code || 'INITIALIZATION_FAILED' });
  process.exit(1);
});
