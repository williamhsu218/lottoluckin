import { describe, expect, it } from 'vitest';
import { createLoginRateLimiter } from './rate-limit.middleware';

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
