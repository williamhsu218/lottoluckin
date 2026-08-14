import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { ADMIN_SESSION_MAX_AGE_SECONDS, AdminAuthError, createAdminAuthService } from './src/server/admin-auth';
import { generateAiDraws } from './src/server/ai-service';
import { createAppSettingsService } from './src/server/app-settings';
import { fetchPrizeInfo, historyService, extractOfficialResultList } from './src/server/history-core.js';
import { createLocalStore } from './src/server/local-store';
import type { LottoResult } from './src/shared/lottery';

const typedHistoryService = historyService as {
  refreshHistory: (options?: { existingResults?: unknown[]; force?: boolean }) => Promise<unknown>;
};
const typedExtractOfficialResultList = extractOfficialResultList as (payload: unknown) => unknown[];
const typedFetchPrizeInfo = fetchPrizeInfo as (drawNum: string) => Promise<unknown>;
const SESSION_COOKIE = 'lottoluck_admin_session';
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 5;

type LoginAttempt = {
  failures: number;
  windowStartedAt: number;
  blockedUntil: number;
};

function readCookies(header: string | undefined) {
  return Object.fromEntries((header || '').split(';').flatMap(part => {
    const separator = part.indexOf('=');
    if (separator < 0) return [];
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!key) return [];
    try {
      return [[key, decodeURIComponent(value)]];
    } catch {
      return [];
    }
  }));
}

function sessionToken(req: Request) {
  return readCookies(req.headers.cookie)[SESSION_COOKIE];
}

