import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientConfig, GbClientSettings } from './types';

import {
  addFolderViewStorageListener,
  addSharedStorageListener,
  clearJwt,
  getAnsweredRequests,
  getCachedClockOffset,
  getCachedConfig,
  getCachedFolderView,
  getCachedSettings,
  getDeviceId,
  getJwt,
  getPendingReports,
  setAnsweredRequests,
  setCachedClockOffset,
  setCachedConfig,
  setCachedFolderView,
  setCachedSettings,
  setJwt,
  setPendingReports,
} from './storage';

const USER_ID = '7000000001';
const OTHER_USER_ID = '7000000002';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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

beforeEach(() => {
  localStorage.clear();
});

describe('JWT binding to the account', () => {
  test('Returns the token to the account it was issued for', () => {
    setJwt(USER_ID, 'jwt');

    expect(getJwt(USER_ID)).toBe('jwt');
    expect(getJwt(USER_ID)).toBe('jwt');
  });

  test('Keeps everything under the `gb:` prefix', () => {
    setJwt(USER_ID, 'jwt');
    getDeviceId();
    setCachedSettings(USER_ID, SETTINGS);

    expect(Object.keys(localStorage).sort()).toEqual(['gb:device_id', 'gb:jwt', 'gb:settings']);
  });

  test('Resets the token when another account asks for it', () => {
    setJwt(USER_ID, 'jwt');

    expect(getJwt(OTHER_USER_ID)).toBeUndefined();
    // The first account does not get it back either
    expect(getJwt(USER_ID)).toBeUndefined();
    expect(localStorage.getItem('gb:jwt')).toBeNull();
  });

  test('Replaces the token of the previous account', () => {
    setJwt(USER_ID, 'jwt');
    setJwt(OTHER_USER_ID, 'other');

    expect(getJwt(OTHER_USER_ID)).toBe('other');
  });

  test('Clears the token', () => {
    setJwt(USER_ID, 'jwt');
    clearJwt();

    expect(getJwt(USER_ID)).toBeUndefined();
  });

  test.each([
    ['broken JSON', '{"userId":'],
    ['a bare string', '"jwt"'],
    ['a record without a token', JSON.stringify({ userId: USER_ID })],
    ['an empty token', JSON.stringify({ userId: USER_ID, token: '' })],
    ['a non-string token', JSON.stringify({ userId: USER_ID, token: 1 })],
  ])('Treats %s as no token', (_, raw) => {
    localStorage.setItem('gb:jwt', raw);

    expect(getJwt(USER_ID)).toBeUndefined();
  });
});

describe('Device id', () => {
  test('Is generated once and then reused', () => {
    const deviceId = getDeviceId();

    expect(deviceId).toMatch(UUID_RE);
    expect(getDeviceId()).toBe(deviceId);
  });

  test('Does not depend on the account', () => {
    const deviceId = getDeviceId();
    setJwt(USER_ID, 'jwt');
    getJwt(OTHER_USER_ID);

    expect(getDeviceId()).toBe(deviceId);
  });
});

describe('Reports waiting for the server', () => {
  const REPORTS = [{ notification_id: 1, status: 'sent' as const }];

  test('Are kept for their account', () => {
    setPendingReports(USER_ID, REPORTS);

    expect(getPendingReports(USER_ID)).toEqual(REPORTS);
  });

  test('Are dropped for another account', () => {
    setPendingReports(USER_ID, REPORTS);

    expect(getPendingReports(OTHER_USER_ID)).toEqual([]);
    expect(getPendingReports(USER_ID)).toEqual([]);
  });

  test('Leave nothing behind when all are sent', () => {
    setPendingReports(USER_ID, REPORTS);
    setPendingReports(USER_ID, []);

    expect(localStorage.getItem('gb:reports')).toBeNull();
    expect(getPendingReports(USER_ID)).toEqual([]);
  });
});

describe('Answered requests kept for their marks', () => {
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

  test('Are kept for their account, a reload included', () => {
    setAnsweredRequests(USER_ID, REQUESTS);

    expect(getAnsweredRequests(USER_ID)).toEqual(REQUESTS);
    expect(JSON.parse(localStorage.getItem('gb:answered')!)).toEqual({ userId: USER_ID, requests: REQUESTS });
  });

  test('Are dropped for another account', () => {
    setAnsweredRequests(USER_ID, REQUESTS);

    expect(getAnsweredRequests(OTHER_USER_ID)).toEqual([]);
    expect(getAnsweredRequests(USER_ID)).toEqual([]);
  });

  test('Leave nothing behind when none is left', () => {
    setAnsweredRequests(USER_ID, REQUESTS);
    setAnsweredRequests(USER_ID, []);

    expect(localStorage.getItem('gb:answered')).toBeNull();
  });

  test.each([
    ['a list that is no list', { userId: USER_ID, requests: 'none' }],
    ['a request without its notification', {
      userId: USER_ID, requests: [{ ...REQUESTS[0], notificationId: undefined }],
    }],
    ['a request without the time of its claim', {
      userId: USER_ID, requests: [{ ...REQUESTS[0], claimedAt: undefined }],
    }],
  ])('Are dropped when the browser holds %s', (_, stored) => {
    localStorage.setItem('gb:answered', JSON.stringify(stored));

    expect(getAnsweredRequests(USER_ID)).toEqual([]);
    expect(localStorage.getItem('gb:answered')).toBeNull();
  });
});

