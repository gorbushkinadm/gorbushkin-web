import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const USER_ID = '1000';
const APP_NAME = 'connect';
const BOT = { id: '555', accessHash: '77', type: 'userTypeBot' };
const BOT_CHAT = { id: '555', type: 'chatTypePrivate', title: 'Gorbushkin' };
const BOT_USERNAME = 'gorbushkinbot';
// A bot the Mini App is made at, when it is not the bot of the notifications
const APP_BOT = { id: '777', accessHash: '88', type: 'userTypeBot' };
const APP_BOT_CHAT = { id: '777', type: 'chatTypePrivate', title: 'Gorbushkin Connect' };
const APP_BOT_USERNAME = 'gorbushkin_connect_bot';
const CHATS_BY_USERNAME: Record<string, typeof BOT_CHAT> = {
  [BOT_USERNAME]: BOT_CHAT,
  [APP_BOT_USERNAME]: APP_BOT_CHAT,
};
const LAUNCH_DATA = 'user=%7B%22id%22%3A1000%7D&auth_date=1796630400&hash=6f2a';
const LAUNCH_URL = `https://gorbushkinbot.ru/#tgWebAppData=${encodeURIComponent(LAUNCH_DATA)}&tgWebAppVersion=9.1`;

class GbApiError extends Error {
  status: number;

  reason?: string;

