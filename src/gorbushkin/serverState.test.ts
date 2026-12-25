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
  renewSession: vi.fn(),
  getIsJwtLost: vi.fn(),
  storageListeners: [] as ((userId?: string) => void)[],
  jwtListeners: [] as ((userId?: string) => void)[],
}));

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: '1000' }) }));
vi.mock('./backend', () => ({
  fetchClientConfig: mocks.fetchClientConfig,
  fetchClientSettings: mocks.fetchClientSettings,
}));
vi.mock('./clock', () => ({ noteServerTime: mocks.noteServerTime }));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./session', () => ({ renewSession: mocks.renewSession }));
vi.mock('./storage', () => ({
  addJwtListener: (listener: (userId?: string) => void) => {
    mocks.jwtListeners.push(listener);
  },
  addSharedStorageListener: (listener: (userId?: string) => void) => {
    mocks.storageListeners.push(listener);
  },
  getIsJwtLost: mocks.getIsJwtLost,
  getJwt: mocks.getJwt,
  setCachedSettings: mocks.setCachedSettings,
  setCachedConfig: mocks.setCachedConfig,
}));

const CONFIG = { autoreply: { enabled: true }, ingest: { allowed: true } };
// The answers are paid for, and the seller has not paid
const UNPAID = { autoreply: { enabled: false, denied: true, unpaid: true }, ingest: { allowed: true } };
// How long the first answer is waited for before the page says that it has none
const AWAIT_MS = 5000;
const SETTINGS = { autoreply_enabled: true, ingest_enabled: false };
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
// How often the settings are read while the seller keeps the answers switched off
const OFF_REFRESH_INTERVAL_MS = 60 * 1000;

