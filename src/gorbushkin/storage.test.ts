import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientConfig, GbClientSettings } from './types';

const USER_ID = '7000000001';
const OTHER_USER_ID = '7000000002';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NOW = Date.UTC(2026, 11, 23, 9);

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
  ingest_enabled: false,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'week',
    week: { from: '09:00', to: '22:00' },
    days: {
      mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY,
    },
  },
};
const CONFIG: GbClientConfig = {
  autoreply: {
    enabled: true, min_interval_seconds: 3, max_age_seconds: 900, protocol: 2,
  },
  ingest: {
    allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
  },
};
const REPORTS = [{ notification_id: 1, status: 'sent' as const }];
const REQUESTS = [{
  notificationId: 1,
  authorLink: 'https://t.me/ivan_buyer',
  messageLink: 'https://t.me/c/1993415687/55',
  botChatId: '555',
  botMessageId: 4821,
  claimedAt: 1796800000000,
  answeredAt: 1796800002000,
  isMarked: true,
}];
const VIEW = { folderId: 2, extraChatIds: ['701', '702'] };

// The module remembers which accounts it has looked at, as a tab does. Every case is a tab of its own.
function load() {
  vi.resetModules();

  return import('./storage');
}

function getKeys() {
  return Object.keys(localStorage).sort();
}

function getStored(key: string) {
  const raw = localStorage.getItem(key);

  return raw ? JSON.parse(raw) as unknown : undefined;
}

// What a tab of a build before the keys of an account has left in the browser
function keepTheOldWay(kind: string, value: object) {
  localStorage.setItem(`gb:${kind}`, JSON.stringify(value));
}

