import type { GbAutoreplyResult, GbClientSettings } from './types';

import { parseAutoreplyResults, parseClientSettings } from './parsers';

const KEY_PREFIX = 'gb:';
const JWT_KEY = `${KEY_PREFIX}jwt`;
const DEVICE_ID_KEY = `${KEY_PREFIX}device_id`;
const SETTINGS_KEY = `${KEY_PREFIX}settings`;
const REPORTS_KEY = `${KEY_PREFIX}reports`;
const FOLDER_KEY = `${KEY_PREFIX}folder`;

// What every tab needs to show the folder of the answers. The tab of the service writes it, the rest read it.
export type GbFolderView = {
  // The id Telegram knows the folder by, when there is one
  folderId?: number;
  // The dialogs of the folder that the folder of Telegram does not name
  extraChatIds: string[];
};

type StoredFolderView = GbFolderView & {
  userId: string;
};

const folderViewListeners = new Set<NoneToVoidFunction>();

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
  // The seller's switch of the folder is a part of the settings
  notifyFolderViewListeners();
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

export function getCachedFolderView(currentUserId: string): GbFolderView | undefined {
  const stored = readJson<Partial<StoredFolderView>>(FOLDER_KEY);
  if (!stored) return undefined;

  const { userId, folderId, extraChatIds } = stored;
  const isValid = userId === currentUserId
    && (folderId === undefined || typeof folderId === 'number')
    && Array.isArray(extraChatIds) && extraChatIds.every((id) => typeof id === 'string');
  if (!isValid) {
    localStorage.removeItem(FOLDER_KEY);
    return undefined;
  }

  return { folderId, extraChatIds };
}

export function setCachedFolderView(userId: string, view: GbFolderView) {
  writeJson(FOLDER_KEY, { userId, ...view } satisfies StoredFolderView);
  notifyFolderViewListeners();
}

// Tells when another tab of this browser has replaced the token or the copy of the settings
export function addSharedStorageListener(listener: NoneToVoidFunction) {
  window.addEventListener('storage', ({ key }) => {
    if (key === JWT_KEY || key === SETTINGS_KEY) listener();
  });
}

// Tells when what the folder of the answers looks like has been written anew: its dialogs, or the seller's
// switch. The browser reports a write to every tab but the one that made it, so that tab is told from here.
export function addFolderViewStorageListener(listener: NoneToVoidFunction) {
  if (!folderViewListeners.size) {
    window.addEventListener('storage', ({ key }) => {
      if (key === FOLDER_KEY || key === SETTINGS_KEY) notifyFolderViewListeners();
    });
  }

  folderViewListeners.add(listener);
}

// Tells when another tab of this browser has written the dialogs of the folder of the answers: the seller
// has changed the folder by hand there
export function addFolderViewRemoteListener(listener: NoneToVoidFunction) {
  window.addEventListener('storage', ({ key }) => {
    if (key === FOLDER_KEY) listener();
  });
}

function notifyFolderViewListeners() {
  folderViewListeners.forEach((listener) => listener());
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