describe('Settings cache', () => {
  test('Returns the settings to their account', () => {
    setCachedSettings(USER_ID, SETTINGS);

    expect(getCachedSettings(USER_ID)).toEqual(SETTINGS);
  });

  test('Drops the settings of another account', () => {
    setCachedSettings(USER_ID, SETTINGS);

    expect(getCachedSettings(OTHER_USER_ID)).toBeUndefined();
    expect(getCachedSettings(USER_ID)).toBeUndefined();
  });

  test('Drops a cache of an outdated format', () => {
    localStorage.setItem('gb:settings', JSON.stringify({ userId: USER_ID, settings: { autoreply_enabled: true } }));

    expect(getCachedSettings(USER_ID)).toBeUndefined();
    expect(localStorage.getItem('gb:settings')).toBeNull();
  });
});

describe('Config cache', () => {
  const CONFIG: GbClientConfig = {
    autoreply: {
      enabled: true, min_interval_seconds: 3, max_age_seconds: 900, protocol: 2,
    },
    ingest: {
      allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
    },
  };

  test('Returns the config to its account, without the clock of the moment it was read at', () => {
    setCachedConfig(USER_ID, { ...CONFIG, server_time: 1797591427 });

    expect(getCachedConfig(USER_ID)).toEqual(CONFIG);
    expect(localStorage.getItem('gb:config')).not.toContain('server_time');
  });

  test('Is written the same whenever the server says the same, so that no other tab is woken', () => {
    setCachedConfig(USER_ID, { ...CONFIG, server_time: 1797591427 });
    const stored = localStorage.getItem('gb:config');

    setCachedConfig(USER_ID, { ...CONFIG, server_time: 1797591727 });

    expect(localStorage.getItem('gb:config')).toBe(stored);
  });

  test('Drops the config of another account', () => {
    setCachedConfig(USER_ID, CONFIG);

    expect(getCachedConfig(OTHER_USER_ID)).toBeUndefined();
    expect(localStorage.getItem('gb:config')).toBeNull();
  });

  test('Drops a cache of an outdated format', () => {
    localStorage.setItem('gb:config', JSON.stringify({ userId: USER_ID, config: { autoreply: {} } }));

    expect(getCachedConfig(USER_ID)).toBeUndefined();
    expect(localStorage.getItem('gb:config')).toBeNull();
  });
});

describe('How far the device is from the clock of the server', () => {
  test('Is kept whatever the account', () => {
    setCachedClockOffset(-36000000);

    expect(getCachedClockOffset()).toBe(-36000000);
    expect(localStorage.getItem('gb:clock')).toBe('{"offsetMs":-36000000}');
  });

  test('Is forgotten when there is none to keep', () => {
    setCachedClockOffset(1500);
    setCachedClockOffset(undefined);

    expect(getCachedClockOffset()).toBeUndefined();
    expect(localStorage.getItem('gb:clock')).toBeNull();
  });

  test.each(['{"offsetMs":"1500"}', '{"offsetMs":null}', '{}', 'null', 'x'])('Is not read from %s', (stored) => {
    localStorage.setItem('gb:clock', stored);

    expect(getCachedClockOffset()).toBeUndefined();
  });
});

describe('Folder of the answers as the tabs show it', () => {
  const VIEW = { folderId: 2, extraChatIds: ['701', '702'] };

  test('Is kept for its account under the `gb:` prefix', () => {
    setCachedFolderView(USER_ID, VIEW);

    expect(getCachedFolderView(USER_ID)).toEqual(VIEW);
    expect(Object.keys(localStorage)).toEqual(['gb:folder']);
  });

  test('Is kept without a folder as well', () => {
    setCachedFolderView(USER_ID, { extraChatIds: [] });

    expect(getCachedFolderView(USER_ID)).toEqual({ folderId: undefined, extraChatIds: [] });
  });

  test('Is dropped for another account', () => {
    setCachedFolderView(USER_ID, VIEW);

    expect(getCachedFolderView(OTHER_USER_ID)).toBeUndefined();
    expect(getCachedFolderView(USER_ID)).toBeUndefined();
  });

  test.each([
    ['dialogs that are not ids', { userId: USER_ID, folderId: 2, extraChatIds: [701] }],
    ['no dialogs', { userId: USER_ID, folderId: 2 }],
    ['a folder id as text', { userId: USER_ID, folderId: '2', extraChatIds: [] }],
  ])('Is dropped when it is kept with %s', (_, stored) => {
    localStorage.setItem('gb:folder', JSON.stringify(stored));

    expect(getCachedFolderView(USER_ID)).toBeUndefined();
    expect(localStorage.getItem('gb:folder')).toBeNull();
  });

  // The browser reports a write to every tab but the one that made it
  test('Is told about when it or the seller’s switch is written, in this tab or in another', () => {
    const listener = vi.fn();
    addFolderViewStorageListener(listener);

    setCachedFolderView(USER_ID, VIEW);
    setCachedSettings(USER_ID, SETTINGS);
    expect(listener).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new StorageEvent('storage', { key: 'gb:folder' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'gb:settings' }));
    expect(listener).toHaveBeenCalledTimes(4);

    window.dispatchEvent(new StorageEvent('storage', { key: 'gb:jwt' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'tt-global-state' }));
    setPendingReports(USER_ID, [{ notification_id: 1, status: 'sent' }]);
    expect(listener).toHaveBeenCalledTimes(4);
  });
});

describe('Changes made in another tab', () => {
  test('Are told about when they touch the token or the settings, and nothing else', () => {
    const listener = vi.fn();
    addSharedStorageListener(listener);

    window.dispatchEvent(new StorageEvent('storage', { key: 'gb:settings' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'gb:jwt' }));
    expect(listener).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new StorageEvent('storage', { key: 'gb:reports' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'tt-global-state' }));
    // The whole storage has been cleared
    window.dispatchEvent(new StorageEvent('storage'));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
