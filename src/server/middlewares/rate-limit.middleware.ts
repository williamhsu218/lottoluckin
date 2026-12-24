import type { NextFunction, Request, Response } from 'express';

export const DEFAULT_LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const DEFAULT_MAX_LOGIN_FAILURES = 5;

export type LoginAttempt = {
  failures: number;
  windowStartedAt: number;
  blockedUntil: number;
};

export type LoginRateLimiterOptions = {
  windowMs?: number;
  maxFailures?: number;
  now?: () => number;
};

export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createLoginRateLimiter(options: LoginRateLimiterOptions = {}) {
  const windowMs = options.windowMs ?? DEFAULT_LOGIN_WINDOW_MS;
  const maxFailures = options.maxFailures ?? DEFAULT_MAX_LOGIN_FAILURES;
  const now = options.now ?? (() => Date.now());
  const attempts = new Map<string, LoginAttempt>();

  function isBlocked(key: string): boolean {
    const attempt = attempts.get(key);
    if (!attempt) return false;
    return attempt.blockedUntil > now();
  }

  function recordFailure(key: string): void {
    const currentTime = now();
    const attempt = attempts.get(key);
    const withinWindow = attempt && (currentTime - attempt.windowStartedAt < windowMs);
    const failures = withinWindow ? attempt.failures + 1 : 1;

    attempts.set(key, {
      failures,
      windowStartedAt: withinWindow ? attempt.windowStartedAt : currentTime,
      blockedUntil: failures >= maxFailures ? currentTime + windowMs : 0,
    });
  }

  function recordSuccess(key: string): void {
    attempts.delete(key);
  }

  function middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const key = getClientIp(req);
      if (isBlocked(key)) {
        return res.status(429).json({ error: '登录失败次数过多，请稍后再试' });
      }
      next();
    };
  }

  return {
    isBlocked,
    recordFailure,
    recordSuccess,
    middleware,
    getAttempts: () => attempts,
  };
}

export type LoginRateLimiter = ReturnType<typeof createLoginRateLimiter>;