async function load() {
  vi.resetModules();
  mocks.storageListeners.length = 0;
  mocks.jwtListeners.length = 0;

  const serverState = await import('./serverState');
  const listener = vi.fn();
  serverState.addServerStateListener(listener);

  return { ...serverState, listener };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

// Another tab has written the token or the settings of an account: of this one, unless the case says
// otherwise
function writeFromAnotherTab(userId = '1000') {
  mocks.storageListeners.forEach((listener) => listener(userId));
}

// The token of an account has been received, refused or taken away, in this tab or in another
function tellOfToken(userId = '1000') {
  mocks.jwtListeners.forEach((listener) => listener(userId));
}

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
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);
  });

  // The bot promises that the answers go on by themselves once he has paid. They used to be given back
  // with the read every five minutes, and the client of a seller who had just paid was silent till then.
  test.each([
    ['whose switch is on', SETTINGS],
    ['whose switch is off', { ...SETTINGS, autoreply_enabled: false }],
  ])('Reads every minute whether a seller has paid, one %s', async (_, settings) => {
    const { startServerState, getServerConfig, listener } = await load();
    mocks.fetchClientConfig.mockResolvedValue(UNPAID);
    mocks.fetchClientSettings.mockResolvedValue(settings);
    startServerState();
    await flush();
    expect(getServerConfig()).toEqual(UNPAID);
    listener.mockClear();

    // Not yet: the config alone was read, and nobody was told
    await vi.advanceTimersByTimeAsync(OFF_REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();

    // Paid: everything is read anew, and told
    mocks.fetchClientConfig.mockResolvedValue(CONFIG);
    await vi.advanceTimersByTimeAsync(OFF_REFRESH_INTERVAL_MS);
    expect(getServerConfig()).toEqual(CONFIG);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(4);
    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenCalled();

    // From then on the config is read as seldom as anybody's
    await vi.advanceTimersByTimeAsync(2 * OFF_REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(4);
  });

  test('A read of the config that fails while the payment is waited for changes nothing', async () => {
    const { startServerState, getServerConfig, listener } = await load();
    mocks.fetchClientConfig.mockResolvedValue(UNPAID);
    startServerState();
    await flush();
    listener.mockClear();

    mocks.fetchClientConfig.mockRejectedValueOnce(new Error('502'));
    await vi.advanceTimersByTimeAsync(OFF_REFRESH_INTERVAL_MS);
    expect(getServerConfig()).toEqual(UNPAID);
    expect(listener).not.toHaveBeenCalled();

    // And the next minute it is read again
    await vi.advanceTimersByTimeAsync(OFF_REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(3);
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

describe('The copy of the settings the other tabs read', () => {
  // Every write wakes the other tabs, and they read the server. Two tabs of different builds keep
  // different fields of the same answer: written after every read, the two copies replaced each other
  // for as long as both tabs stayed open, two requests a turn each.
  test('Is written when the tab learns something, and not after a read that brought what it knew', async () => {
    const { startServerState } = await load();
    mocks.fetchClientConfig.mockResolvedValue({ ...CONFIG, server_time: 1797591427 });
    startServerState();
    await flush();
    expect(mocks.setCachedSettings).toHaveBeenCalledTimes(1);
    expect(mocks.setCachedConfig).toHaveBeenCalledTimes(1);

    // Another tab has written its own copy of the same settings
    writeFromAnotherTab();
    await flush();
    // The clock of the server is another one in every answer, and is no news
    mocks.fetchClientConfig.mockResolvedValue({ ...CONFIG, server_time: 1797591727 });
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);

    expect(mocks.fetchClientSettings).toHaveBeenCalledTimes(3);
    expect(mocks.setCachedSettings).toHaveBeenCalledTimes(1);
    expect(mocks.setCachedConfig).toHaveBeenCalledTimes(1);
  });

  test('Is written again when the server says something else', async () => {
    const { startServerState } = await load();
    startServerState();
    await flush();

    const changed = { ...SETTINGS, autoreply_enabled: false };
    mocks.fetchClientSettings.mockResolvedValue(changed);
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.setCachedSettings).toHaveBeenLastCalledWith('1000', changed);
    expect(mocks.setCachedSettings).toHaveBeenCalledTimes(2);
    expect(mocks.setCachedConfig).toHaveBeenCalledTimes(1);

    const denied = { autoreply: { enabled: false, denied: true }, ingest: { allowed: true } };
    mocks.fetchClientConfig.mockResolvedValue(denied);
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.setCachedConfig).toHaveBeenLastCalledWith('1000', denied);
    expect(mocks.setCachedSettings).toHaveBeenCalledTimes(2);
  });

  test('Is written by a service that starts anew: what it knew before is forgotten', async () => {
    const { startServerState, stopServerState } = await load();
    startServerState();
    await flush();
    stopServerState();

    startServerState();
    await flush();

    expect(mocks.setCachedSettings).toHaveBeenCalledTimes(2);
  });

  test('What a tab of another account writes is not read for this one', async () => {
    const { startServerState } = await load();
    startServerState();
    await flush();

    writeFromAnotherTab('2000');
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);

    writeFromAnotherTab();
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
  });
});

describe('Settings a save was answered with', () => {
  const SAVED = { ...SETTINGS, ingest_enabled: true };

  // The read that follows a save may fail, and the page went on showing what was there before the save
  test('Are shown and told to the other tabs at once, whatever becomes of the read after the save', async () => {
    const {
      startServerState, noteSavedSettings, refreshServerState, getServerSettings, getServerConfig, listener,
    } = await load();
    startServerState();
    await flush();
    listener.mockClear();

    noteSavedSettings(SAVED);

    expect(getServerSettings()).toEqual(SAVED);
    expect(getServerConfig()).toEqual(CONFIG);
    expect(mocks.setCachedSettings).toHaveBeenLastCalledWith('1000', SAVED);
    expect(listener).toHaveBeenCalledTimes(1);

    mocks.fetchClientSettings.mockRejectedValue(new Error('Network error'));
    await refreshServerState();
    expect(getServerSettings()).toEqual(SAVED);
  });

  test('Are not replaced by the answer to a read that was asked before the save', async () => {
    const { startServerState, noteSavedSettings, getServerSettings } = await load();
    startServerState();
    await flush();
    let answer: (settings: object) => void = () => {};
    mocks.fetchClientSettings.mockReturnValueOnce(new Promise((resolve) => {
      answer = resolve;
    }));
    writeFromAnotherTab();

    noteSavedSettings(SAVED);
    answer(SETTINGS);
    await flush();

    expect(getServerSettings()).toEqual(SAVED);
  });

  test('Are no news when they are what the tab knew', async () => {
    const { startServerState, noteSavedSettings, listener } = await load();
    startServerState();
    await flush();
    listener.mockClear();
    mocks.setCachedSettings.mockClear();

    noteSavedSettings({ ...SETTINGS });

    expect(mocks.setCachedSettings).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  test('Are nobody\'s when the account is bound no more', async () => {
    const { noteSavedSettings, getServerSettings } = await load();
    mocks.getJwt.mockReturnValue(undefined);

    noteSavedSettings(SAVED);

    expect(getServerSettings()).toBeUndefined();
    expect(mocks.setCachedSettings).not.toHaveBeenCalled();
  });
});

describe('The token of the account', () => {
  const RENEWING_CONFIG = { ...CONFIG, session: { lifetime_days: 180 } };

  test('Is kept fresh by the tab of the service, with every config it reads', async () => {
    const { startServerState } = await load();
    mocks.fetchClientConfig.mockResolvedValue(RENEWING_CONFIG);

    startServerState();
    await flush();
    expect(mocks.renewSession.mock.calls).toEqual([[RENEWING_CONFIG]]);

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.renewSession).toHaveBeenCalledTimes(2);
  });

  test('Is left to that tab by a tab that only shows the settings', async () => {
    const { watchServerState, refreshServerState } = await load();
    mocks.fetchClientConfig.mockResolvedValue(RENEWING_CONFIG);
    watchServerState();

    await refreshServerState();
    writeFromAnotherTab();
    await flush();

    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
    expect(mocks.renewSession).not.toHaveBeenCalled();
  });

  // The server has said that the account is deleted, to some request of this very tab. The tab went on
  // showing what the server had told before, "the answers work", until its next read, minutes later
  test('Taken away in this tab with nothing left in its place, takes what the server told with it', async () => {
    const {
      getServerConfig, getServerSettings, listener, startServerState,
    } = await load();
    startServerState();
    await flush();
    expect(getServerConfig()).toEqual(CONFIG);
    listener.mockClear();

    mocks.getJwt.mockReturnValue(undefined);
    mocks.getIsJwtLost.mockReturnValue(false);
    tellOfToken();

    expect(getServerConfig()).toBeUndefined();
    expect(getServerSettings()).toBeUndefined();
    expect(listener).toHaveBeenCalled();
    // Nothing is asked with no token to ask with
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);
  });

  test('Refused and asked for anew, leaves what the server told while the account is bound again', async () => {
    const { getServerConfig, listener, startServerState } = await load();
    startServerState();
    await flush();
    listener.mockClear();

    mocks.getJwt.mockReturnValue(undefined);
    mocks.getIsJwtLost.mockReturnValue(true);
    tellOfToken();

    expect(getServerConfig()).toEqual(CONFIG);
    expect(listener).not.toHaveBeenCalled();
  });

  test.each([
    ['received', '1000', 'jwt'],
    ['taken away from another account of this browser', '2000', undefined],
  ])('A token that is %s changes nothing of what is known', async (_, userId, jwt) => {
    const { getServerConfig, listener, startServerState } = await load();
    startServerState();
    await flush();
    listener.mockClear();

    mocks.getJwt.mockImplementation((id: string) => (id === '1000' && userId !== '1000' ? 'jwt' : jwt));
    mocks.getIsJwtLost.mockReturnValue(false);
    tellOfToken(userId);

    expect(getServerConfig()).toEqual(CONFIG);
    expect(listener).not.toHaveBeenCalled();
  });

  test('Taken away while nothing is known tells nobody anything', async () => {
    const { listener } = await load();

    mocks.getJwt.mockReturnValue(undefined);
    mocks.getIsJwtLost.mockReturnValue(false);
    tellOfToken();

    expect(listener).not.toHaveBeenCalled();
  });
});

// With nothing known of the account the client does nothing at all: it answers nobody, and the bar has
// no switch to show. The next read used to come with the interval, so one request lost at the start of
// the page cost the seller the answers of five minutes
describe('A first read that failed', () => {
  const RETRY_DELAYS_MS = [3000, 6000, 12000, 24000, 48000];
  const RETRY_MAX_DELAY_MS = 60000;

  test('Is made again in three seconds, then less and less often, until the server answers', async () => {
    const { startServerState, getServerSettings, listener } = await load();
    mocks.fetchClientConfig.mockRejectedValue(new Error('Network error'));
    startServerState();
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);

    for (const [index, delay] of RETRY_DELAYS_MS.entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(index + 2);
    }

    // And once a minute from then on
    await vi.advanceTimersByTimeAsync(RETRY_MAX_DELAY_MS - 1);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(6);
    expect(getServerSettings()).toBeUndefined();

    mocks.fetchClientConfig.mockResolvedValue(CONFIG);
    listener.mockClear();
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(7);
    expect(getServerSettings()).toEqual(SETTINGS);
    expect(listener).toHaveBeenCalledTimes(1);

    // The server has answered: the next read is the one of the interval
    await vi.advanceTimersByTimeAsync(2 * RETRY_MAX_DELAY_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(7);
  });

  test('Starts from three seconds again after the server has answered once', async () => {
    const { startServerState, stopServerState } = await load();
    mocks.fetchClientConfig.mockRejectedValue(new Error('Network error'));
    startServerState();
    await flush();
    await vi.advanceTimersByTimeAsync(3000 + 6000);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(3);

    // The service starts anew, as it does when the tab takes it over
    stopServerState();
    startServerState();
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(3000);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(5);
  });

  test('Is not hurried when the last answers are kept: the client goes on by them', async () => {
    const { startServerState, getServerSettings } = await load();
    startServerState();
    await flush();

    mocks.fetchClientConfig.mockRejectedValue(new Error('Network error'));
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS - 1);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
    expect(getServerSettings()).toEqual(SETTINGS);
  });

  test('A read that something else has started stands for the one that was planned', async () => {
    const { startServerState } = await load();
    mocks.fetchClientConfig.mockRejectedValue(new Error('Network error'));
    startServerState();
    await flush();

    await vi.advanceTimersByTimeAsync(1000);
    writeFromAnotherTab();
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);

    // Not at the third second, when the first failure would have been followed
    await vi.advanceTimersByTimeAsync(5999);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(3);
  });

  test('Is made again in a tab that only shows the settings', async () => {
    const { watchServerState, refreshServerState, getServerSettings } = await load();
    mocks.fetchClientSettings.mockRejectedValueOnce(new Error('Network error'));
    const stopWatching = watchServerState();

    await refreshServerState();
    expect(getServerSettings()).toBeUndefined();

    await vi.advanceTimersByTimeAsync(3000);
    expect(getServerSettings()).toEqual(SETTINGS);
    stopWatching();
  });

  test('Is not made again where nobody acts on the answer', async () => {
    const { watchServerState, refreshServerState } = await load();
    mocks.fetchClientConfig.mockRejectedValue(new Error('Network error'));

    // Neither the service nor a window of the settings
    await refreshServerState();
    await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_DELAY_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);

    // The window was closed while the read was planned
    const stopWatching = watchServerState();
    await refreshServerState();
    stopWatching();
    await vi.advanceTimersByTimeAsync(3000);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_DELAY_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(3);
  });

  test('Is not made again for a token the server has refused, nor once the service has stopped', async () => {
    const { startServerState, stopServerState } = await load();
    mocks.fetchClientConfig.mockImplementation(() => {
      mocks.getJwt.mockReturnValue(undefined);
      return Promise.reject(new Error('Unauthorized'));
    });
    startServerState();
    await flush();
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS - 1);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);
    stopServerState();

    mocks.getJwt.mockReturnValue('jwt');
    mocks.fetchClientConfig.mockRejectedValue(new Error('Network error'));
    startServerState();
    await flush();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
    stopServerState();
    await vi.advanceTimersByTimeAsync(10 * RETRY_MAX_DELAY_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
  });
});

