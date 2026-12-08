import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchClientConfig: vi.fn(),
  fetchClientSettings: vi.fn(),
  getJwt: vi.fn(),
  setCachedSettings: vi.fn(),
  storageListeners: [] as (() => void)[],
}));

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: '1000' }) }));
vi.mock('./backend', () => ({
  fetchClientConfig: mocks.fetchClientConfig,
  fetchClientSettings: mocks.fetchClientSettings,
}));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./storage', () => ({
  addSharedStorageListener: (listener: () => void) => {
    mocks.storageListeners.push(listener);
  },
  getJwt: mocks.getJwt,
  setCachedSettings: mocks.setCachedSettings,
}));

const CONFIG = { autoreply: { enabled: true }, ingest: { allowed: true } };
const SETTINGS = { autoreply_enabled: true, ingest_enabled: false };
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

async function load() {
  vi.resetModules();
  mocks.storageListeners.length = 0;

  const serverState = await import('./serverState');
  const listener = vi.fn();
  serverState.addServerStateListener(listener);

  return { ...serverState, listener };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();

  mocks.getJwt.mockReturnValue('jwt');
  mocks.fetchClientConfig.mockResolvedValue(CONFIG);
  mocks.fetchClientSettings.mockResolvedValue(SETTINGS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Server state', () => {
  test('Is read at the start and every five minutes, and kept for the account', async () => {
    const {
      startServerState, getServerConfig, getServerSettings, listener,
    } = await load();

    startServerState();
    await flush();

    expect(getServerConfig()).toEqual(CONFIG);
    expect(getServerSettings()).toEqual(SETTINGS);
    expect(mocks.setCachedSettings).toHaveBeenCalledWith('1000', SETTINGS);
    expect(listener).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
  });

  test('Starts from nothing, whatever the window has read before the start', async () => {
    const { refreshServerState, startServerState, getServerSettings } = await load();
    await refreshServerState();
    expect(getServerSettings()).toEqual(SETTINGS);

    mocks.fetchClientSettings.mockResolvedValue({ ...SETTINGS, ingest_enabled: true });
    startServerState();
    expect(getServerSettings()).toBeUndefined();

    await flush();
    expect(getServerSettings()).toEqual({ ...SETTINGS, ingest_enabled: true });
  });

  test('Keeps the last answers when the server does not answer', async () => {
    const { startServerState, getServerSettings } = await load();
    startServerState();
    await flush();

    mocks.fetchClientSettings.mockRejectedValue(new Error('Network error'));
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);

    expect(getServerSettings()).toEqual(SETTINGS);
  });

  test('Knows nothing while the account is not bound, and forgets everything with the token', async () => {
    const { refreshServerState, getServerConfig } = await load();

    mocks.getJwt.mockReturnValue(undefined);
    await refreshServerState();
    expect(mocks.fetchClientConfig).not.toHaveBeenCalled();

    mocks.getJwt.mockReturnValue('jwt');
    await refreshServerState();
    expect(getServerConfig()).toEqual(CONFIG);

    // The server has rejected the token, and the request layer has dropped it
    mocks.fetchClientConfig.mockImplementation(() => {
      mocks.getJwt.mockReturnValue(undefined);
      return Promise.reject(new Error('Unauthorized'));
    });
    await refreshServerState();
    expect(getServerConfig()).toBeUndefined();
  });

  test('Forgets everything at the stop', async () => {
    const {
      startServerState, stopServerState, getServerConfig, listener,
    } = await load();
    startServerState();
    await flush();

    stopServerState();

    expect(getServerConfig()).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 2);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);
  });

  test('Reads again at once when another tab saves the settings or binds the account, while it runs', async () => {
    const { startServerState, stopServerState } = await load();

    mocks.storageListeners.forEach((listener) => listener());
    await flush();
    expect(mocks.fetchClientConfig).not.toHaveBeenCalled();

    startServerState();
    await flush();
    mocks.storageListeners.forEach((listener) => listener());
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);

    stopServerState();
    mocks.storageListeners.forEach((listener) => listener());
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
  });

  test('Reads again when another tab writes, for what shows the settings in a tab without the service', async () => {
    const { watchServerState, getServerSettings } = await load();

    const stopFirst = watchServerState();
    const stopSecond = watchServerState();
    // Watching reads nothing by itself: what shows the settings asks for them
    await flush();
    expect(mocks.fetchClientConfig).not.toHaveBeenCalled();

    mocks.storageListeners.forEach((listener) => listener());
    await flush();
    expect(getServerSettings()).toEqual(SETTINGS);

    stopFirst();
    mocks.storageListeners.forEach((listener) => listener());
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);

    stopSecond();
    mocks.storageListeners.forEach((listener) => listener());
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
  });
});
