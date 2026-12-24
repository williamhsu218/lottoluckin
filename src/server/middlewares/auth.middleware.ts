import type { NextFunction, Request, Response } from 'express';
import { ADMIN_SESSION_MAX_AGE_SECONDS, type AdminAuthService } from '../admin-auth';

export const SESSION_COOKIE = 'lottoluck_admin_session';

export function readCookies(header: string | undefined): Record<string, string> {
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

export function getSessionToken(req: Request): string | undefined {
  return readCookies(req.headers.cookie)[SESSION_COOKIE];
}

export function createSessionCookie(req: Request, token: string): string {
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

export function createClearedSessionCookie(req: Request): string {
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

export function createRequireAdminMiddleware(adminAuth: AdminAuthService) {
  return (allowPasswordChange: boolean = false) => (req: Request, res: Response, next: NextFunction) => {
    const session = adminAuth.getSession(getSessionToken(req));
    if (!session) return res.status(401).json({ error: '请先登录管理员账号' });
    if (session.mustChangePassword && !allowPasswordChange) {
      return res.status(403).json({ error: '请先修改默认管理员密码', code: 'PASSWORD_CHANGE_REQUIRED' });
    }
    res.locals.adminSession = session;
    next();
  };
}