// Such a tab hears of every change from the tab of the service. Where no tab runs the service, nothing
// told it that the server had switched the answers off or taken them from the seller: it went on showing
// them as working until the page was loaded anew
describe('A tab that shows the settings and runs no service', () => {
  function setHidden(isHidden: boolean) {
    Object.defineProperty(document, 'hidden', { value: isHidden, configurable: true });
  }

  afterEach(() => {
    setHidden(false);
  });

  test('Asks the server by itself every five minutes while somebody looks at it', async () => {
    const { watchServerState, refreshServerState, getServerConfig } = await load();
    const stopWatching = watchServerState();
    await refreshServerState();
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);

    const denied = { autoreply: { enabled: false, denied: true }, ingest: { allowed: true } };
    mocks.fetchClientConfig.mockResolvedValue(denied);
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS - 1);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(getServerConfig()).toEqual(denied);

    // Nobody looks at a tab that is hidden
    setHidden(true);
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(3);

    stopWatching();
    await vi.advanceTimersByTimeAsync(3 * REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(3);
  });

  test('Asks once for however many places show the settings, until the last of them is gone', async () => {
    const { watchServerState } = await load();
    const stopFirst = watchServerState();
    const stopSecond = watchServerState();

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(1);

    stopFirst();
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);

    stopSecond();
    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
  });

  test('Leaves the asking to the service where it runs', async () => {
    const { startServerState, watchServerState } = await load();
    startServerState();
    watchServerState();
    await flush();

    await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS);
    expect(mocks.fetchClientConfig).toHaveBeenCalledTimes(2);
  });
});

