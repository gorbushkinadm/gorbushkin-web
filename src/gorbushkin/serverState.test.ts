import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchClientConfig: vi.fn(),
  fetchClientSettings: vi.fn(),
  getJwt: vi.fn(),
  setCachedSettings: vi.fn(),
  setCachedConfig: vi.fn(),
  noteServerTime: vi.fn(),
  storageListeners: [] as (() => void)[],
}));

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: '1000' }) }));
vi.mock('./backend', () => ({
  fetchClientConfig: mocks.fetchClientConfig,
  fetchClientSettings: mocks.fetchClientSettings,
}));
vi.mock('./clock', () => ({ noteServerTime: mocks.noteServerTime }));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./storage', () => ({
  addSharedStorageListener: (listener: () => void) => {
    mocks.storageListeners.push(listener);
  },
  getJwt: mocks.getJwt,
  setCachedSettings: mocks.setCachedSettings,
  setCachedConfig: mocks.setCachedConfig,
}));

const CONFIG = { autoreply: { enabled: true }, ingest: { allowed: true } };
// How long the first answer is waited for before the page says that it has none
const AWAIT_MS = 5000;
const SETTINGS = { autoreply_enabled: true, ingest_enabled: false };
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
// How often the settings are read while the seller keeps the answers switched off
const OFF_REFRESH_INTERVAL_MS = 60 * 1000;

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
    expect(mocks.setCachedConfig).toHaveBeenCalledWith('1000', CONFIG);
    expect(listener).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
  });

  test('Reads every minute while the seller keeps the answers off, to hear of a switch turned in the bot', async () => {
    const { startServerState, getServerSettings, listener } = await load();
    mocks.fetchClientSettings.mockResolvedValue({ ...SETTINGS, autoreply_enabled: false });
    startServerState();
    await flush();
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(1);
    listener.mockClear();

    await vi.advanceTimersByTimeAsync(OFF_REFRESH_INTERVAL_MS - 1);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(1);

    // Still off: the settings alone were read, and nobody was told, so nothing else is asked for
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(2);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();

    // The seller presses the button under a message of the bot: everything is read anew, and told
    mocks.fetchClientSettings.mockResolvedValue(SETTINGS);
    await vi.advanceTimersByTimeAsync(OFF_REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(4);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
    expect(getServerSettings()).toEqual(SETTINGS);
    expect(listener).toHaveBeenCalled();

    // With the answers on, the server is asked as seldom as before
    await vi.advanceTimersByTimeAsync(2 * OFF_REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(4);
  });

  test('A read of the settings that fails while the answers are off changes nothing', async () => {
    const { startServerState, getServerSettings, listener } = await load();
    const off = { ...SETTINGS, autoreply_enabled: false };
    mocks.fetchClientSettings.mockResolvedValue(off);
    startServerState();
    await flush();
    listener.mockClear();

    mocks.fetchClientSettings.mockRejectedValueOnce(new Error('502'));
    await vi.advanceTimersByTimeAsync(OFF_REFRESH_INTERVAL_MS);
    expect(getServerSettings()).toEqual(off);
    expect(listener).not.toHaveBeenCalled();

    // And the next minute it is read again
    await vi.advanceTimersByTimeAsync(OFF_REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(3);
  });

  test.each([
    ['the server has switched the answers off for everybody',
      { autoreply: { enabled: false }, ingest: { allowed: true } }],
    ['they are denied to the account', { autoreply: { enabled: false, denied: true }, ingest: { allowed: true } }],
  ])('Does not read every minute while %s: no button gives them back', async (_, config) => {
    const { startServerState } = await load();
    mocks.fetchClientConfig.mockResolvedValue(config);
    mocks.fetchClientSettings.mockResolvedValue({ ...SETTINGS, autoreply_enabled: false });
    startServerState();
    await flush();

    await vi.advanceTimersByTimeAsync(4 * OFF_REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(1);
  });

  test('Stops reading every minute with the service', async () => {
    const { startServerState, stopServerState } = await load();
    mocks.fetchClientSettings.mockResolvedValue({ ...SETTINGS, autoreply_enabled: false });
    startServerState();
    await flush();

    stopServerState();
    await vi.advanceTimersByTimeAsync(4 * OFF_REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(1);
  });

  test('Tells the clock of the server on with every config, a server that tells none included', async () => {
    const { refreshServerState } = await load();
    mocks.fetchClientConfig.mockResolvedValue({ ...CONFIG, server_time: 1797591427 });

    await refreshServerState();
    expect(mocks.noteServerTime).toHaveBeenLastCalledWith(1797591427);

    mocks.fetchClientConfig.mockResolvedValue(CONFIG);
    await refreshServerState();
    expect(mocks.noteServerTime).toHaveBeenLastCalledWith(undefined);
  });

  test('Waits for the first answer, and no longer once it has come', async () => {
    const { startServerState, getIsServerStateAwaited } = await load();
    expect(getIsServerStateAwaited()).toBe(true);

    startServerState();
    expect(getIsServerStateAwaited()).toBe(true);

    await flush();
    expect(getIsServerStateAwaited()).toBe(false);
  });

  test('Waits no longer for a server that has refused to answer', async () => {
    const { refreshServerState, getIsServerStateAwaited, getServerConfig } = await load();
    mocks.fetchClientConfig.mockRejectedValue(new Error('Network error'));

    await refreshServerState();

    expect(getServerConfig()).toBeUndefined();
    expect(getIsServerStateAwaited()).toBe(false);
  });

  test('Gives up the wait for a server that is silent, and tells whoever shows the settings', async () => {
    const { startServerState, getIsServerStateAwaited, listener } = await load();
    mocks.fetchClientConfig.mockReturnValue(new Promise(() => {}));
    startServerState();
    listener.mockClear();

    await vi.advanceTimersByTimeAsync(AWAIT_MS - 1);
    expect(getIsServerStateAwaited()).toBe(true);
    expect(listener).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2);
    expect(getIsServerStateAwaited()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('Gives up the same wait when a window has asked before the service started', async () => {
    const { refreshServerState, getIsServerStateAwaited, listener } = await load();
    mocks.fetchClientConfig.mockReturnValue(new Promise(() => {}));
    void refreshServerState();

    await vi.advanceTimersByTimeAsync(AWAIT_MS + 1);

    expect(getIsServerStateAwaited()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['was silent', () => new Promise(() => {})],
    ['refused to answer', () => Promise.reject(new Error('Network error'))],
  ])('Does not wait anew at the start of the service for a server that %s a moment ago', async (_, answer) => {
    const { refreshServerState, startServerState, getIsServerStateAwaited } = await load();
    mocks.fetchClientConfig.mockImplementation(answer);
    // The bar asks by itself before the service starts
    void refreshServerState();
    await vi.advanceTimersByTimeAsync(AWAIT_MS + 1);
    expect(getIsServerStateAwaited()).toBe(false);

    startServerState();

    expect(getIsServerStateAwaited()).toBe(false);
  });

  test('Waits on from the start of the service while the answer the bar asked for is still on its way', async () => {
    const { refreshServerState, startServerState, getIsServerStateAwaited } = await load();
    mocks.fetchClientConfig.mockReturnValue(new Promise(() => {}));
    void refreshServerState();
    await vi.advanceTimersByTimeAsync(AWAIT_MS - 1000);

    startServerState();
    await vi.advanceTimersByTimeAsync(AWAIT_MS - 1);
    expect(getIsServerStateAwaited()).toBe(true);

    await vi.advanceTimersByTimeAsync(2);
    expect(getIsServerStateAwaited()).toBe(false);
  });

  test('Waits again when the service starts or stops, which forgets what was known', async () => {
    const { startServerState, stopServerState, getIsServerStateAwaited } = await load();
    startServerState();
    await flush();
    expect(getIsServerStateAwaited()).toBe(false);

    stopServerState();
    expect(getIsServerStateAwaited()).toBe(true);

    startServerState();
    expect(getIsServerStateAwaited()).toBe(true);
    await flush();
    expect(getIsServerStateAwaited()).toBe(false);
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
