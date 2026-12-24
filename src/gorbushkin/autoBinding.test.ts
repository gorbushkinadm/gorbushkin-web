import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const USER_ID = '1000';
const OTHER_USER_ID = '2000';
const BOUND = { isBound: true };
const REFUSED = { isBound: false, error: 'serverUnavailable' };
const NOT_READY = { isBound: false, error: 'notReady' };
const MINUTE_MS = 60000;
const DELETED = { isBound: false, error: 'accountDeleted' };
// Every attempt of the client's own says that nobody has asked for it
const QUIET = { canSendLogin: false, isUnasked: true };
const WITH_LOGIN = { canSendLogin: true, isUnasked: true };

const mocks = {
  bindToBot: vi.fn(),
  removeJwt: vi.fn(),
};
const onlineListeners = new Set<() => void>();
const jwtListeners = new Set<(userId?: string) => void>();
let jwt: string | undefined;
// The browser keeps the word that the account was bound and its token was refused
let isJwtLost = false;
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
  vi.doMock('./storage', () => ({
    addJwtListener: (listener: (userId?: string) => void) => {
      jwtListeners.add(listener);

      return () => {
        jwtListeners.delete(listener);
      };
    },
    getIsJwtLost: (userId: string) => userId === USER_ID && isJwtLost,
    getJwt: (userId: string) => (userId === USER_ID ? jwt : undefined),
    // The record of the account goes, and the listeners hear of it, as in the storage itself
    removeJwt: (userId: string) => {
      mocks.removeJwt(userId);
      jwt = undefined;
      isJwtLost = false;
      tellOfToken(userId);
    },
  }));

  return import('./autoBinding');
}

function setOnline(isNowOnline: boolean) {
  isOnline = isNowOnline;
  Array.from(onlineListeners).forEach((listener) => listener());
}

function tellOfToken(userId = USER_ID) {
  Array.from(jwtListeners).forEach((listener) => listener(userId));
}

// The server has refused the token, in this tab or in another one
function loseToken() {
  jwt = undefined;
  isJwtLost = true;
  tellOfToken();
}

// The window of the module, another tab or an attempt has got a token
function receiveToken() {
  jwt = 'jwt';
  isJwtLost = false;
  tellOfToken();
}

// An attempt that ends when the case says so
function holdBinding() {
  let finish: (result: object) => void = () => {};
  mocks.bindToBot.mockReturnValueOnce(new Promise<object>((resolve) => {
    finish = resolve;
  }));

  return (result: object) => finish(result);
}

// An attempt that brings the token, as the real one does: the storage tells of it
function bindAtNextAttempt() {
  mocks.bindToBot.mockImplementationOnce(() => {
    receiveToken();

    return Promise.resolve(BOUND);
  });
}

const flush = () => vi.advanceTimersByTimeAsync(0);

function getCallCount() {
  return mocks.bindToBot.mock.calls.length;
}

beforeEach(() => {
  vi.useFakeTimers();
  jwt = undefined;
  isJwtLost = false;
  isOnline = true;
  onlineListeners.clear();
  jwtListeners.clear();
  mocks.bindToBot.mockReset();
  mocks.bindToBot.mockResolvedValue(REFUSED);
  mocks.removeJwt.mockReset();
});

