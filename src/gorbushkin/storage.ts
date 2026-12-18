import type { GbAutoreplyResult, GbClientConfig, GbClientSettings } from './types';

import { parseAutoreplyResults, parseClientConfig, parseClientSettings } from './parsers';

const KEY_PREFIX = 'gb:';
const JWT_KEY = `${KEY_PREFIX}jwt`;
const DEVICE_ID_KEY = `${KEY_PREFIX}device_id`;
const SETTINGS_KEY = `${KEY_PREFIX}settings`;
const CONFIG_KEY = `${KEY_PREFIX}config`;
const CLOCK_KEY = `${KEY_PREFIX}clock`;
const REPORTS_KEY = `${KEY_PREFIX}reports`;
const FOLDER_KEY = `${KEY_PREFIX}folder`;
const ANSWERED_KEY = `${KEY_PREFIX}answered`;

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

type StoredConfig = {
  userId: string;
  config: GbClientConfig;
};

type StoredClock = {
  offsetMs: number;
};

type StoredReports = {
  userId: string;
  reports: GbAutoreplyResult[];
};

// A request the client has answered, kept for the mark its notification gets (`marks.ts`)
export type GbAnsweredRequest = {
  notificationId: number;
  authorLink: string;
  messageLink: string;
  // The request as its author wrote it. Kept only for a request without a link of its own, which is told
  // from the author's other requests by the text.
  sourceText?: string;
  // The message of the bot the answer was claimed by, when there was one
  botChatId?: string;
  botMessageId?: number;
  // Device clock in milliseconds: when the answer was taken, and when it had gone
  claimedAt: number;
  answeredAt: number;
  // A notification of the request bears the mark
  isMarked?: boolean;
  // The journal was told that the mark could not be put
  isGivenUp?: boolean;
};

type StoredAnswered = {
  userId: string;
  requests: GbAnsweredRequest[];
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

// What the server allowed this account when it was asked last. Kept for the line of the bar alone, which
// says it while the answer of the server is on its way after a reload; nothing acts on it.
export function getCachedConfig(currentUserId: string) {
  const stored = readJson<Partial<StoredConfig>>(CONFIG_KEY);
  if (!stored) return undefined;

  const config = stored.userId === currentUserId ? parseClientConfig(stored.config) : undefined;
  if (!config) {
    localStorage.removeItem(CONFIG_KEY);
  }

  return config;
}

// The clock of the server is of the moment it answered, so it is left out of what is kept
export function setCachedConfig(userId: string, { server_time: serverTime, ...config }: GbClientConfig) {
  writeJson(CONFIG_KEY, { userId, config } satisfies StoredConfig);
}

// How far the clock of the server is ahead of the clock of this device, in milliseconds. It is of the
// device and not of an account.
export function getCachedClockOffset() {
  const offsetMs = readJson<Partial<StoredClock>>(CLOCK_KEY)?.offsetMs;

  return typeof offsetMs === 'number' && Number.isFinite(offsetMs) ? offsetMs : undefined;
}

export function setCachedClockOffset(offsetMs: number | undefined) {
  if (offsetMs === undefined) {
    localStorage.removeItem(CLOCK_KEY);
    return;
  }

  writeJson(CLOCK_KEY, { offsetMs } satisfies StoredClock);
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

// The requests answered lately. They outlive a reload: a mark that could not be put is tried again, and a
// notification that comes later gets it too.
export function getAnsweredRequests(currentUserId: string) {
  const stored = readJson<Partial<StoredAnswered>>(ANSWERED_KEY);
  if (!stored) return [];

  const isValid = stored.userId === currentUserId
    && Array.isArray(stored.requests) && stored.requests.every(isAnsweredRequest);
  if (!isValid) {
    localStorage.removeItem(ANSWERED_KEY);
    return [];
  }

  return stored.requests as GbAnsweredRequest[];
}

export function setAnsweredRequests(userId: string, requests: GbAnsweredRequest[]) {
  if (!requests.length) {
    localStorage.removeItem(ANSWERED_KEY);
    return;
  }

  try {
    writeJson(ANSWERED_KEY, { userId, requests } satisfies StoredAnswered);
  } catch {
    // A storage that is full keeps no marks to try again: the answers themselves do not depend on it
  }
}

function isAnsweredRequest(value: unknown): value is GbAnsweredRequest {
  if (typeof value !== 'object' || !value) return false;

  const {
    notificationId, authorLink, messageLink, claimedAt, answeredAt,
  } = value as Partial<GbAnsweredRequest>;

  return typeof notificationId === 'number' && typeof authorLink === 'string' && typeof messageLink === 'string'
    && typeof claimedAt === 'number' && typeof answeredAt === 'number';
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
