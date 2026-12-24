import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_USER_PREFERENCES,
  hasStoredPreferences,
  loadStoredPreferences,
  sanitizeUserPreferences,
  validateUserPreferences,
} from './user-preferences';

describe('user preferences validation and sanitization', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('accepts valid preferences including backtestDefaultYears = 0 for all history', () => {
    const valid = {
      defaultPackageId: 'p_66',
      defaultGenMode: 'iching' as const,
      showMetricsBadge: false,
      copyFormatDetail: true,
      backtestDefaultYears: 0,
      backtestMajorPrizeThreshold: 3,
      backtestDefaultAdditional: true,
      backtestPageSize: 20,
    };
    expect(validateUserPreferences(valid)).toEqual(valid);
  });

  it('rejects invalid package ids, modes, booleans, or out-of-range numeric values', () => {
    expect(() => validateUserPreferences(null)).toThrow();
    expect(() => validateUserPreferences([])).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, defaultPackageId: 'p_999' })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, defaultGenMode: 'ai' })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, showMetricsBadge: 'yes' })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, copyFormatDetail: 1 })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, backtestDefaultAdditional: null })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, backtestDefaultYears: -1 })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, backtestDefaultYears: 21 })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, backtestDefaultYears: 1.5 })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, backtestMajorPrizeThreshold: 0 })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, backtestMajorPrizeThreshold: 8 })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, backtestPageSize: 2 })).toThrow();
    expect(() => validateUserPreferences({ ...DEFAULT_USER_PREFERENCES, backtestPageSize: 101 })).toThrow();
  });

  it('sanitizes partial or corrupted stored preferences back to safe defaults', () => {
    expect(sanitizeUserPreferences({ defaultPackageId: 'p_36', defaultGenMode: 'bad', backtestPageSize: 999 })).toEqual({
      ...DEFAULT_USER_PREFERENCES,
      defaultPackageId: 'p_36',
    });
    expect(sanitizeUserPreferences(null)).toEqual(DEFAULT_USER_PREFERENCES);
    expect(sanitizeUserPreferences(['bad'])).toEqual(DEFAULT_USER_PREFERENCES);
  });

  it('detects whether preferences exist in localStorage and sanitizes loaded values', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    });

    expect(hasStoredPreferences()).toBe(false);
    store.set('LOTTOLUCK_USER_PREFERENCES', JSON.stringify({ defaultPackageId: 'p_36', backtestPageSize: 999 }));
    expect(hasStoredPreferences()).toBe(true);
    expect(loadStoredPreferences()).toEqual({
      ...DEFAULT_USER_PREFERENCES,
      defaultPackageId: 'p_36',
    });

    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('storage disabled'); },
    });
    expect(hasStoredPreferences()).toBe(false);
  });
});
