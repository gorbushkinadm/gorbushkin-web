import type { GbClientConfig, GbClientSettings, GbKeptReport } from './types';

import { parseAutoreplyResults, parseClientConfig, parseClientSettings } from './parsers';

// What the module keeps in the browser.
//
// One browser holds several accounts of Telegram, each in tabs of its own, and each of them has a binding
// to the bot, settings and a folder of the answers of its own. So whatever belongs to an account is kept
// under a key that names it (`gb:jwt:<id>`): a tab of one account neither reads nor drops what another
// one keeps. What belongs to the device or to the tab has a key without an id.
//
// The builds before this kept one account per browser, under keys without an id (`gb:jwt`). A value of
// those is copied to the key of the account when it is that account's, once, and is left where it was:
// a tab of an older build that is still open goes on reading it.

const KEY_PREFIX = 'gb:';
const DEVICE_ID_KEY = `${KEY_PREFIX}device_id`;
const CLOCK_KEY = `${KEY_PREFIX}clock`;
const ACCOUNT_KEY_RE = /^gb:([a-z]+):(-?\d+)$/;
// How many answers of @SpamBot the server has been told are remembered
const TOLD_SPAM_REPLY_LIMIT = 5;

type AccountKind = 'jwt' | 'settings' | 'config' | 'reports' | 'folder' | 'answered' | 'spam' | 'migrated';

// What the older builds kept, under `gb:<kind>`
const LEGACY_KINDS: AccountKind[] = ['jwt', 'settings', 'config', 'reports', 'folder', 'answered'];
const ACCOUNT_KINDS: AccountKind[] = [...LEGACY_KINDS, 'spam', 'migrated'];

// Told with the account whose value has changed, or with none when every account has lost what it kept
export type GbStorageListener = (userId?: string) => void;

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

type StoredJwt = {
  userId: string;
  // Absent from the record of an account that had a token and lost it: the server refused it. Such an
  // account is bound again by the client itself (`autoBinding.ts`), which one that was never bound is not.
  token?: string;
  // Device clock in milliseconds: when the server gave the token. Absent from a token an older build kept.
  issuedAt?: number;
  // The token came by a link of `/login`. Such a one is the site's and lasts a month, where the client's
  // own lasts half a year: the client asks for one of its own in its place at once (`session.ts`).
  isOfLink?: true;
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
  reports: GbKeptReport[];
};

