import type { GbAutoreplyResult, GbClientSettings } from './types';

import { parseAutoreplyResults, parseClientSettings } from './parsers';

const KEY_PREFIX = 'gb:';
const JWT_KEY = `${KEY_PREFIX}jwt`;
const DEVICE_ID_KEY = `${KEY_PREFIX}device_id`;
const SETTINGS_KEY = `${KEY_PREFIX}settings`;
const REPORTS_KEY = `${KEY_PREFIX}reports`;

type StoredJwt = {
  userId: string;
  token: string;
};

type StoredSettings = {
  userId: string;
  settings: GbClientSettings;
};

type StoredReports = {
  userId: string;
  reports: GbAutoreplyResult[];
};

// The token belongs to one Telegram account and never survives a switch to another one in this browser
export function getJwt(currentUserId: string) {
  const stored = readJson<Partial<StoredJwt>>(JWT_KEY);
  if (!stored) return undefined;

  if (stored.userId !== currentUserId || typeof stored.token !== 'string' || !stored.token) {
    clearJwt();
    return undefined;
  }

  return stored.token;
}

export function setJwt(userId: string, token: string) {
  writeJson(JWT_KEY, { userId, token } satisfies StoredJwt);
}

export function clearJwt() {
  localStorage.removeItem(JWT_KEY);
}

export function getDeviceId() {
  const stored = localStorage.getItem(DEVICE_ID_KEY);
  if (stored) return stored;

  const deviceId = crypto.randomUUID();
  localStorage.setItem(DEVICE_ID_KEY, deviceId);
  return deviceId;
}

export function getCachedSettings(currentUserId: string) {
  const stored = readJson<Partial<StoredSettings>>(SETTINGS_KEY);
  if (!stored) return undefined;

  const settings = stored.userId === currentUserId ? parseClientSettings(stored.settings) : undefined;
  if (!settings) {
    localStorage.removeItem(SETTINGS_KEY);
  }

  return settings;
}

export function setCachedSettings(userId: string, settings: GbClientSettings) {
  writeJson(SETTINGS_KEY, { userId, settings } satisfies StoredSettings);
}

// Reports the server has not confirmed yet. They outlive a reload: the server answers a repeated one the same.
export function getPendingReports(currentUserId: string) {
  const stored = readJson<Partial<StoredReports>>(REPORTS_KEY);
  if (!stored) return [];

  const reports = stored.userId === currentUserId ? parseAutoreplyResults(stored.reports) : undefined;
  if (!reports) {
    localStorage.removeItem(REPORTS_KEY);
  }

  return reports || [];
}

export function setPendingReports(userId: string, reports: GbAutoreplyResult[]) {
  if (!reports.length) {
    localStorage.removeItem(REPORTS_KEY);
    return;
  }

  writeJson(REPORTS_KEY, { userId, reports } satisfies StoredReports);
}

// Tells when another tab of this browser has replaced the token or the copy of the settings
export function addSharedStorageListener(listener: NoneToVoidFunction) {
  window.addEventListener('storage', ({ key }) => {
    if (key === JWT_KEY || key === SETTINGS_KEY) listener();
  });
}

function readJson<T extends object>(key: string) {
  const raw = localStorage.getItem(key);
  if (!raw) return undefined;

  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value ? value as T : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}
