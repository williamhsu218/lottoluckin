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

const PREFERENCES_STORAGE_KEY = 'LOTTOLUCK_USER_PREFERENCES';

export function loadStoredPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return DEFAULT_USER_PREFERENCES;
    return { ...DEFAULT_USER_PREFERENCES, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_USER_PREFERENCES;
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
