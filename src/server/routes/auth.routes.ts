import { asyncHandler } from '../http-errors';
import { Router } from 'express';
import { AdminAuthError, type AdminAuthService } from '../admin-auth';
import {
  createClearedSessionCookie,
  createRequireAdminMiddleware,
  createSessionCookie,
  getSessionToken,
} from '../middlewares/auth.middleware';
import { createLoginRateLimiter, getClientIp, type LoginRateLimiter } from '../middlewares/rate-limit.middleware';

export function createAuthRoutes({
  adminAuth,
  rateLimiter = createLoginRateLimiter(),
}: {
  adminAuth: AdminAuthService;
  rateLimiter?: LoginRateLimiter;
}) {
  const router = Router();
  const requireAdmin = createRequireAdminMiddleware(adminAuth);

  router.get('/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = adminAuth.getSession(getSessionToken(req));
    res.json(session
      ? { authenticated: true, username: session.username, mustChangePassword: session.mustChangePassword }
      : { authenticated: false });
  });

  router.post('/login', asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ip = getClientIp(req);
    if (rateLimiter.isBlocked(ip)) {
      return res.status(429).json({ error: '登录失败次数过多，请稍后再试' });
    }

    try {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const login = await adminAuth.login(username, password);
      rateLimiter.recordSuccess(ip);
      res.setHeader('Set-Cookie', createSessionCookie(req, login.token));
      res.json({
        authenticated: true,
        username: login.session.username,
        mustChangePassword: login.session.mustChangePassword,
      });
    } catch (error) {
      if (!(error instanceof AdminAuthError)) throw error;
      rateLimiter.recordFailure(ip);
      res.status(401).json({ error: '用户名或密码错误' });
    }
  }));

  router.post('/logout', asyncHandler(async (req, res) => {
    await adminAuth.logout(getSessionToken(req));
    res.setHeader('Set-Cookie', createClearedSessionCookie(req));
    res.json({ success: true });
  }));

  router.post('/change-password', requireAdmin(true), asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      const changed = await adminAuth.changePassword(getSessionToken(req), currentPassword, newPassword);
      res.setHeader('Set-Cookie', createSessionCookie(req, changed.token));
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
      if (error instanceof AdminAuthError) return res.status(401).json({ error: '登录状态已失效，请重新登录' });
      throw error;
    }
  }));

  return router;
}
