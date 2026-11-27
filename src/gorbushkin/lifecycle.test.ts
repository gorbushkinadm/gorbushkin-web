import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  globalCallbacks: [] as ((global: unknown) => void)[],
  state: undefined as any,
}));

vi.mock('../lib/teact/teactn', () => ({
  addCallback: (cb: (global: unknown) => void) => {
    mocks.globalCallbacks.push(cb);
  },
}));
vi.mock('../global', () => ({ getGlobal: () => mocks.state }));
// Fails on a state without tabs, as the real selector does
vi.mock('../global/selectors', () => ({
  selectTabState: (global: { byTabId: Record<number, unknown> }, tabId: number) => global.byTabId[tabId],
}));
vi.mock('../util/establishMultitabRole', () => ({ getCurrentTabId: () => 1 }));
vi.mock('./log', () => ({ logGb: () => {} }));

const START_DELAY_MS = 1500;
const READY = {
  byTabId: { 1: { isMasterTab: true } },
  auth: { state: 'authorizationStateReady' },
  currentUserId: '1000',
  isSynced: true,
  connectionState: 'connectionStateReady',
};

type LockCallback = () => Promise<void>;

// Grants the lock to one holder at a time, in the order of the requests, as the browser does
function createLocks() {
  let tail = Promise.resolve();

  return {
    request: (name: string, { signal }: { signal: AbortSignal }, callback: LockCallback) => (
      new Promise<void>((resolve, reject) => {
        let isGranted = false;
        signal.addEventListener('abort', () => {
          if (!isGranted) reject(new DOMException('The request was aborted', 'AbortError'));
        });

        tail = tail.then(async () => {
          if (signal.aborted) return;

          isGranted = true;
          await callback();
          resolve();
        });
      })
    ),
  };
}

function setState(overrides: Record<string, unknown> = {}) {
  mocks.state = { ...READY, ...overrides };
  mocks.globalCallbacks.forEach((cb) => cb(mocks.state));
}

async function init(overrides?: Record<string, unknown>) {
  vi.resetModules();
  mocks.globalCallbacks.length = 0;
  mocks.state = { ...READY, ...overrides };

  const lifecycle = await import('./lifecycle');
  const onService = vi.fn();
  const onOnline = vi.fn();
  lifecycle.addServiceListener(onService);
  lifecycle.addOnlineListener(onOnline);
  lifecycle.initLifecycle();

  return { ...lifecycle, onService, onOnline };
}

const wait = (ms = START_DELAY_MS) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: createLocks() });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Start', () => {
  test('Starts a moment after the tab is the master of a signed-in account that is connected and synced', async () => {
    const { getIsServiceActive, getIsOnline, onService } = await init();
    expect(getIsOnline()).toBe(true);

    await wait(START_DELAY_MS - 1);
    expect(getIsServiceActive()).toBe(false);

    await wait(1);
    expect(getIsServiceActive()).toBe(true);
    expect(onService).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['another tab is the master', { byTabId: { 1: { isMasterTab: false } } }],
    ['this tab is not in the state yet', { byTabId: {} }],
    ['the account is not signed in', { auth: { state: 'authorizationStateWaitPhoneNumber' } }],
    ['the account is not known yet', { currentUserId: undefined }],
    ['the account has not caught up', { isSynced: false }],
    ['there is no connection', { connectionState: 'connectionStateConnecting' }],
  ])('Does not start while %s', async (_, overrides) => {
    const { getIsServiceActive } = await init(overrides);

    await wait(10000);
    expect(getIsServiceActive()).toBe(false);

    setState();
    await wait();
    expect(getIsServiceActive()).toBe(true);
  });

  test('Is not called off by a reconnect on its way, only by losing the right to run', async () => {
    const { getIsServiceActive } = await init();

    await wait(500);
    setState({ connectionState: 'connectionStateConnecting', isSynced: false });
    await wait(1000);
    expect(getIsServiceActive()).toBe(true);

    setState({ byTabId: { 1: { isMasterTab: false } } });
    await wait(0);
    expect(getIsServiceActive()).toBe(false);

    setState();
    await wait(500);
    setState({ byTabId: { 1: { isMasterTab: false } } });
    await wait(10000);
    expect(getIsServiceActive()).toBe(false);
  });

  test('Waits quietly for a state the app has not loaded yet', async () => {
    vi.resetModules();
    mocks.globalCallbacks.length = 0;
    mocks.state = {};

    const { initLifecycle, getIsServiceActive, getIsOnline } = await import('./lifecycle');
    initLifecycle();
    await wait(10000);

    expect(getIsServiceActive()).toBe(false);
    expect(getIsOnline()).toBe(false);

    setState();
    await wait();
    expect(getIsServiceActive()).toBe(true);
  });

  test('Waits for a tab that still holds the lock', async () => {
    let letGo!: () => void;
    void navigator.locks.request('gb-service', { signal: new AbortController().signal }, () => (
      new Promise<void>((resolve) => {
        letGo = resolve;
      })
    ));
    const { getIsServiceActive } = await init();

    await wait(10000);
    expect(getIsServiceActive()).toBe(false);

    letGo();
    await wait(0);
    expect(getIsServiceActive()).toBe(true);
  });
});

describe('Reconnects', () => {
  test.each([
    ['the connection drops', { connectionState: 'connectionStateConnecting' }],
    ['the account catches up again', { isSynced: false }],
  ])('Keeps running and tells that Telegram is out of reach when %s', async (_, overrides) => {
    const {
      getIsServiceActive, getIsOnline, onService, onOnline,
    } = await init();
    await wait();
    onOnline.mockClear();

    setState(overrides);
    await wait(60000);
    expect(getIsServiceActive()).toBe(true);
    expect(getIsOnline()).toBe(false);
    expect(onOnline).toHaveBeenCalledTimes(1);

    setState();
    expect(getIsOnline()).toBe(true);
    expect(onOnline).toHaveBeenCalledTimes(2);
    expect(onService).toHaveBeenCalledTimes(1);
  });
});

describe('Stop', () => {
  test.each([
    ['another tab becomes the master', { byTabId: { 1: { isMasterTab: false } } }],
    ['the account logs out', { auth: { state: 'authorizationStateLoggingOut' } }],
  ])('Stops when %s', async (_, overrides) => {
    const { getIsServiceActive, onService } = await init();
    await wait();

    setState(overrides);
    await wait(0);

    expect(getIsServiceActive()).toBe(false);
    expect(onService).toHaveBeenCalledTimes(2);
  });

  test('Stops for the account that has left and starts for the one that has come', async () => {
    const { getIsServiceActive, onService } = await init();
    await wait();

    setState({ currentUserId: '2000' });
    await wait(0);
    expect(getIsServiceActive()).toBe(false);

    await wait();
    expect(getIsServiceActive()).toBe(true);
    expect(onService).toHaveBeenCalledTimes(3);
  });
});
