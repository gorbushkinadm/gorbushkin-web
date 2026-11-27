import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientSettings } from './types';

import {
  addSharedStorageListener,
  clearJwt,
  getCachedSettings,
  getDeviceId,
  getJwt,
  getPendingReports,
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
