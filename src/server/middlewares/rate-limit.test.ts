import { describe, expect, it } from 'vitest';
import { createLoginRateLimiter, createRequestRateLimiter } from './rate-limit.middleware';

describe('login rate limiter middleware', () => {
  it('tracks failures and blocks after max attempts', () => {
    let mockTime = 10000;
    const limiter = createLoginRateLimiter({
      windowMs: 5000,
      maxFailures: 3,
      now: () => mockTime,
    });

    const ip = '127.0.0.1';
    expect(limiter.isBlocked(ip)).toBe(false);

    limiter.recordFailure(ip);
    limiter.recordFailure(ip);
    expect(limiter.isBlocked(ip)).toBe(false);

    limiter.recordFailure(ip);
    expect(limiter.isBlocked(ip)).toBe(true);

    // After window expires, should be unblocked
    mockTime += 5001;
    expect(limiter.isBlocked(ip)).toBe(false);
  });

  it('resets attempts on successful login', () => {
    const limiter = createLoginRateLimiter({
      windowMs: 5000,
      maxFailures: 3,
      now: () => 1000,
    });

    const ip = '192.168.1.100';
    limiter.recordFailure(ip);
    limiter.recordFailure(ip);
    expect(limiter.getAttempts().get(ip)?.failures).toBe(2);

    limiter.recordSuccess(ip);
    expect(limiter.isBlocked(ip)).toBe(false);
    expect(limiter.getAttempts().has(ip)).toBe(false);
  });

  it('isolates attempts across different IP addresses', () => {
    const limiter = createLoginRateLimiter({
      windowMs: 5000,
      maxFailures: 2,
      now: () => 1000,
    });

    limiter.recordFailure('1.1.1.1');
    limiter.recordFailure('1.1.1.1');
    expect(limiter.isBlocked('1.1.1.1')).toBe(true);
    expect(limiter.isBlocked('2.2.2.2')).toBe(false);
  });

  it('middleware returns 429 when IP is blocked', () => {
    const limiter = createLoginRateLimiter({
      maxFailures: 1,
      windowMs: 10000,
      now: () => 1000,
    });

    limiter.recordFailure('10.0.0.1');

    let status = 0;
    let responseBody: any = null;
    let nextCalled = false;

    const req = { ip: '10.0.0.1' } as any;
    const res = {
      status: (s: number) => {
        status = s;
        return {
          json: (b: any) => {
            responseBody = b;
          },
        };
      },
    } as any;
    const next = () => {
      nextCalled = true;
    };

    limiter.middleware()(req, res, next);
    expect(status).toBe(429);
    expect(responseBody).toEqual({ error: '登录失败次数过多，请稍后再试' });
    expect(nextCalled).toBe(false);
  });
});

describe('login rate limiter eviction and cap', () => {
  it('evicts expired login records and enforces maxEntries cap', () => {
    let now = 1_000;
    const limiter = createLoginRateLimiter({ windowMs: 1_000, maxFailures: 5, maxEntries: 3, now: () => now });
    limiter.recordFailure('1.1.1.1');
    limiter.recordFailure('2.2.2.2');
    limiter.recordFailure('3.3.3.3');
    limiter.recordFailure('4.4.4.4');
    expect(limiter.getAttempts().size).toBe(3);
    expect(limiter.getAttempts().has('1.1.1.1')).toBe(false);

    now += 2_000;
    expect(limiter.isBlocked('2.2.2.2')).toBe(false);
    expect(limiter.getAttempts().has('2.2.2.2')).toBe(false);
  });

  it('preserves active lockout when a failure arrives past windowStartedAt + windowMs', () => {
    let now = 1_000;
    const limiter = createLoginRateLimiter({
      windowMs: 5_000,
      maxFailures: 2,
      now: () => now,
    });

    const ip = '10.0.0.9';
    limiter.recordFailure(ip); // windowStartedAt = 1_000, failures = 1
    now = 4_000;
    limiter.recordFailure(ip); // failures = 2, blockedUntil = 9_000
    expect(limiter.isBlocked(ip)).toBe(true);

    // Past windowStartedAt + windowMs (6_000 >= 1_000 + 5_000) while still blocked (9_000 > 6_000)
    now = 6_000;
    limiter.recordFailure(ip);
    expect(limiter.isBlocked(ip)).toBe(true);
    expect(limiter.getAttempts().get(ip)?.blockedUntil).toBe(9_000);

    // Lockout still expires at the original deadline
    now = 9_001;
    expect(limiter.isBlocked(ip)).toBe(false);
  });
});

describe('request rate limiter middleware', () => {
  it('allows requests up to maxRequests, returns 429 with Retry-After when exceeded, and resets after window', () => {
    let now = 10_000;
    const limiter = createRequestRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      maxEntries: 2,
      errorMessage: '请求过于频繁',
      now: () => now,
    });

    const invoke = (ip: string) => {
      let status = 200;
      let body: unknown = null;
      const headers: Record<string, string> = {};
      let nextCalled = false;
      const req = { ip, socket: { remoteAddress: ip } } as any;
      const res = {
        setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = String(v); },
        status: (s: number) => { status = s; return { json: (b: unknown) => { body = b; } }; },
      } as any;
      limiter.middleware()(req, res, () => { nextCalled = true; });
      return { status, body, headers, nextCalled };
    };

    expect(invoke('10.0.0.1').nextCalled).toBe(true);
    expect(invoke('10.0.0.1').nextCalled).toBe(true);
    const blocked = invoke('10.0.0.1');
    expect(blocked.nextCalled).toBe(false);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: '请求过于频繁' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(59);

    // Different IP & cap enforcement
    expect(invoke('10.0.0.2').nextCalled).toBe(true);
    expect(invoke('10.0.0.3').nextCalled).toBe(true);
    expect(limiter.size()).toBe(2);

    now += 60_001;
    expect(invoke('10.0.0.3').nextCalled).toBe(true);
  });
});