afterEach(() => {
  vi.resetModules();
  vi.useRealTimers();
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
    expect(mocks.bindToBot).toHaveBeenCalledWith(QUIET);
    expect(getIsAutoBindingAhead()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    jwt = 'jwt';
    finishBinding(BOUND);
    await flush();

    expect(getIsAutoBindingAhead()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['an account that is bound', true, 'jwt'],
    ['a build that names no Mini App', false, undefined],
  ])('Leaves %s alone', async (_, canBindSilently, token) => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load(canBindSilently);
    jwt = token;

    startAutoBinding();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);

    expect(mocks.bindToBot).not.toHaveBeenCalled();
    expect(getIsAutoBindingAhead()).toBe(false);
  });

  test('Waits for the connection with Telegram', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    isOnline = false;

    startAutoBinding();

    expect(mocks.bindToBot).not.toHaveBeenCalled();
    expect(getIsAutoBindingAhead()).toBe(true);

    setOnline(true);

    expect(mocks.bindToBot).toHaveBeenCalledTimes(1);
    await flush();
    expect(getIsAutoBindingAhead()).toBe(false);
  });

  test('Has one try per start of the service: a refusal is not asked about again', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();

    startAutoBinding();
    await flush();
    expect(getIsAutoBindingAhead()).toBe(false);

    setOnline(false);
    setOnline(true);
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);

    expect(mocks.bindToBot).toHaveBeenCalledTimes(1);
  });

  test('Tries again when the connection was lost under the attempt', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    const finishBinding = holdBinding();
    mocks.bindToBot.mockResolvedValueOnce(BOUND);

    startAutoBinding();
    setOnline(false);
    finishBinding(NOT_READY);
    await flush();

    expect(getIsAutoBindingAhead()).toBe(true);
    expect(mocks.bindToBot).toHaveBeenCalledTimes(1);

    setOnline(true);

    expect(mocks.bindToBot).toHaveBeenCalledTimes(2);
    await flush();
    expect(getIsAutoBindingAhead()).toBe(false);
  });

  test('Does not ask for an account that has been bound while it waited', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    isOnline = false;
    startAutoBinding();

    // The window of the module, or another tab, got the token
    receiveToken();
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
    expect(jwtListeners.size).toBe(0);

    const finishNextBinding = holdBinding();
    startAutoBinding();
    expect(mocks.bindToBot).toHaveBeenCalledTimes(2);

    const listener = vi.fn();
    addAutoBindingListener(listener);
    // The end of the first attempt is not the end of the second one
    finishBinding(REFUSED);
    await flush();

    expect(getIsAutoBindingAhead()).toBe(true);
    expect(listener).not.toHaveBeenCalled();

    finishNextBinding(BOUND);
    await flush();

    expect(getIsAutoBindingAhead()).toBe(false);
  });

  test('Is over when the attempt itself breaks', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    mocks.bindToBot.mockReset();
    mocks.bindToBot.mockRejectedValue(new Error('boom'));

    startAutoBinding();
    await flush();

    expect(getIsAutoBindingAhead()).toBe(false);
  });
});

