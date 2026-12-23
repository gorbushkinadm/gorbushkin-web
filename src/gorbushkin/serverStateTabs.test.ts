import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientSettings } from './types';

// Two tabs of one account, of different builds: the settings go between them through the real storage

const USER_ID = '1000';
const SETTINGS_KEY = `gb:settings:${USER_ID}`;
const MAX_TURNS = 20;

const mocks = vi.hoisted(() => ({
  fetchClientConfig: vi.fn(),
  fetchClientSettings: vi.fn(),
}));

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: '1000' }) }));
vi.mock('./backend', () => ({
  fetchClientConfig: mocks.fetchClientConfig,
  fetchClientSettings: mocks.fetchClientSettings,
}));
vi.mock('./clock', () => ({ noteServerTime: () => {} }));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./session', () => ({ renewSession: () => {} }));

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
const CONFIG = {
  autoreply: {
    enabled: true, min_interval_seconds: 3, max_age_seconds: 900, protocol: 4,
  },
  ingest: {
    allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
  },
};

const flush = () => vi.advanceTimersByTimeAsync(0);

// The copy a tab of another build keeps: the same answer of the server with a field this build drops
function buildOtherCopy(settings: GbClientSettings) {
  return JSON.stringify({ userId: USER_ID, settings: { ...settings, of_another_build: true } });
}

// The other tab, of a build that writes its copy after every read, as every build before this one did.
// Whenever this tab replaces the copy, the browser wakes that one: it reads the server and puts its own
// copy back, which wakes this tab. Answers with how many times that tab was woken.
async function runOtherTab(getSettings: () => GbClientSettings) {
  let turns = 0;
  for (; turns < MAX_TURNS; turns++) {
    await flush();

    const otherCopy = buildOtherCopy(getSettings());
    // The copy is that tab's own: nothing has woken it
    if (localStorage.getItem(SETTINGS_KEY) === otherCopy) break;

    localStorage.setItem(SETTINGS_KEY, otherCopy);
    window.dispatchEvent(new StorageEvent('storage', { key: SETTINGS_KEY }));
  }

  return turns;
}

// The tab of this build. It listens to the storage of the window for as long as its service runs, and
// the window outlives the case: the service is stopped when the case ends.
let stopLoaded: NoneToVoidFunction | undefined;

async function load() {
  vi.resetModules();
  const storage = await import('./storage');
  storage.setJwt(USER_ID, 'jwt');

  const serverState = await import('./serverState');
  stopLoaded = serverState.stopServerState;

  return serverState;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  mocks.fetchClientConfig.mockResolvedValue(CONFIG);
  mocks.fetchClientSettings.mockResolvedValue(SETTINGS);
});

afterEach(() => {
  stopLoaded?.();
  stopLoaded = undefined;
  vi.useRealTimers();
});

describe('Two tabs of different builds', () => {
  // Each replaced the copy of the other after every read, and each write woke the other: two requests a
  // turn from each tab, for as long as both stayed open
  test('Do not wake each other for ever over the same settings', async () => {
    const { startServerState } = await load();
    startServerState();

    const turns = await runOtherTab(() => SETTINGS);

    // This tab wrote what it had learned at its start, was woken once by the copy of the other, read
    // the server, found nothing new and wrote nothing
    expect(turns).toBe(1);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(SETTINGS_KEY)).toBe(buildOtherCopy(SETTINGS));
  });

  test('Settle again after the server has changed the settings: one more turn, and no more', async () => {
    const { startServerState, refreshServerState, getServerSettings } = await load();
    startServerState();
    await runOtherTab(() => SETTINGS);
    const changed = { ...SETTINGS, autoreply_enabled: false };
    mocks.fetchClientSettings.mockResolvedValue(changed);
    mocks.fetchClientSettings.mockClear();

    await refreshServerState();
    const turns = await runOtherTab(() => changed);

    expect(turns).toBe(1);
    expect(getServerSettings()).toEqual(changed);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(2);
  });
});