function sessionCookie(req: Request, token: string) {
  const forwardedProtocol = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const secure = req.secure || forwardedProtocol === 'https';
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${ADMIN_SESSION_MAX_AGE_SECONDS}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

function clearedSessionCookie(req: Request) {
  const forwardedProtocol = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const secure = req.secure || forwardedProtocol === 'https';
  return [
    `${SESSION_COOKIE}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=0',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const dataDir = process.env.DATA_DIR || path.join(process.cwd(), 'data');
  const adminAuth = createAdminAuthService({ dataDir });
  const appSettings = createAppSettingsService({ dataDir });
  const localStore = createLocalStore();
  const loginAttempts = new Map<string, LoginAttempt>();

  await Promise.all([adminAuth.initialize(), appSettings.initialize(), localStore.initialize()]);

  // Middleware
  app.set('trust proxy', 'loopback');
  app.use(express.json({ limit: '256kb' }));
  app.use((error: any, _req: Request, res: Response, next: NextFunction) => {
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: '请求数据过大，请刷新页面后重试' });
    }
    next(error);
  });

  app.get('/api/health', async (_req, res) => {
    const database = await localStore.status();
    const databaseRequired = localStore.enabled;
    const healthy = !databaseRequired || database.ready;
    res.status(healthy ? 200 : 503);
    res.json({
      status: healthy ? 'ok' : 'degraded',
      service: 'lottoluck',
      uptimeSeconds: Math.floor(process.uptime()),
      database,
    });
  });

  const requireAdmin = (allowPasswordChange: boolean) => (req: Request, res: Response, next: NextFunction) => {
    const session = adminAuth.getSession(sessionToken(req));
    if (!session) return res.status(401).json({ error: '请先登录管理员账号' });
    if (session.mustChangePassword && !allowPasswordChange) {
      return res.status(403).json({ error: '请先修改默认管理员密码', code: 'PASSWORD_CHANGE_REQUIRED' });
    }
    res.locals.adminSession = session;
    next();
  };

  app.get('/api/auth/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = adminAuth.getSession(sessionToken(req));
    res.json(session
      ? { authenticated: true, username: session.username, mustChangePassword: session.mustChangePassword }
      : { authenticated: false });
  });

  app.post('/api/auth/login', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const attemptKey = req.ip || req.socket.remoteAddress || 'unknown';
    const currentTime = Date.now();
    const attempt = loginAttempts.get(attemptKey);
    if (attempt?.blockedUntil && attempt.blockedUntil > currentTime) {
      return res.status(429).json({ error: '登录失败次数过多，请稍后再试' });
    }

    try {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const login = await adminAuth.login(username, password);
      loginAttempts.delete(attemptKey);
      res.setHeader('Set-Cookie', sessionCookie(req, login.token));
      res.json({
        authenticated: true,
        username: login.session.username,
        mustChangePassword: login.session.mustChangePassword,
      });
    } catch (error) {
      const withinWindow = attempt && currentTime - attempt.windowStartedAt < LOGIN_WINDOW_MS;
      const failures = withinWindow ? attempt.failures + 1 : 1;
      loginAttempts.set(attemptKey, {
        failures,
        windowStartedAt: withinWindow ? attempt.windowStartedAt : currentTime,
        blockedUntil: failures >= MAX_LOGIN_FAILURES ? currentTime + LOGIN_WINDOW_MS : 0,
      });
      res.status(401).json({ error: '用户名或密码错误' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    await adminAuth.logout(sessionToken(req));
    res.setHeader('Set-Cookie', clearedSessionCookie(req));
    res.json({ success: true });
  });

  app.post('/api/auth/change-password', requireAdmin(true), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      const changed = await adminAuth.changePassword(sessionToken(req), currentPassword, newPassword);
      res.setHeader('Set-Cookie', sessionCookie(req, changed.token));
      res.json({
        success: true,
        username: changed.session.username,
        mustChangePassword: changed.session.mustChangePassword,
      });
    } catch (error) {
      if (error instanceof AdminAuthError && error.code === 'WEAK_PASSWORD') {
        return res.status(400).json({ error: '新密码至少需要 8 个字符' });
      }
      if (error instanceof AdminAuthError && error.code === 'INVALID_CREDENTIALS') {
        return res.status(401).json({ error: '当前密码不正确' });
      }
      res.status(401).json({ error: '登录状态已失效，请重新登录' });
    }
  });

  app.get('/api/settings/llm', requireAdmin(false), (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(appSettings.getPublic());
  });

  app.put('/api/settings/llm', requireAdmin(false), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const apiUrl = typeof req.body?.apiUrl === 'string' ? req.body.apiUrl : '';
      const modelName = typeof req.body?.modelName === 'string' ? req.body.modelName : '';
      const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey : undefined;
      const clearApiKey = req.body?.clearApiKey === true;
      res.json(await appSettings.update({ apiUrl, modelName, apiKey, clearApiKey }));
    } catch (error: any) {
      res.status(400).json({ error: error.message || 'LLM 配置无效' });
    }
  });

  app.post('/api/settings/llm/test', requireAdmin(false), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = appSettings.getLlmRuntime();
    if (!config.apiUrl || !config.modelName) {
      return res.status(400).json({ error: '请先保存 LLM API URL 和模型名称' });
    }

    const finalUrl = config.apiUrl.endsWith('/chat/completions') || config.apiUrl.includes('/v1/messages')
      ? config.apiUrl
      : `${config.apiUrl.replace(/\/$/, '')}/chat/completions`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(finalUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: config.modelName,
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          max_tokens: 8,
          temperature: 0,
          stream: false,
        }),
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 240);
        return res.status(502).json({ error: `LLM 返回 ${response.status}${detail ? `：${detail}` : ''}` });
      }
      res.json({ success: true, message: 'LLM 连接成功' });
    } catch (error: any) {
      const message = error?.name === 'AbortError' ? 'LLM 连接测试超时' : `LLM 连接失败：${error?.message || '未知错误'}`;
      res.status(502).json({ error: message });
    } finally {
      clearTimeout(timeout);
    }
  });

  app.use('/api/lottery', requireAdmin(false));
  app.use('/api/ai', requireAdmin(false));

  app.get('/api/data/status', requireAdmin(false), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await localStore.status());
  });

  app.get('/api/history', requireAdmin(false), async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    const limit = Number(req.query.limit) || 50;
    const offset = Number(req.query.offset) || 0;
    res.json(await localStore.listHistory({ limit, offset }));
  });

  app.post('/api/history', requireAdmin(false), async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    const front = typeof req.body?.front === 'string' ? req.body.front : '';
    if (!front) return res.status(400).json({ error: '缺少号码数据' });
    const record = await localStore.insertHistory({
      front,
      back: typeof req.body?.back === 'string' ? req.body.back : '[]',
      excluded: typeof req.body?.excluded === 'string' ? req.body.excluded : '{}',
      purchased: req.body?.purchased === true,
    });
    res.status(201).json(record);
  });

  app.patch('/api/history/:id', requireAdmin(false), async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    const record = await localStore.updateHistory(req.params.id, {
      purchased: typeof req.body?.purchased === 'boolean' ? req.body.purchased : undefined,
      excluded: typeof req.body?.excluded === 'string' ? req.body.excluded : undefined,
    });
    if (!record) return res.status(404).json({ error: '历史记录不存在' });
    res.json(record);
  });

  app.delete('/api/history/:id', requireAdmin(false), async (req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    const deleted = await localStore.deleteHistory(req.params.id);
    res.status(deleted ? 200 : 404).json({ success: deleted });
  });

  app.get('/api/backtests/latest', requireAdmin(false), async (_req, res) => {
    if (!localStore.enabled) return res.status(503).json({ error: '本地数据库未启用' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ backtest: await localStore.latestBacktestSummary() });
  });

  // API Proxy Route for Sports Lottery
  app.get('/api/lottery/history', async (req, res) => {
    try {
      const payload = await typedHistoryService.refreshHistory({ force: req.query.force === '1' });
      const results = typedExtractOfficialResultList(payload) as LottoResult[];
      if (localStore.enabled && results.length > 0) {
        await localStore.upsertOfficialDraws(results);
        return res.json({ value: { list: await localStore.listOfficialDraws(5000) } });
      }
      res.json(payload);
    } catch (error: any) {
      console.warn("Failed to fetch lottery history", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.get('/api/lottery/prizeInfo', async (req, res) => {
    const drawNum = req.query.drawNum as string;
    if (!drawNum) return res.status(400).json({ error: 'Missing drawNum' });

    let directError: any = null;
    try {
      const prizeInfo = await typedFetchPrizeInfo(drawNum) as { poolBalanceAfterdraw?: string };
      if (prizeInfo.poolBalanceAfterdraw) {
        return res.json(prizeInfo);
      }
      directError = new Error('Prize info response did not include pool balance');
    } catch (err: any) {
      directError = err;
      console.warn(`Direct prize info fetch failed for ${drawNum}; trying history fallback`, err);
    }

    const history = typedExtractOfficialResultList(await typedHistoryService.refreshHistory());
    const fallback = (history as Array<{ lotteryDrawNum?: string; poolBalanceAfterdraw?: string }>)
      .find(result => result.lotteryDrawNum === drawNum);

    if (fallback?.poolBalanceAfterdraw) {
      return res.json({ drawNum, poolBalanceAfterdraw: fallback.poolBalanceAfterdraw });
    }

    res.status(directError?.status || 502).json({ error: directError?.message || 'Prize info unavailable' });
  });

  app.post('/api/ai/generate', async (req, res) => {
    try {
      const { mode, pkg, results } = req.body || {};
      if ((mode !== 'stats' && mode !== 'iching') || !pkg || !Array.isArray(results)) {
        return res.status(400).json({ error: 'Invalid generation request' });
      }

      const activeResults = mode === 'stats'
        ? typedExtractOfficialResultList(await typedHistoryService.refreshHistory({ existingResults: results, force: true }))
        : results;
      if (mode === 'stats' && localStore.enabled) {
        await localStore.upsertOfficialDraws(activeResults as LottoResult[]);
      }
      const generationHistory = mode === 'stats' && localStore.enabled
        ? await localStore.listOfficialDraws(1000)
        : activeResults;
      const recentDraws = localStore.enabled
        ? await localStore.recentGenerationDraws(pkg.id, 20)
        : [];
      const generated = await generateAiDraws({
        mode,
        pkg,
        results: generationHistory as any,
        recentDraws,
      });
      if (localStore.enabled) {
        await localStore.insertGeneration({
          packageId: pkg.id,
          mode,
          strategyVersion: generated.strategyVersion || null,
          source: generated.source,
          sourceDetail: generated.strategyVersion || null,
          historyCutoffDrawNum: (generationHistory as LottoResult[])[0]?.lotteryDrawNum || null,
          historySampleSize: (generationHistory as LottoResult[]).length,
          draws: generated.draws,
          diagnostics: generated.postProcess as unknown as Record<string, unknown>,
        });
      }
      res.json({
        ...generated,
        ...(mode === 'stats' ? { historyResults: generationHistory } : {}),
      });
    } catch (err: any) {
      const status = err.message === 'Server AI key is not configured' ? 503 : 500;
      res.status(status).json({ error: err.message });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