describe('A binding that was lost', () => {
  // Nothing was asked of the server after a refusal, so nothing could bring the binding back, and the
  // seller learned of it by the answers that never went
  test('Is tried for at once, and the request that met the refusal waits for that attempt', async () => {
    const { awaitRebinding, getIsAutoBindingAhead, startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();
    expect(await awaitRebinding()).toBe(false);
    bindAtNextAttempt();

    loseToken();

    // Known before the storage has returned to the request that dropped the token
    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN]]);
    expect(getIsAutoBindingAhead()).toBe(true);
    expect(await awaitRebinding()).toBe(true);
    expect(getIsAutoBindingAhead()).toBe(false);
  });

  test('Is tried for again after a minute, five, ten, then every ten minutes, with no message to the bot', async () => {
    const { awaitRebinding, getIsAutoBindingAhead, startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();

    loseToken();
    await flush();
    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN]]);
    // Between the attempts the bar offers its button, and a request is not held
    expect(getIsAutoBindingAhead()).toBe(false);
    expect(await awaitRebinding()).toBe(false);

    await vi.advanceTimersByTimeAsync(MINUTE_MS - 1);
    expect(getCallCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(getCallCount()).toBe(2);

    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS - 1);
    expect(getCallCount()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(getCallCount()).toBe(3);

    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(getCallCount()).toBe(4);
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS - 1);
    expect(getCallCount()).toBe(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(getCallCount()).toBe(5);

    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
    expect(getCallCount()).toBe(11);
    // Only the first attempt may write `/login`, as the seller would
    expect(mocks.bindToBot.mock.calls.slice(1).every(([options]) => options.canSendLogin === false)).toBe(true);
  });

  // The seller has deleted the account on the site. No attempt of the client's own brings it back, and the
  // attempts went on every ten minutes for as long as the page was open.
  test('Is given up when the server says the account was deleted, and the loss is forgotten', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();
    mocks.bindToBot.mockResolvedValueOnce(DELETED);

    loseToken();
    await flush();

    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN]]);
    expect(mocks.removeJwt).toHaveBeenCalledWith(USER_ID);
    expect(getIsAutoBindingAhead()).toBe(false);

    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
    expect(getCallCount()).toBe(1);
  });

  test('Found lost at a start and given up as deleted, it is an account that is not bound from then on', async () => {
    const { startAutoBinding, stopAutoBinding } = await load();
    isJwtLost = true;
    mocks.bindToBot.mockResolvedValue(DELETED);

    startAutoBinding();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
    expect(mocks.bindToBot.mock.calls).toEqual([[QUIET]]);
    expect(mocks.removeJwt).toHaveBeenCalledTimes(1);

    // The next start has its one quiet try, as for any account that is not bound, and no more
    stopAutoBinding();
    startAutoBinding();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
    expect(mocks.bindToBot.mock.calls).toEqual([[QUIET], [QUIET]]);
  });

  test('An account that is not bound and is deleted has its one try, and nothing is forgotten for it', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    mocks.bindToBot.mockResolvedValue(DELETED);

    startAutoBinding();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);

    expect(mocks.bindToBot.mock.calls).toEqual([[QUIET]]);
    expect(mocks.removeJwt).not.toHaveBeenCalled();
    expect(getIsAutoBindingAhead()).toBe(false);
  });

  test('Is tried for no more once it is back, whoever has brought it', async () => {
    const { startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();
    loseToken();
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(getCallCount()).toBe(2);

    // The seller has bound the account in the window, or another tab has
    receiveToken();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);

    expect(getCallCount()).toBe(2);
  });

  test('The token of another account of the browser is none of this tab’s', async () => {
    const { startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();

    tellOfToken(OTHER_USER_ID);
    await flush();

    expect(mocks.bindToBot).not.toHaveBeenCalled();
  });

  // A server that refuses every token it has just given would be asked for one after another
  test('Refused again soon after it came back, it is the same trouble: the attempts go on as they were', async () => {
    const { startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();
    bindAtNextAttempt();
    loseToken();
    await flush();
    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN]]);

    await vi.advanceTimersByTimeAsync(2 * MINUTE_MS);
    bindAtNextAttempt();
    loseToken();
    await flush();
    // Not at once, and with nothing written to the bot
    expect(getCallCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN], [QUIET]]);

    loseToken();
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS - 1);
    expect(getCallCount()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN], [QUIET], [QUIET]]);
  });

  test('After ten minutes of a binding that held a loss is a new one: the bot may be written to', async () => {
    const { startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();
    bindAtNextAttempt();
    loseToken();
    await flush();

    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    loseToken();
    await flush();

    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN], [WITH_LOGIN]]);
  });

  // The page was closed on a refused token: nobody is there to have asked for a message to the bot
  test('Found lost when the service starts, it is tried for quietly for as long as it takes', async () => {
    const { startAutoBinding } = await load();
    isJwtLost = true;

    startAutoBinding();
    await flush();
    expect(mocks.bindToBot.mock.calls).toEqual([[QUIET]]);

    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(mocks.bindToBot.mock.calls).toEqual([[QUIET], [QUIET], [QUIET], [QUIET]]);
  });

  test('A build that names no Mini App writes to the bot once, and leaves the rest to the seller', async () => {
    const { getIsAutoBindingAhead, startAutoBinding, stopAutoBinding } = await load(false);
    jwt = 'jwt';
    startAutoBinding();

    loseToken();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);

    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN]]);
    expect(getIsAutoBindingAhead()).toBe(false);

    // And writes nothing for a loss that nobody has seen
    stopAutoBinding();
    startAutoBinding();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
    expect(getCallCount()).toBe(1);
  });

  test('An account that has signed out is not bound again behind the seller’s back', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();

    // The token is gone, and so is the word that the account was bound
    jwt = undefined;
    tellOfToken();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);

    expect(mocks.bindToBot).not.toHaveBeenCalled();
    expect(getIsAutoBindingAhead()).toBe(false);
  });

  test('Waits for the connection, and an attempt the connection was lost under does not count', async () => {
    const { getIsAutoBindingAhead, startAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();
    isOnline = false;

    loseToken();
    expect(mocks.bindToBot).not.toHaveBeenCalled();
    expect(getIsAutoBindingAhead()).toBe(true);

    const finishBinding = holdBinding();
    setOnline(true);
    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN]]);

    setOnline(false);
    finishBinding(NOT_READY);
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
    expect(getCallCount()).toBe(1);
    expect(getIsAutoBindingAhead()).toBe(true);

    // The first attempt of the loss is still to be made, the message to the bot included
    setOnline(true);
    expect(mocks.bindToBot.mock.calls).toEqual([[WITH_LOGIN], [WITH_LOGIN]]);
  });

  test('Is tried for no more when the service stops', async () => {
    const { awaitRebinding, startAutoBinding, stopAutoBinding } = await load();
    jwt = 'jwt';
    startAutoBinding();
    loseToken();
    await flush();

    stopAutoBinding();
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);

    expect(getCallCount()).toBe(1);
    expect(await awaitRebinding()).toBe(false);
    // A refusal met by a tab without the service starts nothing there
    loseToken();
    expect(getCallCount()).toBe(1);
  });
});
