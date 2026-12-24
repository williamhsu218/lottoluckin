import { PACKAGES, type GenMode } from './lottery';

export interface UserPreferences {
  defaultPackageId: string;
  defaultGenMode: GenMode;
  showMetricsBadge: boolean;
  copyFormatDetail: boolean;
  backtestDefaultYears: number;
  backtestMajorPrizeThreshold: number;
  backtestDefaultAdditional: boolean;
  backtestPageSize: number;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  defaultPackageId: 'p_18',
  defaultGenMode: 'stats',
  showMetricsBadge: true,
  copyFormatDetail: true,
  backtestDefaultYears: 3,
  backtestMajorPrizeThreshold: 2,
  backtestDefaultAdditional: false,
  backtestPageSize: 10,
};

const VALID_PACKAGE_IDS = new Set(PACKAGES.map(pkg => pkg.id));
const VALID_GEN_MODES = new Set<GenMode>(['random', 'stats', 'iching']);
const PREFERENCES_STORAGE_KEY = 'LOTTOLUCK_USER_PREFERENCES';

export function validateUserPreferences(input: unknown): UserPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('偏好设置格式无效');
  }
  const raw = input as Record<string, unknown>;
  if (typeof raw.defaultPackageId !== 'string' || !VALID_PACKAGE_IDS.has(raw.defaultPackageId)) {
    throw new Error('默认套票类型无效');
  }
  if (typeof raw.defaultGenMode !== 'string' || !VALID_GEN_MODES.has(raw.defaultGenMode as GenMode)) {
    throw new Error('默认推演模式无效');
  }
  if (
    typeof raw.showMetricsBadge !== 'boolean' ||
    typeof raw.copyFormatDetail !== 'boolean' ||
    typeof raw.backtestDefaultAdditional !== 'boolean'
  ) {
    throw new Error('开关偏好必须为布尔值');
  }
  if (!Number.isInteger(raw.backtestDefaultYears) || (raw.backtestDefaultYears as number) < 0 || (raw.backtestDefaultYears as number) > 20) {
    throw new Error('默认回测年份范围无效');
  }
  if (!Number.isInteger(raw.backtestMajorPrizeThreshold) || (raw.backtestMajorPrizeThreshold as number) < 1 || (raw.backtestMajorPrizeThreshold as number) > 7) {
    throw new Error('大奖阈值范围无效');
  }
  if (!Number.isInteger(raw.backtestPageSize) || (raw.backtestPageSize as number) < 5 || (raw.backtestPageSize as number) > 100) {
    throw new Error('回测分页大小范围无效');
  }
  return {
    defaultPackageId: raw.defaultPackageId,
    defaultGenMode: raw.defaultGenMode as GenMode,
    showMetricsBadge: raw.showMetricsBadge,
    copyFormatDetail: raw.copyFormatDetail,
    backtestDefaultYears: raw.backtestDefaultYears as number,
    backtestMajorPrizeThreshold: raw.backtestMajorPrizeThreshold as number,
    backtestDefaultAdditional: raw.backtestDefaultAdditional,
    backtestPageSize: raw.backtestPageSize as number,
  };
}

export function sanitizeUserPreferences(input: unknown): UserPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ...DEFAULT_USER_PREFERENCES };
  }
  const raw = input as Record<string, unknown>;
  return {
    defaultPackageId: typeof raw.defaultPackageId === 'string' && VALID_PACKAGE_IDS.has(raw.defaultPackageId)
      ? raw.defaultPackageId
      : DEFAULT_USER_PREFERENCES.defaultPackageId,
    defaultGenMode: typeof raw.defaultGenMode === 'string' && VALID_GEN_MODES.has(raw.defaultGenMode as GenMode)
      ? raw.defaultGenMode as GenMode
      : DEFAULT_USER_PREFERENCES.defaultGenMode,
    showMetricsBadge: typeof raw.showMetricsBadge === 'boolean'
      ? raw.showMetricsBadge
      : DEFAULT_USER_PREFERENCES.showMetricsBadge,
    copyFormatDetail: typeof raw.copyFormatDetail === 'boolean'
      ? raw.copyFormatDetail
      : DEFAULT_USER_PREFERENCES.copyFormatDetail,
    backtestDefaultYears: Number.isInteger(raw.backtestDefaultYears) && (raw.backtestDefaultYears as number) >= 0 && (raw.backtestDefaultYears as number) <= 20
      ? raw.backtestDefaultYears as number
      : DEFAULT_USER_PREFERENCES.backtestDefaultYears,
    backtestMajorPrizeThreshold: Number.isInteger(raw.backtestMajorPrizeThreshold) && (raw.backtestMajorPrizeThreshold as number) >= 1 && (raw.backtestMajorPrizeThreshold as number) <= 7
      ? raw.backtestMajorPrizeThreshold as number
      : DEFAULT_USER_PREFERENCES.backtestMajorPrizeThreshold,
    backtestDefaultAdditional: typeof raw.backtestDefaultAdditional === 'boolean'
      ? raw.backtestDefaultAdditional
      : DEFAULT_USER_PREFERENCES.backtestDefaultAdditional,
    backtestPageSize: Number.isInteger(raw.backtestPageSize) && (raw.backtestPageSize as number) >= 5 && (raw.backtestPageSize as number) <= 100
      ? raw.backtestPageSize as number
      : DEFAULT_USER_PREFERENCES.backtestPageSize,
  };
}

export function hasStoredPreferences(): boolean {
  try {
    return localStorage.getItem(PREFERENCES_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadStoredPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_USER_PREFERENCES };
    return sanitizeUserPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function saveStoredPreferences(prefs: UserPreferences): boolean {
  try {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch (err) {
    console.error('Failed to save preferences to localStorage', err);
    return false;
  }
}
