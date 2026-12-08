import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const USER_ID = '1000';
const BOUND = { isBound: true };
const REFUSED = { isBound: false, error: 'serverUnavailable' };
const NOT_READY = { isBound: false, error: 'notReady' };

const mocks = {
  bindToBot: vi.fn(),
};
const onlineListeners = new Set<() => void>();
let jwt: string | undefined;
let isOnline = true;

// The module keeps the attempt in its own variables, so every case loads it anew
async function load(canBindSilently = true) {
  vi.resetModules();
  vi.doMock('../global', () => ({ getGlobal: () => ({ currentUserId: USER_ID }) }));
  vi.doMock('./binding', () => ({ bindToBot: mocks.bindToBot, CAN_BIND_SILENTLY: canBindSilently }));
  vi.doMock('./lifecycle', () => ({
    addOnlineListener: (listener: () => void) => {
      onlineListeners.add(listener);

      return () => {
        onlineListeners.delete(listener);
      };
    },
    getIsOnline: () => isOnline,
  }));
  vi.doMock('./storage', () => ({ getJwt: (userId: string) => (userId === USER_ID ? jwt : undefined) }));

  return import('./autoBinding');
}

function setOnline(isNowOnline: boolean) {
  isOnline = isNowOnline;
  Array.from(onlineListeners).forEach((listener) => listener());
}

// An attempt that ends when the case says so
function holdBinding() {
  let finish: (result: object) => void = () => {};
  mocks.bindToBot.mockReturnValueOnce(new Promise<object>((resolve) => {
    finish = resolve;
  }));

  return (result: object) => finish(result);
}

// Lets the module read the end of an attempt
function waitForTurn() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve);
  });
}

beforeEach(() => {
  jwt = undefined;
  isOnline = true;
  onlineListeners.clear();
  mocks.bindToBot.mockReset();
  mocks.bindToBot.mockResolvedValue(REFUSED);
});

afterEach(() => {
  vi.resetModules();
});

describe('Binding of an account by the client itself', () => {
  test('Binds an account that is not bound as soon as the service runs, with no message to the bot', async () => {
    const { addAutoBindingListener, getIsAutoBindingAhead, startAutoBinding } = await load();
    const listener = vi.fn();
    addAutoBindingListener(listener);
    const finishBinding = holdBinding();

    expect(getIsAutoBindingAhead()).toBe(false);
    startAutoBinding();

    expect(mocks.bindToBot).toHaveBeenCalledTimes(1);
    // `/login` is written only when the seller asks for it
    expect(mocks.bindToBot).toHaveBeenCalledWith({ canSendLogin: false });
    expect(getIsAutoBindingAhead()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    jwt = 'jwt';
    finishBinding(BOUND);

    await vi.waitFor(() => expect(getIsAutoBindingAhead()).toBe(false));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(onlineListeners.size).toBe(0);
  });

  test.each([
    ['an account that is bound', true, 'jwt'],
    ['a build that names no Mini App', false, undefined],
  ])('Leaves %s alone', async (_, canBindSilently, token) => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load(canBindSilently);
    jwt = token;

    startAutoBinding();

    expect(mocks.bindToBot).not.toHaveBeenCalled();
    expect(getIsAutoBindingAhead()).toBe(false);
    expect(onlineListeners.size).toBe(0);
  });

  test('Waits for the connection with Telegram', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    isOnline = false;

    startAutoBinding();

    expect(mocks.bindToBot).not.toHaveBeenCalled();
    expect(getIsAutoBindingAhead()).toBe(true);

    setOnline(true);

    expect(mocks.bindToBot).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(getIsAutoBindingAhead()).toBe(false));
  });

  test('Has one try per start of the service: a refusal is not asked about again', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();

    startAutoBinding();
    await vi.waitFor(() => expect(getIsAutoBindingAhead()).toBe(false));

    setOnline(false);
    setOnline(true);

    expect(mocks.bindToBot).toHaveBeenCalledTimes(1);
    expect(onlineListeners.size).toBe(0);
  });

  test('Tries again when the connection was lost under the attempt', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    const finishBinding = holdBinding();
    mocks.bindToBot.mockResolvedValueOnce(BOUND);

    startAutoBinding();
    setOnline(false);
    finishBinding(NOT_READY);
    await waitForTurn();

    expect(getIsAutoBindingAhead()).toBe(true);
    expect(mocks.bindToBot).toHaveBeenCalledTimes(1);

    setOnline(true);

    expect(mocks.bindToBot).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(getIsAutoBindingAhead()).toBe(false));
  });

  test('Does not ask for an account that has been bound while it waited', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    isOnline = false;
    startAutoBinding();

    // The window of the module, or another tab, got the token
    jwt = 'jwt';
    setOnline(true);

    expect(mocks.bindToBot).not.toHaveBeenCalled();
    expect(getIsAutoBindingAhead()).toBe(false);
  });

  test('Forgets an attempt the service was stopped under, and makes a new one at the next start', async () => {
    const {
      addAutoBindingListener, getIsAutoBindingAhead, startAutoBinding, stopAutoBinding,
    } = await load();
    const finishBinding = holdBinding();
    startAutoBinding();

    stopAutoBinding();

    expect(getIsAutoBindingAhead()).toBe(false);
    expect(onlineListeners.size).toBe(0);

    const finishNextBinding = holdBinding();
    startAutoBinding();
    expect(mocks.bindToBot).toHaveBeenCalledTimes(2);

    const listener = vi.fn();
    addAutoBindingListener(listener);
    // The end of the first attempt is not the end of the second one
    finishBinding(REFUSED);
    await waitForTurn();

    expect(getIsAutoBindingAhead()).toBe(true);
    expect(listener).not.toHaveBeenCalled();

    finishNextBinding(BOUND);

    await vi.waitFor(() => expect(getIsAutoBindingAhead()).toBe(false));
  });

  test('Is over when the attempt itself breaks', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    mocks.bindToBot.mockReset();
    mocks.bindToBot.mockRejectedValue(new Error('boom'));

    startAutoBinding();

    await vi.waitFor(() => expect(getIsAutoBindingAhead()).toBe(false));
  });
});