  constructor(status: number, message: string, reason?: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

// What the server answers a seller who has deleted the account on the site
function buildDeletedError() {
  return new GbApiError(403, 'the account is deleted', 'account_deleted');
}

const mocks = {
  addJournalEntry: vi.fn(),
  callApi: vi.fn(),
  exchangeAuthToken: vi.fn(),
  exchangeLaunchData: vi.fn(),
  fetchChatByUsername: vi.fn(),
  // A message of the bot carries no link unless a case says it does
  findAuthToken: vi.fn(),
  refreshServerState: vi.fn(),
  sendText: vi.fn(),
  setJwt: vi.fn(),
};
let isServiceActive = true;

// The name of the app is read from the build settings when the module loads, so every case loads it anew
async function load(appName: string, appBotUsername = '') {
  vi.resetModules();
  vi.doMock('../global', () => ({ getGlobal: () => ({ currentUserId: USER_ID }) }));
  vi.doMock('../global/actions/api/chats', () => ({ fetchChatByUsername: mocks.fetchChatByUsername }));
  vi.doMock('../global/selectors', () => ({
    selectBot: (_: unknown, userId: string) => [BOT, APP_BOT].find(({ id }) => id === userId),
  }));
  vi.doMock('../api/gramjs', () => ({ callApi: mocks.callApi }));
  vi.doMock('../api/types', () => ({ MAIN_THREAD_ID: -1 }));
  vi.doMock('./authLink', () => ({ findAuthToken: mocks.findAuthToken }));
  vi.doMock('./backend', () => ({
    exchangeAuthToken: mocks.exchangeAuthToken,
    exchangeLaunchData: mocks.exchangeLaunchData,
    GbApiError,
    REASON_ACCOUNT_DELETED: 'account_deleted',
  }));
  vi.doMock('./config', () => ({
    GB_BOT_APP: appName,
    GB_BOT_APP_BOT: appBotUsername,
    GB_BOT_USERNAMES: [BOT_USERNAME],
    IS_GB_CONFIGURED: true,
  }));
  vi.doMock('./journal', () => ({ addJournalEntry: mocks.addJournalEntry }));
  vi.doMock('./lifecycle', () => ({ getIsOnline: () => true, getIsServiceActive: () => isServiceActive }));
  vi.doMock('./log', () => ({ logGb: () => {} }));
  vi.doMock('./serverState', () => ({ refreshServerState: mocks.refreshServerState }));
  vi.doMock('./storage', () => ({ setJwt: mocks.setJwt }));
  vi.doMock('./telegram', () => ({ sendText: mocks.sendText }));

  return import('./binding');
}

function getLaunchCalls() {
  return mocks.callApi.mock.calls.filter(([method]) => method === 'fetchGbBotAppLaunchUrl');
}

beforeEach(() => {
  isServiceActive = true;
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.callApi.mockResolvedValue(LAUNCH_URL);
  mocks.fetchChatByUsername.mockImplementation((...args: unknown[]) => (
    Promise.resolve(CHATS_BY_USERNAME[args[1] as string])
  ));
  mocks.exchangeLaunchData.mockResolvedValue({ token: 'jwt', telegram_user_id: Number(USER_ID) });
  // The bot never answers here: whether `/login` was written is what the cases look at
  mocks.sendText.mockResolvedValue({ status: 'failed', error: 'PEER_FLOOD' });
});

afterEach(() => {
  vi.resetModules();
  vi.useRealTimers();
});

describe('Binding by the launch data of the Mini App', () => {
  test.each([true, false])('Gives a token without a message to the bot (may send /login: %j)', async (canSendLogin) => {
    const { bindToBot, CAN_BIND_SILENTLY } = await load(APP_NAME);

    expect(CAN_BIND_SILENTLY).toBe(true);
    expect(await bindToBot({ canSendLogin })).toEqual({ isBound: true });

    expect(getLaunchCalls()).toEqual([['fetchGbBotAppLaunchUrl', { bot: BOT, appName: APP_NAME }]]);
    // The string goes to the server as Telegram signed it
    expect(mocks.exchangeLaunchData).toHaveBeenCalledWith(LAUNCH_DATA);
    // A token of the client's own: nothing says that it came by a link
    expect(mocks.setJwt).toHaveBeenCalledWith(USER_ID, 'jwt', false);
    expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.addJournalEntry).toHaveBeenCalledWith(USER_ID, expect.objectContaining({ type: 'bound' }));
  });

  test('Does not take a token the server gave for another account', async () => {
    mocks.exchangeLaunchData.mockResolvedValue({ token: 'jwt', telegram_user_id: 2000 });
    const { bindToBot } = await load(APP_NAME);

    expect(await bindToBot({ canSendLogin: false })).toEqual({ isBound: false, error: 'accountMismatch' });
    expect(mocks.setJwt).not.toHaveBeenCalled();
  });
});

describe('A Mini App of a bot of its own', () => {
  test.each([true, false])('Asks Telegram about the app of that bot (may send /login: %j)', async (canSendLogin) => {
    const { bindToBot } = await load(APP_NAME, APP_BOT_USERNAME);

    expect(await bindToBot({ canSendLogin })).toEqual({ isBound: true });

    expect(getLaunchCalls()).toEqual([['fetchGbBotAppLaunchUrl', { bot: APP_BOT, appName: APP_NAME }]]);
    expect(mocks.exchangeLaunchData).toHaveBeenCalledWith(LAUNCH_DATA);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('Looks no other bot up when the build names the first bot', async () => {
    const { bindToBot } = await load(APP_NAME, BOT_USERNAME);

    expect(await bindToBot({ canSendLogin: false })).toEqual({ isBound: true });

    expect(getLaunchCalls()).toEqual([['fetchGbBotAppLaunchUrl', { bot: BOT, appName: APP_NAME }]]);
    expect(mocks.fetchChatByUsername).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['leads to nobody', () => Promise.resolve(undefined)],
    ['leads to a person', () => Promise.resolve({ id: '900', type: 'chatTypePrivate', title: 'Somebody' })],
    ['cannot be looked up', () => Promise.reject(new Error('FLOOD_WAIT_30'))],
  ])('Asks Telegram about no app when the username %s', async (_, lookUp) => {
    mocks.fetchChatByUsername.mockImplementation((...args: unknown[]) => (
      args[1] === APP_BOT_USERNAME ? lookUp() : Promise.resolve(BOT_CHAT)
    ));
    const { bindToBot } = await load(APP_NAME, APP_BOT_USERNAME);

    expect(await bindToBot({ canSendLogin: false })).toEqual({
      isBound: false, error: 'noLaunchData', detail: 'the bot of the Mini App is not found',
    });
    expect(getLaunchCalls()).toEqual([]);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('Writes /login to the first bot when the launch data gave no token', async () => {
    mocks.callApi.mockRejectedValue({ message: 'BOT_APP_INVALID' });
    const { bindToBot } = await load(APP_NAME, APP_BOT_USERNAME);

    await bindToBot();

    expect(getLaunchCalls()).toEqual([['fetchGbBotAppLaunchUrl', { bot: APP_BOT, appName: APP_NAME }]]);
    expect(mocks.sendText).toHaveBeenCalledWith(BOT_CHAT, '/login');
  });
});

describe('A quiet attempt', () => {
  test('Writes nothing to the bot when Telegram has no such app', async () => {
    // A worker method rejects with a plain object
    mocks.callApi.mockRejectedValue({ message: 'BOT_APP_INVALID' });
    const { bindToBot } = await load(APP_NAME);

    expect(await bindToBot({ canSendLogin: false })).toEqual({
      isBound: false, error: 'noLaunchData', detail: 'BOT_APP_INVALID',
    });
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.exchangeLaunchData).not.toHaveBeenCalled();
    // Nothing the seller did has failed
    expect(mocks.addJournalEntry).not.toHaveBeenCalled();
  });

  test.each([
    ['gives an address without the data', 'https://gorbushkinbot.ru/'],
    ['gives no address', undefined],
  ])('Writes nothing to the bot when Telegram %s', async (_, url) => {
    mocks.callApi.mockResolvedValue(url);
    const { bindToBot } = await load(APP_NAME);

    expect(await bindToBot({ canSendLogin: false })).toEqual({ isBound: false, error: 'noLaunchData' });
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.exchangeLaunchData).not.toHaveBeenCalled();
  });

  test('Writes nothing to the bot when the server refuses the launch data', async () => {
    mocks.exchangeLaunchData.mockRejectedValue(new GbApiError(403, 'forbidden'));
    const { bindToBot } = await load(APP_NAME);

    expect(await bindToBot({ canSendLogin: false })).toEqual({
      isBound: false, error: 'serverUnavailable', detail: 'forbidden',
    });
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.setJwt).not.toHaveBeenCalled();
    expect(mocks.addJournalEntry).not.toHaveBeenCalled();
  });

  test('Tells of an account that was deleted on the site, and writes nothing to the bot', async () => {
    mocks.exchangeLaunchData.mockRejectedValue(buildDeletedError());
    const { bindToBot } = await load(APP_NAME);

    expect(await bindToBot({ canSendLogin: false })).toEqual({ isBound: false, error: 'accountDeleted' });
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.setJwt).not.toHaveBeenCalled();
    expect(mocks.addJournalEntry).not.toHaveBeenCalled();
  });

  test('Asks nobody in a build that names no app', async () => {
    const { bindToBot, CAN_BIND_SILENTLY } = await load('');

    expect(CAN_BIND_SILENTLY).toBe(false);
    expect(await bindToBot({ canSendLogin: false })).toEqual({ isBound: false, error: 'noLaunchData' });
    expect(getLaunchCalls()).toEqual([]);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('Waits for the tab of the service', async () => {
    isServiceActive = false;
    const { bindToBot } = await load(APP_NAME);

    expect(await bindToBot({ canSendLogin: false })).toEqual({ isBound: false, error: 'notReady' });
    expect(getLaunchCalls()).toEqual([]);
  });
});

// The seller who deleted the account on the site comes back by `/login`. The client used to write it by
// itself once its token was refused, and the account was back within the hour, with nobody having asked.
describe('An attempt nobody asked for, and an account deleted on the site', () => {
  const UNASKED = { canSendLogin: true, isUnasked: true };

  test('Stops at the refusal of the launch data: /login is not written', async () => {
    mocks.exchangeLaunchData.mockRejectedValue(buildDeletedError());
    const { bindToBot } = await load(APP_NAME);

    expect(await bindToBot(UNASKED)).toEqual({ isBound: false, error: 'accountDeleted' });
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.exchangeAuthToken).not.toHaveBeenCalled();
  });

  test('Goes by /login for any other refusal of the launch data, as it did', async () => {
    mocks.exchangeLaunchData.mockRejectedValue(new GbApiError(404, 'Not Found'));
    const { bindToBot } = await load(APP_NAME);

    await bindToBot(UNASKED);
    expect(mocks.sendText).toHaveBeenCalledWith(BOT_CHAT, '/login');
  });

  test('Tells the server that the link of /login was asked for by nobody, and takes its refusal', async () => {
    vi.useFakeTimers();
    mocks.sendText.mockResolvedValue({ status: 'sent', message: { id: 100 } });
    mocks.findAuthToken.mockReturnValue('one-time');
    mocks.exchangeAuthToken.mockRejectedValue(buildDeletedError());
    // A build that names no Mini App has no other way to a token
    const { bindToBot, handleBindingMessage } = await load('');

    const promise = bindToBot(UNASKED);
    await vi.advanceTimersByTimeAsync(0);
    handleBindingMessage({ id: 101, chatId: BOT_CHAT.id, isOutgoing: false, content: {} } as never);

    expect(await promise).toEqual({ isBound: false, error: 'accountDeleted' });
    expect(mocks.exchangeAuthToken).toHaveBeenCalledWith('one-time', true);
    expect(mocks.setJwt).not.toHaveBeenCalled();
  });

  test('The seller who asks gets the account back: /login is written, and its link is his own', async () => {
    vi.useFakeTimers();
    mocks.exchangeLaunchData.mockRejectedValue(buildDeletedError());
    mocks.sendText.mockResolvedValue({ status: 'sent', message: { id: 100 } });
    mocks.findAuthToken.mockReturnValue('one-time');
    mocks.exchangeAuthToken.mockResolvedValue({ token: 'jwt', telegram_user_id: Number(USER_ID) });
    const { bindToBot, handleBindingMessage } = await load(APP_NAME);

    const promise = bindToBot();
    await vi.advanceTimersByTimeAsync(0);
    handleBindingMessage({ id: 101, chatId: BOT_CHAT.id, isOutgoing: false, content: {} } as never);

    expect(await promise).toEqual({ isBound: true });
    expect(mocks.sendText).toHaveBeenCalledWith(BOT_CHAT, '/login');
    expect(mocks.exchangeAuthToken).toHaveBeenCalledWith('one-time', false);
  });

  test('The seller who asks does not settle for an attempt nobody asked for, and goes after it', async () => {
    mocks.exchangeLaunchData.mockRejectedValue(buildDeletedError());
    const { bindToBot } = await load(APP_NAME);

    const unasked = bindToBot(UNASKED);
    const asked = bindToBot();
    expect(asked).not.toBe(unasked);

    expect(await unasked).toEqual({ isBound: false, error: 'accountDeleted' });
    expect(mocks.sendText).not.toHaveBeenCalled();
    // His own attempt writes `/login`, which the bot does not answer here
    expect(await asked).toEqual({ isBound: false, error: 'sendFailed', detail: 'PEER_FLOOD' });
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('An attempt of the window that writes nothing joins one nobody asked for', async () => {
    const { bindToBot } = await load(APP_NAME);

    const unasked = bindToBot(UNASKED);
    expect(bindToBot({ canSendLogin: false })).toBe(unasked);
    await unasked;
  });

  test('And one nobody asked for joins the one the seller is waiting for', async () => {
    const { bindToBot } = await load(APP_NAME);

    const asked = bindToBot();
    expect(bindToBot(UNASKED)).toBe(asked);
    await asked;
  });
});

describe('An attempt the seller asked for', () => {
  test('Goes by /login when the launch data gave no token', async () => {
    mocks.callApi.mockRejectedValue({ message: 'BOT_APP_INVALID' });
    const { bindToBot } = await load(APP_NAME);

    expect(await bindToBot()).toEqual({ isBound: false, error: 'sendFailed', detail: 'PEER_FLOOD' });
    expect(mocks.sendText).toHaveBeenCalledWith(BOT_CHAT, '/login');
    expect(mocks.addJournalEntry).toHaveBeenCalledWith(USER_ID, expect.objectContaining({
      type: 'bindingFailed', detail: 'sendFailed: PEER_FLOOD',
    }));
  });

  test('Goes by /login when the server does not take launch data', async () => {
    mocks.exchangeLaunchData.mockRejectedValue(new GbApiError(404, 'Not Found'));
    const { bindToBot } = await load(APP_NAME);

    await bindToBot();
    expect(mocks.sendText).toHaveBeenCalledWith(BOT_CHAT, '/login');
  });

  test('Goes by /login at once in a build that names no app', async () => {
    const { bindToBot } = await load('');

    await bindToBot();
    expect(getLaunchCalls()).toEqual([]);
    expect(mocks.sendText).toHaveBeenCalledWith(BOT_CHAT, '/login');
  });

  test('Does not settle for a quiet attempt that is already running', async () => {
    let failQuietAttempt: ((reason: unknown) => void) | undefined;
    mocks.callApi.mockImplementationOnce(() => new Promise((_, reject) => {
      failQuietAttempt = reject;
    }));
    mocks.callApi.mockRejectedValue({ message: 'BOT_APP_INVALID' });
    const { bindToBot } = await load(APP_NAME);

    const quiet = bindToBot({ canSendLogin: false });
    const asked = bindToBot();
    expect(asked).not.toBe(quiet);
    // And a second click joins the first
    expect(bindToBot()).toBe(asked);

    await vi.waitFor(() => expect(failQuietAttempt).toBeDefined());
    failQuietAttempt!({ message: 'BOT_APP_INVALID' });

    expect(await quiet).toEqual({ isBound: false, error: 'noLaunchData', detail: 'BOT_APP_INVALID' });
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(await asked).toEqual({ isBound: false, error: 'sendFailed', detail: 'PEER_FLOOD' });
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('Takes the token of a quiet attempt that was running and writes nothing', async () => {
    const { bindToBot } = await load(APP_NAME);

    const quiet = bindToBot({ canSendLogin: false });
    const asked = bindToBot();

    expect(await quiet).toEqual({ isBound: true });
    expect(await asked).toEqual({ isBound: true });
    expect(mocks.exchangeLaunchData).toHaveBeenCalledTimes(1);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('Is joined by a quiet attempt that comes while it runs', async () => {
    const { bindToBot } = await load(APP_NAME);

    const asked = bindToBot();
    expect(bindToBot({ canSendLogin: false })).toBe(asked);
    await asked;
  });
});

// A development build takes the token of a link from the address
describe('A token of a link that came another way', () => {
  test('Is exchanged and kept as the token of a link', async () => {
    mocks.exchangeAuthToken.mockResolvedValue({ token: 'jwt', telegram_user_id: Number(USER_ID) });
    const { bindWithToken } = await load('');

    expect(await bindWithToken('one-time')).toEqual({ isBound: true });

    expect(mocks.exchangeAuthToken).toHaveBeenCalledWith('one-time');
    expect(mocks.setJwt).toHaveBeenCalledWith(USER_ID, 'jwt', true);
    expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);
  });
});

describe('The answer of the bot to /login', () => {
  const LOGIN_ID = 100;
  const REPLY_TIMEOUT_MS = 15000;
  // The link is in the message with this id
  const LINK_MESSAGE_ID = 101;

  function buildBotMessage(id: number) {
    return { id, chatId: BOT_CHAT.id, isOutgoing: false, content: {} };
  }

  function getHistoryCalls() {
    return mocks.callApi.mock.calls.filter(([method]) => method === 'fetchMessages');
  }

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.findAuthToken.mockImplementation(
      ({ id }: { id: number }) => (id === LINK_MESSAGE_ID ? 'one-time' : undefined),
    );
    mocks.exchangeAuthToken.mockResolvedValue({ token: 'jwt', telegram_user_id: Number(USER_ID) });
    mocks.callApi.mockResolvedValue({ messages: [] });
  });

  test('Is the message that comes after it, and its link is exchanged for a token', async () => {
    mocks.sendText.mockResolvedValue({ status: 'sent', message: { id: LOGIN_ID } });
    const { bindToBot, handleBindingMessage } = await load('');

    const promise = bindToBot();
    await vi.advanceTimersByTimeAsync(0);
    handleBindingMessage(buildBotMessage(LINK_MESSAGE_ID) as never);

    expect(await promise).toEqual({ isBound: true });
    expect(mocks.exchangeAuthToken).toHaveBeenCalledWith('one-time', false);
    // The token of a link is the site's and lasts a month: kept as such, it is renewed at once
    expect(mocks.setJwt).toHaveBeenCalledWith(USER_ID, 'jwt', true);
  });

  test('Is looked for in the chat when no update has brought it', async () => {
    mocks.sendText.mockResolvedValue({ status: 'sent', message: { id: LOGIN_ID } });
    mocks.callApi.mockResolvedValue({ messages: [buildBotMessage(LINK_MESSAGE_ID), buildBotMessage(99)] });
    const { bindToBot } = await load('');

    const promise = bindToBot();
    await vi.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS);

    expect(await promise).toEqual({ isBound: true });
    expect(getHistoryCalls()).toHaveLength(1);
  });

  // Telegram refuses a request it has had already, and does not tell which message the first copy became
  test('Is taken from what the bot sends next when Telegram has not told which message /login became', async () => {
    mocks.sendText.mockResolvedValue({ status: 'sent' });
    const { bindToBot, handleBindingMessage } = await load('');

    const promise = bindToBot();
    await vi.advanceTimersByTimeAsync(0);
    handleBindingMessage(buildBotMessage(LINK_MESSAGE_ID) as never);

    expect(await promise).toEqual({ isBound: true });
    expect(mocks.exchangeAuthToken).toHaveBeenCalledWith('one-time', false);
  });

  // Nothing in the chat tells a link that answers this /login from one that is used up
  test('Is not looked for in the chat when Telegram has not told which message /login became', async () => {
    mocks.sendText.mockResolvedValue({ status: 'sent' });
    mocks.callApi.mockResolvedValue({ messages: [buildBotMessage(LINK_MESSAGE_ID)] });
    const { bindToBot } = await load('');

    const promise = bindToBot();
    await vi.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS);

    expect(await promise).toEqual({ isBound: false, error: 'noLink' });
    expect(getHistoryCalls()).toEqual([]);
    expect(mocks.exchangeAuthToken).not.toHaveBeenCalled();
  });
});