type StoredSpam = {
  userId: string;
  // The messages of @SpamBot the server has been told of, the newest last
  toldReplyIds: number[];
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

const jwtListeners = new Set<GbStorageListener>();
const folderViewListeners = new Set<GbStorageListener>();
// The accounts whose values of the older builds this tab has looked at
const migratedUserIds = new Set<string>();

let isListeningToJwt = false;
let isListeningToFolderView = false;

export function getJwt(userId: string) {
  const token = readAccountJson<Partial<StoredJwt>>('jwt', userId)?.token;

  return typeof token === 'string' && token ? token : undefined;
}

// When the token was given, by the clock of the device; nothing for a token that came without the time
export function getJwtIssuedAt(userId: string) {
  const stored = readAccountJson<Partial<StoredJwt>>('jwt', userId);
  if (typeof stored?.token !== 'string' || !stored.token) return undefined;

  return typeof stored.issuedAt === 'number' && Number.isFinite(stored.issuedAt) ? stored.issuedAt : undefined;
}

// Whether the account had a token that the server has refused since, and has none now
export function getIsJwtLost(userId: string) {
  const stored = readAccountJson<Partial<StoredJwt>>('jwt', userId);

  return Boolean(stored) && !getJwt(userId);
}

// Whether the token is the one a link of `/login` has given, and no token of the client's has replaced
// it. A token that is refused takes the word with it (`clearJwt`).
export function getIsJwtOfLink(userId: string) {
  return readAccountJson<Partial<StoredJwt>>('jwt', userId)?.isOfLink === true;
}

export function setJwt(userId: string, token: string, isOfLink = false) {
  writeAccountJson('jwt', userId, {
    userId, token, issuedAt: Date.now(), ...(isOfLink && { isOfLink: true as const }),
  } satisfies StoredJwt);
  notify(jwtListeners, userId);
}

// The server has refused the token. What stays says that the account was bound: the tab of the service,
// this one or another, reads it and binds the account again.
export function clearJwt(userId: string) {
  writeAccountJson('jwt', userId, { userId } satisfies StoredJwt);
  notify(jwtListeners, userId);
}

// The server serves the account no more: it was deleted on the site. Nothing is left of the token, as
// after a sign-out. What `clearJwt` leaves says "bound, and lost", and the tab of the service would bind
// the account again by itself: that is how a deleted account came back without its owner.
export function removeJwt(userId: string) {
  removeAccountValue('jwt', userId);
  notify(jwtListeners, userId);
}

// Tells when the token of an account has been received, refused or taken away, in this tab or in another
export function addJwtListener(listener: GbStorageListener) {
  if (!isListeningToJwt) {
    isListeningToJwt = true;
    listenToStorage(['jwt'], (userId) => notify(jwtListeners, userId));
  }

  jwtListeners.add(listener);

  return () => {
    jwtListeners.delete(listener);
  };
}

export function getDeviceId() {
  const stored = localStorage.getItem(DEVICE_ID_KEY);
  if (stored) return stored;

  const deviceId = crypto.randomUUID();
  localStorage.setItem(DEVICE_ID_KEY, deviceId);
  return deviceId;
}

export function getCachedSettings(userId: string) {
  const stored = readAccountJson<Partial<StoredSettings>>('settings', userId);
  if (!stored) return undefined;

  const settings = parseClientSettings(stored.settings);
  if (!settings) removeAccountValue('settings', userId);

  return settings;
}

export function setCachedSettings(userId: string, settings: GbClientSettings) {
  writeAccountJson('settings', userId, { userId, settings } satisfies StoredSettings);
  // The seller's switch of the folder is a part of the settings
  notify(folderViewListeners, userId);
}

// What the server allowed this account when it was asked last. Kept for the line of the bar alone, which
// says it while the answer of the server is on its way after a reload; nothing acts on it.
export function getCachedConfig(userId: string) {
  const stored = readAccountJson<Partial<StoredConfig>>('config', userId);
  if (!stored) return undefined;

  const config = parseClientConfig(stored.config);
  if (!config) removeAccountValue('config', userId);

  return config;
}

// The clock of the server is of the moment it answered, so it is left out of what is kept
export function setCachedConfig(userId: string, { server_time: serverTime, ...config }: GbClientConfig) {
  writeAccountJson('config', userId, { userId, config } satisfies StoredConfig);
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
export function getPendingReports(userId: string) {
  const stored = readAccountJson<Partial<StoredReports>>('reports', userId);
  if (!stored) return [];

  const reports = parseAutoreplyResults(stored.reports);
  if (!reports) removeAccountValue('reports', userId);

  return reports || [];
}

export function setPendingReports(userId: string, reports: GbKeptReport[]) {
  if (!reports.length) {
    removeAccountValue('reports', userId);
    return;
  }

  writeAccountJson('reports', userId, { userId, reports } satisfies StoredReports);
}

// The requests answered lately. They outlive a reload: a mark that could not be put is tried again, and a
// notification that comes later gets it too.
export function getAnsweredRequests(userId: string) {
  const stored = readAccountJson<Partial<StoredAnswered>>('answered', userId);
  if (!stored) return [];

  const isValid = Array.isArray(stored.requests) && stored.requests.every(isAnsweredRequest);
  if (!isValid) {
    removeAccountValue('answered', userId);
    return [];
  }

  return stored.requests as GbAnsweredRequest[];
}

export function setAnsweredRequests(userId: string, requests: GbAnsweredRequest[]) {
  if (!requests.length) {
    removeAccountValue('answered', userId);
    return;
  }

  try {
    writeAccountJson('answered', userId, { userId, requests } satisfies StoredAnswered);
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

// The answers of @SpamBot the server has been told of. One of them read once more would be taken for a
// new word of the bot, so they outlive a reload: an answer stays fresh for two minutes, and a tab that
// takes the service over within them must not read it again.
export function getToldSpamReplyIds(userId: string) {
  const ids = readAccountJson<Partial<StoredSpam>>('spam', userId)?.toldReplyIds;

  return Array.isArray(ids) ? ids.filter((id): id is number => Number.isSafeInteger(id)) : [];
}

export function addToldSpamReplyId(userId: string, replyId: number) {
  const ids = getToldSpamReplyIds(userId).filter((id) => id !== replyId);

  try {
    writeAccountJson('spam', userId, {
      userId, toldReplyIds: [...ids, replyId].slice(-TOLD_SPAM_REPLY_LIMIT),
    } satisfies StoredSpam);
  } catch {
    // A storage that is full: the answer is remembered for as long as the tab lives
  }
}

export function getCachedFolderView(userId: string): GbFolderView | undefined {
  const stored = readAccountJson<Partial<StoredFolderView>>('folder', userId);
  if (!stored) return undefined;

  const { folderId, extraChatIds } = stored;
  const isValid = (folderId === undefined || typeof folderId === 'number')
    && Array.isArray(extraChatIds) && extraChatIds.every((id) => typeof id === 'string');
  if (!isValid) {
    removeAccountValue('folder', userId);
    return undefined;
  }

  return { folderId, extraChatIds };
}

export function setCachedFolderView(userId: string, view: GbFolderView) {
  writeAccountJson('folder', userId, { userId, ...view } satisfies StoredFolderView);
  notify(folderViewListeners, userId);
}

// The account has signed out of Telegram in this browser: nothing of it is left here. The token would
// let whoever opens the browser next act for the seller on the server, and the rest tells what he did.
// A value of an older build goes too when it is this account's.
export function forgetAccount(userId: string) {
  ACCOUNT_KINDS.forEach((kind) => localStorage.removeItem(getAccountKey(kind, userId)));
  LEGACY_KINDS.forEach((kind) => {
    const key = getLegacyKey(kind);
    if (readJson<{ userId?: unknown }>(key)?.userId === userId) localStorage.removeItem(key);
  });
  migratedUserIds.delete(userId);

  notify(jwtListeners, userId);
  notify(folderViewListeners, userId);
}

// Whether the module keeps anything at all in this browser. It does from the first time it is loaded
// there (`forgetOrphanJournal`): the id of the device is kept for good, whoever signs in or out. Nothing
// is there in a browser the module has not been loaded in, and in one whose storage the app has cleared
// whole.
export function getHasStoredValues() {
  for (let i = 0; i < localStorage.length; i++) {
    if (localStorage.key(i)?.startsWith(KEY_PREFIX)) return true;
  }

  return false;
}

// Tells when another tab of this browser has replaced the token of an account, or its copy of the
// settings or of what the server allows the account. The last is how a tab that does not run the service
// hears that the server has switched the answers off or has taken them from the seller: the tab of the
// service learns it from the refusals, and writes it down.
export function addSharedStorageListener(listener: GbStorageListener) {
  listenToStorage(['jwt', 'settings', 'config'], listener);
}

// Tells when what the folder of the answers looks like has been written anew: its dialogs, or the seller's
// switch. The browser reports a write to every tab but the one that made it, so that tab is told from here.
export function addFolderViewStorageListener(listener: GbStorageListener) {
  if (!isListeningToFolderView) {
    isListeningToFolderView = true;
    listenToStorage(['folder', 'settings'], (userId) => notify(folderViewListeners, userId));
  }

  folderViewListeners.add(listener);
}

// Tells when another tab of this browser has written the dialogs of the folder of the answers: the seller
// has changed the folder by hand there
export function addFolderViewRemoteListener(listener: GbStorageListener) {
  listenToStorage(['folder'], listener);
}

function listenToStorage(kinds: AccountKind[], listener: GbStorageListener) {
  window.addEventListener('storage', ({ key }) => {
    // The whole storage was cleared, as the app does when every account signs out at once
    if (!key) {
      listener();
      return;
    }

    const match = ACCOUNT_KEY_RE.exec(key);
    if (match && kinds.includes(match[1] as AccountKind)) listener(match[2]);
  });
}

function notify(listeners: Set<GbStorageListener>, userId?: string) {
  listeners.forEach((listener) => listener(userId));
}

function getAccountKey(kind: AccountKind, userId: string) {
  return `${KEY_PREFIX}${kind}:${userId}`;
}

function getLegacyKey(kind: AccountKind) {
  return `${KEY_PREFIX}${kind}`;
}

// Once per account and browser. The mark of it is what makes it once: a value that was taken over and
// then removed here, as a report is once the server has it, would be taken over again without it, and
// sent again.
function migrate(userId: string) {
  if (migratedUserIds.has(userId)) return;
  migratedUserIds.add(userId);

  const markKey = getAccountKey('migrated', userId);
  try {
    if (localStorage.getItem(markKey)) return;

    let hasLegacy = false;
    LEGACY_KINDS.forEach((kind) => {
      const legacyKey = getLegacyKey(kind);
      if (readJson<{ userId?: unknown }>(legacyKey)?.userId !== userId) return;

      hasLegacy = true;
      const key = getAccountKey(kind, userId);
      // What the account keeps under its own key already is newer than anything an older build has left
      if (!localStorage.getItem(key)) localStorage.setItem(key, localStorage.getItem(legacyKey)!);
    });
    // Nothing is marked for an account the older builds kept nothing of: a browser the account has
    // signed out of is left without a key that names it, whatever is read after the sign-out
    if (hasLegacy) localStorage.setItem(markKey, '1');
  } catch {
    // A storage that is full: what could not be taken over is as if it had never been kept
  }
}

function readAccountJson<T extends object>(kind: AccountKind, userId: string) {
  migrate(userId);

  const stored = readJson<T & { userId?: unknown }>(getAccountKey(kind, userId));

  // The key names the account, and so does the value: one that names another is not read
  return stored?.userId === userId ? stored : undefined;
}

function writeAccountJson(kind: AccountKind, userId: string, value: unknown) {
  migrate(userId);
  writeJson(getAccountKey(kind, userId), value);
}

function removeAccountValue(kind: AccountKind, userId: string) {
  migrate(userId);
  localStorage.removeItem(getAccountKey(kind, userId));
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
