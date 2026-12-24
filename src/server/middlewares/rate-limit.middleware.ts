import type { NextFunction, Request, Response } from 'express';

export const DEFAULT_LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const DEFAULT_MAX_LOGIN_FAILURES = 5;
export const DEFAULT_MAX_ENTRIES = 10_000;
export const DEFAULT_GENERATION_WINDOW_MS = 60 * 1000;
export const DEFAULT_MAX_GENERATION_REQUESTS = 30;

export type LoginAttempt = {
  failures: number;
  windowStartedAt: number;
  blockedUntil: number;
};

export type LoginRateLimiterOptions = {
  windowMs?: number;
  maxFailures?: number;
  maxEntries?: number;
  now?: () => number;
};

export type RequestRateLimiterOptions = {
  windowMs?: number;
  maxRequests?: number;
  maxEntries?: number;
  errorMessage?: string;
  now?: () => number;
};

/** Extract the client IP address from an Express request, falling back to 'unknown'. */
export function getClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function sweepExpiredEntries<V>(map: Map<string, V>, isExpired: (value: V) => boolean): void {
  for (const [key, value] of map) {
    if (isExpired(value)) {
      map.delete(key);
    }
  }
}

function pruneMapCap<V>(map: Map<string, V>, maxEntries: number): void {
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

/** Create a bounded, TTL-evicting rate limiter for failed admin login attempts. */
export function createLoginRateLimiter(options: LoginRateLimiterOptions = {}) {
  const windowMs = options.windowMs ?? DEFAULT_LOGIN_WINDOW_MS;
  const maxFailures = options.maxFailures ?? DEFAULT_MAX_LOGIN_FAILURES;
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const now = options.now ?? (() => Date.now());
  const attempts = new Map<string, LoginAttempt>();

  function isExpired(attempt: LoginAttempt, currentTime: number): boolean {
    return attempt.blockedUntil <= currentTime && currentTime - attempt.windowStartedAt >= windowMs;
  }

  function isBlocked(key: string): boolean {
    const currentTime = now();
    const attempt = attempts.get(key);
    if (!attempt) return false;
    if (isExpired(attempt, currentTime)) {
      attempts.delete(key);
      return false;
    }
    return attempt.blockedUntil > currentTime;
  }

  function recordFailure(key: string): void {
    const currentTime = now();
    if (attempts.size >= maxEntries) {
      sweepExpiredEntries(attempts, attempt => isExpired(attempt, currentTime));
    }
    const existing = attempts.get(key);
    const activeAttempt =
      existing && currentTime - existing.windowStartedAt < windowMs ? existing : undefined;
    const failures = activeAttempt ? activeAttempt.failures + 1 : 1;
    const preservedBlockedUntil =
      existing && existing.blockedUntil > currentTime ? existing.blockedUntil : 0;

    // Delete before re-inserting so Map iteration order tracks most-recently-updated entries.
    attempts.delete(key);
    attempts.set(key, {
      failures,
      windowStartedAt: activeAttempt ? activeAttempt.windowStartedAt : currentTime,
      blockedUntil: Math.max(preservedBlockedUntil, failures >= maxFailures ? currentTime + windowMs : 0),
    });
    pruneMapCap(attempts, maxEntries);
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

type WindowBucket = {
  count: number;
  resetAt: number;
};

/** Create a bounded fixed-window request rate limiter with Retry-After headers. */
export function createRequestRateLimiter(options: RequestRateLimiterOptions = {}) {
  const windowMs = options.windowMs ?? DEFAULT_GENERATION_WINDOW_MS;
  const maxRequests = Math.max(1, options.maxRequests ?? DEFAULT_MAX_GENERATION_REQUESTS);
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const errorMessage = options.errorMessage ?? '请求过于频繁，请稍后再试';
  const now = options.now ?? (() => Date.now());
  const buckets = new Map<string, WindowBucket>();

  function check(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const currentTime = now();
    if (buckets.size >= maxEntries) {
      sweepExpiredEntries(buckets, bucket => bucket.resetAt <= currentTime);
    }
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= currentTime) {
      buckets.delete(key);
      buckets.set(key, { count: 1, resetAt: currentTime + windowMs });
      pruneMapCap(buckets, maxEntries);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (existing.count >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - currentTime) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    existing.count += 1;
    buckets.delete(key);
    buckets.set(key, existing);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  function middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const result = check(getClientIp(req));
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        return res.status(429).json({ error: errorMessage });
      }
      next();
    };
  }

  return {
    check,
    middleware,
    size: () => buckets.size,
  };
}

export type RequestRateLimiter = ReturnType<typeof createRequestRateLimiter>;
