import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

// What Telegram has corrected the clock of the app by, in seconds
let telegramOffset = 0;

vi.mock('../util/serverTime', () => ({
  getServerTime: () => Math.floor(Date.now() / 1000) + telegramOffset,
}));

const HOUR_MS = 60 * 60 * 1000;
// A laptop set to New York by hand, with the time of Tashkent typed in: ten hours ahead of the real time
const DEVICE_NOW = Date.UTC(2026, 11, 18, 20, 57);
const REAL_NOW = DEVICE_NOW - 10 * HOUR_MS;

async function load() {
  vi.resetModules();

  return import('./clock');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DEVICE_NOW);
  localStorage.clear();
  telegramOffset = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Clock of the server', () => {
  test('Is the one the server tells, whatever the device shows', async () => {
    const { noteServerTime, getServerNow, getDeviceClockLead } = await load();

    noteServerTime(REAL_NOW / 1000);

    expect(getServerNow()).toBe(REAL_NOW);
    expect(getDeviceClockLead()).toBe(10 * HOUR_MS);
  });

  test('Goes on with the time that passes', async () => {
    const { noteServerTime, getServerNow } = await load();
    noteServerTime(REAL_NOW / 1000);

    vi.advanceTimersByTime(90000);

    expect(getServerNow()).toBe(REAL_NOW + 90000);
  });

  test('Is right at once after a reload: the device is as wrong as it was', async () => {
    const before = await load();
    before.noteServerTime(REAL_NOW / 1000);

    const { getServerNow } = await load();

    expect(getServerNow()).toBe(REAL_NOW);
  });

  test('Is the clock Telegram gives the app until the server has told its own', async () => {
    telegramOffset = -36000;
    const { getServerNow, getDeviceClockLead } = await load();

    expect(getServerNow()).toBe(REAL_NOW);
    expect(getDeviceClockLead()).toBe(10 * HOUR_MS);
  });

  test('Is the clock of the device when nobody has corrected it', async () => {
    const { getServerNow, getDeviceClockLead } = await load();

    expect(getServerNow()).toBe(DEVICE_NOW);
    expect(getDeviceClockLead()).toBe(0);
  });

  test('Goes back to the clock of Telegram with a server that tells none, a reload included', async () => {
    const before = await load();
    before.noteServerTime(REAL_NOW / 1000);
    before.noteServerTime(undefined);
    expect(before.getServerNow()).toBe(DEVICE_NOW);

    const { getServerNow } = await load();
    expect(getServerNow()).toBe(DEVICE_NOW);
    expect(localStorage.getItem('gb:clock')).toBeNull();
  });

  test('Writes what it keeps only when the device has moved against the server', async () => {
    const { noteServerTime } = await load();
    noteServerTime(REAL_NOW / 1000);
    const stored = localStorage.getItem('gb:clock');

    // The next read of the config, five minutes later: the answer took two seconds longer to arrive
    vi.advanceTimersByTime(5 * 60 * 1000 + 2000);
    noteServerTime(REAL_NOW / 1000 + 5 * 60);
    expect(localStorage.getItem('gb:clock')).toBe(stored);

    // The seller has set the clock of the device right
    vi.setSystemTime(REAL_NOW + 10 * 60 * 1000);
    noteServerTime(REAL_NOW / 1000 + 10 * 60);
    expect(localStorage.getItem('gb:clock')).toBe('{"offsetMs":0}');
  });
});