describe('A change the client itself had the server make in the settings', () => {
  // A folder of the answers that is gone from Telegram takes the seller's switch with it, and the read
  // that follows may fail
  test('Is kept at once and told to the other tabs, whatever becomes of the read after it', async () => {
    const {
      startServerState, noteSettingsChange, refreshServerState, getServerSettings, listener,
    } = await load();
    mocks.fetchClientSettings.mockResolvedValue({ ...SETTINGS, folder_enabled: true });
    startServerState();
    await flush();
    listener.mockClear();

    noteSettingsChange({ folder_enabled: false });

    const changed = { ...SETTINGS, folder_enabled: false };
    expect(getServerSettings()).toEqual(changed);
    expect(mocks.setCachedSettings).toHaveBeenLastCalledWith('1000', changed);
    expect(listener).toHaveBeenCalledTimes(1);

    mocks.fetchClientSettings.mockRejectedValue(new Error('Network error'));
    await refreshServerState();
    expect(getServerSettings()).toEqual(changed);
  });

  test('Is nothing to keep while no settings are known', async () => {
    const { noteSettingsChange, getServerSettings, listener } = await load();

    noteSettingsChange({ folder_enabled: false });

    expect(getServerSettings()).toBeUndefined();
    expect(mocks.setCachedSettings).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });
});