function tellFromAnotherTab(key?: string) {
  window.dispatchEvent(new StorageEvent('storage', key === undefined ? {} : { key }));
}

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('Token of the bot', () => {
  test('Is returned to the account it was given to, with the time it was given at', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const { getJwt, getJwtIssuedAt, setJwt } = await load();

    setJwt(USER_ID, 'jwt');

    expect(getJwt(USER_ID)).toBe('jwt');
    expect(getJwtIssuedAt(USER_ID)).toBe(NOW);
    expect(getStored(`gb:jwt:${USER_ID}`)).toEqual({ userId: USER_ID, token: 'jwt', issuedAt: NOW });
  });

  // The site gives its tokens for a month, and the client asks for one of its own in place of such a one
  test('Is known as the one a link of /login has given until another replaces it', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const {
      clearJwt, getIsJwtOfLink, getJwt, setJwt,
    } = await load();
    expect(getIsJwtOfLink(USER_ID)).toBe(false);

    setJwt(USER_ID, 'site', true);
    expect(getJwt(USER_ID)).toBe('site');
    expect(getIsJwtOfLink(USER_ID)).toBe(true);
    expect(getStored(`gb:jwt:${USER_ID}`)).toEqual({
      userId: USER_ID, token: 'site', issuedAt: NOW, isOfLink: true,
    });
    // Another account of the browser is not told the same
    expect(getIsJwtOfLink(OTHER_USER_ID)).toBe(false);

    // The token the renewal has answered with
    setJwt(USER_ID, 'client');
    expect(getIsJwtOfLink(USER_ID)).toBe(false);
    expect(getStored(`gb:jwt:${USER_ID}`)).toEqual({ userId: USER_ID, token: 'client', issuedAt: NOW });

    setJwt(USER_ID, 'site', true);
    clearJwt(USER_ID);
    expect(getIsJwtOfLink(USER_ID)).toBe(false);
  });

  // A browser holds several accounts, each in tabs of its own. Under one key for all of them every tab
  // dropped the token of the other account as it looked for its own, and neither stayed bound.
  test('Two accounts of one browser keep a token each, and neither drops the other one’s', async () => {
    const { getJwt, setJwt } = await load();

    setJwt(USER_ID, 'jwt');
    setJwt(OTHER_USER_ID, 'other');

    expect(getJwt(OTHER_USER_ID)).toBe('other');
    expect(getJwt(USER_ID)).toBe('jwt');
    expect(getJwt(OTHER_USER_ID)).toBe('other');
  });

  test('Is not there for an account that has none, and that changes nothing for the one that has', async () => {
    const { getIsJwtLost, getJwt, setJwt } = await load();

    setJwt(USER_ID, 'jwt');

    expect(getJwt(OTHER_USER_ID)).toBeUndefined();
    expect(getIsJwtLost(OTHER_USER_ID)).toBe(false);
    expect(getJwt(USER_ID)).toBe('jwt');
  });

  test('Everything is kept under the `gb:` prefix, and what is an account’s names the account', async () => {
    const { getDeviceId, setCachedSettings, setJwt } = await load();

    setJwt(USER_ID, 'jwt');
    getDeviceId();
    setCachedSettings(USER_ID, SETTINGS);

    expect(getKeys()).toEqual(['gb:device_id', `gb:jwt:${USER_ID}`, `gb:settings:${USER_ID}`]);
  });

  // The tab of the service tells an account that was bound from one that never was by what is left
  test('A token the server has refused leaves the word that the account was bound', async () => {
    const {
      clearJwt, getIsJwtLost, getJwt, getJwtIssuedAt, setJwt,
    } = await load();
    setJwt(USER_ID, 'jwt');
    expect(getIsJwtLost(USER_ID)).toBe(false);

    clearJwt(USER_ID);

    expect(getJwt(USER_ID)).toBeUndefined();
    expect(getJwtIssuedAt(USER_ID)).toBeUndefined();
    expect(getIsJwtLost(USER_ID)).toBe(true);
    expect(getStored(`gb:jwt:${USER_ID}`)).toEqual({ userId: USER_ID });

    setJwt(USER_ID, 'new');
    expect(getIsJwtLost(USER_ID)).toBe(false);
    expect(getJwt(USER_ID)).toBe('new');
  });

  // The account was deleted on the site. What a refused token leaves has the tab of the service bind the
  // account again by itself, which is how a deleted account came back without its owner.
  test('A token of an account the server serves no more leaves nothing, and whoever listens is told', async () => {
    const {
      addJwtListener, getIsJwtLost, getJwt, removeJwt, setJwt,
    } = await load();
    setJwt(USER_ID, 'jwt');
    setJwt(OTHER_USER_ID, 'other');
    const listener = vi.fn();
    addJwtListener(listener);

    removeJwt(USER_ID);

    expect(getJwt(USER_ID)).toBeUndefined();
    expect(getIsJwtLost(USER_ID)).toBe(false);
    expect(localStorage.getItem(`gb:jwt:${USER_ID}`)).toBeNull();
    expect(listener.mock.calls).toEqual([[USER_ID]]);
    expect(getJwt(OTHER_USER_ID)).toBe('other');

    // Also after a refusal has left its word
    setJwt(USER_ID, 'jwt');
    const { clearJwt } = await import('./storage');
    clearJwt(USER_ID);
    expect(getIsJwtLost(USER_ID)).toBe(true);
    removeJwt(USER_ID);
    expect(getIsJwtLost(USER_ID)).toBe(false);
  });

  test.each([
    ['broken JSON', '{"userId":'],
    ['a bare string', '"jwt"'],
    ['an empty token', JSON.stringify({ userId: USER_ID, token: '' })],
    ['a non-string token', JSON.stringify({ userId: USER_ID, token: 1 })],
    ['a record of another account', JSON.stringify({ userId: OTHER_USER_ID, token: 'jwt' })],
  ])('Treats %s as no token', async (_, raw) => {
    const { getJwt } = await load();
    localStorage.setItem(`gb:jwt:${USER_ID}`, raw);

    expect(getJwt(USER_ID)).toBeUndefined();
  });

  test.each([
    ['no time', { userId: USER_ID, token: 'jwt' }],
    ['a time that is no number', { userId: USER_ID, token: 'jwt', issuedAt: '2026-12-23' }],
  ])('A token kept with %s has no time it was given at', async (_, stored) => {
    const { getJwt, getJwtIssuedAt } = await load();
    localStorage.setItem(`gb:jwt:${USER_ID}`, JSON.stringify(stored));

    expect(getJwt(USER_ID)).toBe('jwt');
    expect(getJwtIssuedAt(USER_ID)).toBeUndefined();
  });

  test('Whoever listens is told when it is received or refused, here or in another tab, and for whom', async () => {
    const { addJwtListener, clearJwt, setJwt } = await load();
    const listener = vi.fn();
    const removeListener = addJwtListener(listener);

    setJwt(USER_ID, 'jwt');
    clearJwt(USER_ID);
    expect(listener.mock.calls).toEqual([[USER_ID], [USER_ID]]);

    tellFromAnotherTab(`gb:jwt:${OTHER_USER_ID}`);
    expect(listener).toHaveBeenLastCalledWith(OTHER_USER_ID);

    // Neither the settings of an account nor a key of an older build is its token
    tellFromAnotherTab(`gb:settings:${USER_ID}`);
    tellFromAnotherTab('gb:jwt');
    expect(listener).toHaveBeenCalledTimes(3);

    removeListener();
    setJwt(USER_ID, 'jwt');
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('What a build before the keys of an account has left', () => {
  test('Is taken over by the account it belongs to, and left where it was for tabs of that build', async () => {
    keepTheOldWay('jwt', { userId: USER_ID, token: 'jwt' });
    keepTheOldWay('settings', { userId: USER_ID, settings: SETTINGS });
    keepTheOldWay('config', { userId: USER_ID, config: CONFIG });
    keepTheOldWay('reports', { userId: USER_ID, reports: REPORTS });
    keepTheOldWay('answered', { userId: USER_ID, requests: REQUESTS });
    keepTheOldWay('folder', { userId: USER_ID, ...VIEW });
    const {
      getAnsweredRequests, getCachedConfig, getCachedFolderView, getCachedSettings, getJwt, getJwtIssuedAt,
      getPendingReports,
    } = await load();

    expect(getJwt(USER_ID)).toBe('jwt');
    // It came without the time it was given at, and is renewed at the first chance
    expect(getJwtIssuedAt(USER_ID)).toBeUndefined();
    expect(getCachedSettings(USER_ID)).toEqual(SETTINGS);
    expect(getCachedConfig(USER_ID)).toEqual(CONFIG);
    expect(getPendingReports(USER_ID)).toEqual(REPORTS);
    expect(getAnsweredRequests(USER_ID)).toEqual(REQUESTS);
    expect(getCachedFolderView(USER_ID)).toEqual(VIEW);

    expect(getStored('gb:jwt')).toEqual({ userId: USER_ID, token: 'jwt' });
    expect(getStored('gb:reports')).toEqual({ userId: USER_ID, reports: REPORTS });
    expect(getKeys()).toContain('gb:settings');
  });

  test('Is not another account’s to take', async () => {
    keepTheOldWay('jwt', { userId: USER_ID, token: 'jwt' });
    keepTheOldWay('settings', { userId: USER_ID, settings: SETTINGS });
    const { getCachedSettings, getIsJwtLost, getJwt } = await load();

    expect(getJwt(OTHER_USER_ID)).toBeUndefined();
    expect(getIsJwtLost(OTHER_USER_ID)).toBe(false);
    expect(getCachedSettings(OTHER_USER_ID)).toBeUndefined();
    // And stays for its own account
    expect(getStored('gb:jwt')).toEqual({ userId: USER_ID, token: 'jwt' });
    expect(getJwt(USER_ID)).toBe('jwt');
  });

  // Taken over again, a report the server has would be sent again after every reload
  test('Is taken over once: what was sent or dropped since does not come back', async () => {
    keepTheOldWay('reports', { userId: USER_ID, reports: REPORTS });
    keepTheOldWay('jwt', { userId: USER_ID, token: 'old' });
    const first = await load();
    expect(first.getPendingReports(USER_ID)).toEqual(REPORTS);

    first.setPendingReports(USER_ID, []);
    first.clearJwt(USER_ID);
    expect(first.getPendingReports(USER_ID)).toEqual([]);

    // The page is opened again
    const second = await load();
    expect(second.getPendingReports(USER_ID)).toEqual([]);
    expect(second.getJwt(USER_ID)).toBeUndefined();
    expect(second.getIsJwtLost(USER_ID)).toBe(true);
  });

  test('Does not replace what the account keeps under its own key', async () => {
    keepTheOldWay('jwt', { userId: USER_ID, token: 'old' });
    localStorage.setItem(`gb:jwt:${USER_ID}`, JSON.stringify({ userId: USER_ID, token: 'new', issuedAt: NOW }));
    const { getJwt } = await load();

    expect(getJwt(USER_ID)).toBe('new');
  });
});

describe('An account that signs out', () => {
  test('Leaves nothing of its own in the browser, the copy of an older build included', async () => {
    const storage = await load();
    keepTheOldWay('jwt', { userId: USER_ID, token: 'jwt' });
    keepTheOldWay('settings', { userId: USER_ID, settings: SETTINGS });
    storage.setJwt(USER_ID, 'jwt');
    storage.setCachedSettings(USER_ID, SETTINGS);
    storage.setCachedConfig(USER_ID, CONFIG);
    storage.setPendingReports(USER_ID, REPORTS);
    storage.setAnsweredRequests(USER_ID, REQUESTS);
    storage.setCachedFolderView(USER_ID, VIEW);
    storage.addToldSpamReplyId(USER_ID, 31);
    const deviceId = storage.getDeviceId();
    storage.setCachedClockOffset(1500);

    storage.forgetAccount(USER_ID);

    // What is of the device stays
    expect(getKeys()).toEqual(['gb:clock', 'gb:device_id']);
    expect(storage.getDeviceId()).toBe(deviceId);
    expect(storage.getJwt(USER_ID)).toBeUndefined();
    // Not "lost": the account is not bound again behind the back of whoever opens the browser next
    expect(storage.getIsJwtLost(USER_ID)).toBe(false);
    // The page goes on reading for a moment while the app signs the account out, and that leaves
    // no key that names the account either
    expect(storage.getCachedSettings(USER_ID)).toBeUndefined();
    expect(getKeys()).toEqual(['gb:clock', 'gb:device_id']);
  });

  test('Takes nothing of another account with it', async () => {
    const storage = await load();
    keepTheOldWay('jwt', { userId: OTHER_USER_ID, token: 'old' });
    storage.setJwt(USER_ID, 'jwt');
    storage.setJwt(OTHER_USER_ID, 'other');
    storage.setCachedSettings(OTHER_USER_ID, SETTINGS);

    storage.forgetAccount(USER_ID);

    expect(storage.getJwt(OTHER_USER_ID)).toBe('other');
    expect(storage.getCachedSettings(OTHER_USER_ID)).toEqual(SETTINGS);
    expect(getStored('gb:jwt')).toEqual({ userId: OTHER_USER_ID, token: 'old' });
  });

  test('Whoever listens to the token and to the folder is told', async () => {
    const storage = await load();
    const jwtListener = vi.fn();
    const folderListener = vi.fn();
    storage.setJwt(USER_ID, 'jwt');
    storage.addJwtListener(jwtListener);
    storage.addFolderViewStorageListener(folderListener);

    storage.forgetAccount(USER_ID);

    expect(jwtListener.mock.calls).toEqual([[USER_ID]]);
    expect(folderListener.mock.calls).toEqual([[USER_ID]]);
  });
});

describe('Device id', () => {
  test('Is generated once and then reused', async () => {
    const { getDeviceId } = await load();
    const deviceId = getDeviceId();

    expect(deviceId).toMatch(UUID_RE);
    expect(getDeviceId()).toBe(deviceId);
  });

  test('Does not depend on the account', async () => {
    const { getDeviceId, getJwt, setJwt } = await load();
    const deviceId = getDeviceId();
    setJwt(USER_ID, 'jwt');
    getJwt(OTHER_USER_ID);

    expect(getDeviceId()).toBe(deviceId);
  });
});

describe('Reports waiting for the server', () => {
  test('Are kept for their account, and another one has its own', async () => {
    const { getPendingReports, setPendingReports } = await load();
    const otherReports = [{ notification_id: 2, status: 'failed' as const }];

    setPendingReports(USER_ID, REPORTS);
    setPendingReports(OTHER_USER_ID, otherReports);

    expect(getPendingReports(USER_ID)).toEqual(REPORTS);
    expect(getPendingReports(OTHER_USER_ID)).toEqual(otherReports);
  });

  test('Leave nothing behind when all are sent', async () => {
    const { getPendingReports, setPendingReports } = await load();
    setPendingReports(USER_ID, REPORTS);
    setPendingReports(USER_ID, []);

    expect(localStorage.getItem(`gb:reports:${USER_ID}`)).toBeNull();
    expect(getPendingReports(USER_ID)).toEqual([]);
  });

  // The server counts the wait from the moment it hears of it, so what is left of it is told then
  test('Are kept with the wait Telegram asked for and the moment it ends, a reload included', async () => {
    const report = {
      notification_id: 1, status: 'flood_wait' as const, wait_seconds: 300, wait_until: NOW + 300000,
    };
    const { setPendingReports } = await load();
    setPendingReports(USER_ID, [report]);

    const { getPendingReports } = await load();
    expect(getPendingReports(USER_ID)).toEqual([report]);
  });

  test('A wait whose end is not kept is dropped: nothing tells how much of it is left', async () => {
    const { getPendingReports } = await load();
    localStorage.setItem(`gb:reports:${USER_ID}`, JSON.stringify({
      userId: USER_ID, reports: [{ notification_id: 1, status: 'flood_wait', wait_seconds: 300 }],
    }));

    expect(getPendingReports(USER_ID)).toEqual([{ notification_id: 1, status: 'flood_wait' }]);
  });
});

describe('Answered requests kept for their marks', () => {
  test('Are kept for their account, a reload included', async () => {
    const { getAnsweredRequests, setAnsweredRequests } = await load();
    setAnsweredRequests(USER_ID, REQUESTS);

    expect(getAnsweredRequests(USER_ID)).toEqual(REQUESTS);
    expect(getAnsweredRequests(OTHER_USER_ID)).toEqual([]);
    expect(getStored(`gb:answered:${USER_ID}`)).toEqual({ userId: USER_ID, requests: REQUESTS });
  });

  test('Leave nothing behind when none is left', async () => {
    const { setAnsweredRequests } = await load();
    setAnsweredRequests(USER_ID, REQUESTS);
    setAnsweredRequests(USER_ID, []);

    expect(localStorage.getItem(`gb:answered:${USER_ID}`)).toBeNull();
  });

  test.each([
    ['a list that is no list', { userId: USER_ID, requests: 'none' }],
    ['a request without its notification', {
      userId: USER_ID, requests: [{ ...REQUESTS[0], notificationId: undefined }],
    }],
    ['a request without the time of its claim', {
      userId: USER_ID, requests: [{ ...REQUESTS[0], claimedAt: undefined }],
    }],
  ])('Are dropped when the browser holds %s', async (_, stored) => {
    const { getAnsweredRequests } = await load();
    localStorage.setItem(`gb:answered:${USER_ID}`, JSON.stringify(stored));

    expect(getAnsweredRequests(USER_ID)).toEqual([]);
    expect(localStorage.getItem(`gb:answered:${USER_ID}`)).toBeNull();
  });
});

describe('Answers of @SpamBot the server has been told of', () => {
  test('Are remembered for their account, a reload included', async () => {
    const first = await load();
    first.addToldSpamReplyId(USER_ID, 31);
    first.addToldSpamReplyId(USER_ID, 35);

    const second = await load();
    expect(second.getToldSpamReplyIds(USER_ID)).toEqual([31, 35]);
    expect(second.getToldSpamReplyIds(OTHER_USER_ID)).toEqual([]);
  });

  test('The last five are kept, each once', async () => {
    const { addToldSpamReplyId, getToldSpamReplyIds } = await load();

    [1, 2, 3, 4, 5, 6, 3].forEach((id) => addToldSpamReplyId(USER_ID, id));

    expect(getToldSpamReplyIds(USER_ID)).toEqual([2, 4, 5, 6, 3]);
  });

  test('What is not a list of message ids is read as none', async () => {
    const { getToldSpamReplyIds } = await load();
    localStorage.setItem(`gb:spam:${USER_ID}`, JSON.stringify({ userId: USER_ID, toldReplyIds: 'none' }));
    expect(getToldSpamReplyIds(USER_ID)).toEqual([]);

    localStorage.setItem(`gb:spam:${USER_ID}`, JSON.stringify({ userId: USER_ID, toldReplyIds: [31, '32', 1.5] }));
    expect(getToldSpamReplyIds(USER_ID)).toEqual([31]);
  });
});

describe('Settings cache', () => {
  test('Returns the settings to their account, and another one has its own', async () => {
    const { getCachedSettings, setCachedSettings } = await load();
    const otherSettings = { ...SETTINGS, autoreply_enabled: false };

    setCachedSettings(USER_ID, SETTINGS);
    setCachedSettings(OTHER_USER_ID, otherSettings);

    expect(getCachedSettings(USER_ID)).toEqual(SETTINGS);
    expect(getCachedSettings(OTHER_USER_ID)).toEqual(otherSettings);
  });

  test('Drops a cache of an outdated format', async () => {
    const { getCachedSettings } = await load();
    const key = `gb:settings:${USER_ID}`;
    localStorage.setItem(key, JSON.stringify({ userId: USER_ID, settings: { autoreply_enabled: true } }));

    expect(getCachedSettings(USER_ID)).toBeUndefined();
    expect(localStorage.getItem(key)).toBeNull();
  });
});

describe('Config cache', () => {
  test('Returns the config to its account, without the clock of the moment it was read at', async () => {
    const { getCachedConfig, setCachedConfig } = await load();
    setCachedConfig(USER_ID, { ...CONFIG, server_time: 1797591427 });

    expect(getCachedConfig(USER_ID)).toEqual(CONFIG);
    expect(getCachedConfig(OTHER_USER_ID)).toBeUndefined();
    expect(localStorage.getItem(`gb:config:${USER_ID}`)).not.toContain('server_time');
  });

  test('Is written the same whenever the server says the same, so that no other tab is woken', async () => {
    const { setCachedConfig } = await load();
    setCachedConfig(USER_ID, { ...CONFIG, server_time: 1797591427 });
    const stored = localStorage.getItem(`gb:config:${USER_ID}`);

    setCachedConfig(USER_ID, { ...CONFIG, server_time: 1797591727 });

    expect(localStorage.getItem(`gb:config:${USER_ID}`)).toBe(stored);
  });

  test('Keeps what the server says of renewing the tokens', async () => {
    const { getCachedConfig, setCachedConfig } = await load();
    const config = { ...CONFIG, session: { lifetime_days: 180 } };
    setCachedConfig(USER_ID, config);

    expect(getCachedConfig(USER_ID)).toEqual(config);
  });

  test('Drops a cache of an outdated format', async () => {
    const { getCachedConfig } = await load();
    const key = `gb:config:${USER_ID}`;
    localStorage.setItem(key, JSON.stringify({ userId: USER_ID, config: { autoreply: {} } }));

    expect(getCachedConfig(USER_ID)).toBeUndefined();
    expect(localStorage.getItem(key)).toBeNull();
  });
});

describe('How far the device is from the clock of the server', () => {
  test('Is kept whatever the account', async () => {
    const { getCachedClockOffset, setCachedClockOffset } = await load();
    setCachedClockOffset(-36000000);

    expect(getCachedClockOffset()).toBe(-36000000);
    expect(localStorage.getItem('gb:clock')).toBe('{"offsetMs":-36000000}');
  });

  test('Is forgotten when there is none to keep', async () => {
    const { getCachedClockOffset, setCachedClockOffset } = await load();
    setCachedClockOffset(1500);
    setCachedClockOffset(undefined);

    expect(getCachedClockOffset()).toBeUndefined();
    expect(localStorage.getItem('gb:clock')).toBeNull();
  });

  test.each([
    '{"offsetMs":"1500"}', '{"offsetMs":null}', '{}', 'null', 'x',
  ])('Is not read from %s', async (stored) => {
    const { getCachedClockOffset } = await load();
    localStorage.setItem('gb:clock', stored);

    expect(getCachedClockOffset()).toBeUndefined();
  });
});

describe('Folder of the answers as the tabs show it', () => {
  test('Is kept for its account under the `gb:` prefix, and another one has its own', async () => {
    const { getCachedFolderView, setCachedFolderView } = await load();
    const otherView = { folderId: 3, extraChatIds: [] };

    setCachedFolderView(USER_ID, VIEW);
    setCachedFolderView(OTHER_USER_ID, otherView);

    expect(getCachedFolderView(USER_ID)).toEqual(VIEW);
    expect(getCachedFolderView(OTHER_USER_ID)).toEqual(otherView);
    expect(getKeys()).toContain(`gb:folder:${USER_ID}`);
  });

  test('Is kept without a folder as well', async () => {
    const { getCachedFolderView, setCachedFolderView } = await load();
    setCachedFolderView(USER_ID, { extraChatIds: [] });

    expect(getCachedFolderView(USER_ID)).toEqual({ folderId: undefined, extraChatIds: [] });
  });

  test.each([
    ['dialogs that are not ids', { userId: USER_ID, folderId: 2, extraChatIds: [701] }],
    ['no dialogs', { userId: USER_ID, folderId: 2 }],
    ['a folder id as text', { userId: USER_ID, folderId: '2', extraChatIds: [] }],
  ])('Is dropped when it is kept with %s', async (_, stored) => {
    const { getCachedFolderView } = await load();
    const key = `gb:folder:${USER_ID}`;
    localStorage.setItem(key, JSON.stringify(stored));

    expect(getCachedFolderView(USER_ID)).toBeUndefined();
    expect(localStorage.getItem(key)).toBeNull();
  });

  // The browser reports a write to every tab but the one that made it
  test('Is told about when it or the seller’s switch is written, in this tab or in another, and for whom', async () => {
    const {
      addFolderViewStorageListener, setCachedFolderView, setCachedSettings, setPendingReports,
    } = await load();
    const listener = vi.fn();
    addFolderViewStorageListener(listener);

    setCachedFolderView(USER_ID, VIEW);
    setCachedSettings(USER_ID, SETTINGS);
    expect(listener.mock.calls).toEqual([[USER_ID], [USER_ID]]);

    tellFromAnotherTab(`gb:folder:${OTHER_USER_ID}`);
    tellFromAnotherTab(`gb:settings:${USER_ID}`);
    expect(listener.mock.calls.slice(2)).toEqual([[OTHER_USER_ID], [USER_ID]]);

    tellFromAnotherTab(`gb:jwt:${USER_ID}`);
    tellFromAnotherTab('gb:folder');
    tellFromAnotherTab('tt-global-state');
    setPendingReports(USER_ID, REPORTS);
    expect(listener).toHaveBeenCalledTimes(4);
  });
});

// The module keeps the journal of an account in a store of its own, which the app does not clear. Whether
// anything of the module is left in the browser tells whether the app has cleared the rest.
describe('Whether the module keeps anything in the browser', () => {
  test('Nothing in a browser it has not worked in, whatever the app keeps there', async () => {
    const { getHasStoredValues } = await load();
    localStorage.setItem('tt-global-state', '{}');
    localStorage.setItem('gbx', '1');

    expect(getHasStoredValues()).toBe(false);
  });

  test('Something once the id of the device is made, and through a sign-out of the account', async () => {
    const {
      forgetAccount, getDeviceId, getHasStoredValues, setJwt,
    } = await load();
    getDeviceId();
    expect(getHasStoredValues()).toBe(true);

    setJwt(USER_ID, 'jwt');
    forgetAccount(USER_ID);
    expect(getHasStoredValues()).toBe(true);
  });

  test('Nothing after the app has cleared the storage whole', async () => {
    const { getHasStoredValues, setJwt } = await load();
    setJwt(USER_ID, 'jwt');

    localStorage.clear();

    expect(getHasStoredValues()).toBe(false);
  });
});

describe('Changes made in another tab', () => {
  test('Are told about when they touch the token or the settings of an account, and nothing else', async () => {
    const { addSharedStorageListener } = await load();
    const listener = vi.fn();
    addSharedStorageListener(listener);

    tellFromAnotherTab(`gb:settings:${USER_ID}`);
    tellFromAnotherTab(`gb:jwt:${OTHER_USER_ID}`);
    expect(listener.mock.calls).toEqual([[USER_ID], [OTHER_USER_ID]]);

    // What the server allows the account: the tab of the service writes it when the answers are switched
    // off for everybody or taken from the seller, and a tab that only shows them hears of it this way
    tellFromAnotherTab(`gb:config:${USER_ID}`);
    expect(listener.mock.calls).toEqual([[USER_ID], [OTHER_USER_ID], [USER_ID]]);
    listener.mockClear();
    tellFromAnotherTab(`gb:settings:${USER_ID}`);
    tellFromAnotherTab(`gb:jwt:${OTHER_USER_ID}`);

    tellFromAnotherTab(`gb:reports:${USER_ID}`);
    tellFromAnotherTab('gb:device_id');
    tellFromAnotherTab('tt-global-state');
    // What a tab of an older build writes is not what this one reads
    tellFromAnotherTab('gb:settings');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  // The app clears the storage when every account signs out at once
  test('A storage that was cleared is every account’s change', async () => {
    const { addSharedStorageListener } = await load();
    const listener = vi.fn();
    addSharedStorageListener(listener);

    tellFromAnotherTab();

    // Told with no account: it is everybody's
    expect(listener.mock.calls).toEqual([[]]);
  });
});
