import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { ApiMessage } from '../api/types';
import type {
  GbAutoreplyTask, GbClaimResponse, GbMissedRequests, GbSpamCheckResponse, GbWatchResponse,
} from './types';

const mocks = vi.hoisted(() => ({
  BOT_ID: '555',
  addJournalEntry: vi.fn(),
  askSpamBot: vi.fn(),
  claimAutoreply: vi.fn(),
  dismissMissed: vi.fn(),
  findBuyer: vi.fn(),
  findNotification: vi.fn(),
  flushPendingReports: vi.fn(),
  getHasPremium: vi.fn(),
  getIsOnline: vi.fn(),
  getJwt: vi.fn(),
  getServerConfig: vi.fn(),
  getServerSettings: vi.fn(),
  handleMarkMessage: vi.fn(),
  isMobile: false,
  keepWatch: vi.fn(),
  noteAnswered: vi.fn(),
  noteAnsweredChat: vi.fn(),
  noteSpamAnswerTold: vi.fn(),
  onlineListeners: [] as (() => void)[],
  refreshServerState: vi.fn(),
  openChat: vi.fn(),
  reportResult: vi.fn(),
  reportSpamCheck: vi.fn(),
  resetAnswerMarks: vi.fn(),
  resetBuyerSearch: vi.fn(),
  retryMarks: vi.fn(),
  sendText: vi.fn(),
  serverStateListeners: [] as (() => void)[],
  startAutoreply: vi.fn(),
  startMarks: vi.fn(),
  stopMarks: vi.fn(),
}));

vi.mock('../util/browser/windowEnvironment', () => ({
  get IS_MOBILE() {
    return mocks.isMobile;
  },
}));
vi.mock('../global', () => ({
  getGlobal: () => ({ currentUserId: '1000' }),
  getActions: () => ({ openChat: mocks.openChat }),
}));
vi.mock('./answerMark', () => ({
  findNotification: mocks.findNotification,
  resetAnswerMarks: mocks.resetAnswerMarks,
}));
vi.mock('./backend', () => ({
  claimAutoreply: mocks.claimAutoreply,
  dismissMissed: mocks.dismissMissed,
  keepWatch: mocks.keepWatch,
  reportSpamCheck: mocks.reportSpamCheck,
  startAutoreply: mocks.startAutoreply,
}));
vi.mock('./bots', () => ({ selectIsGbBot: (_: unknown, userId: string) => userId === mocks.BOT_ID }));
vi.mock('./folder', () => ({ noteAnsweredChat: mocks.noteAnsweredChat }));
vi.mock('./journal', () => ({ addJournalEntry: mocks.addJournalEntry }));
vi.mock('./lifecycle', () => ({
  addOnlineListener: (listener: () => void) => {
    mocks.onlineListeners.push(listener);
  },
  getIsOnline: mocks.getIsOnline,
}));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./marks', () => ({
  handleMarkMessage: mocks.handleMarkMessage,
  noteAnswered: mocks.noteAnswered,
  retryMarks: mocks.retryMarks,
  startMarks: mocks.startMarks,
  stopMarks: mocks.stopMarks,
}));
vi.mock('./reports', () => ({ reportResult: mocks.reportResult, flushPendingReports: mocks.flushPendingReports }));
vi.mock('./resolve', () => ({ findBuyer: mocks.findBuyer, resetBuyerSearch: mocks.resetBuyerSearch }));
vi.mock('./serverState', () => ({
  addServerStateListener: (listener: () => void) => {
    mocks.serverStateListeners.push(listener);
  },
  getServerConfig: mocks.getServerConfig,
  getServerSettings: mocks.getServerSettings,
  refreshServerState: mocks.refreshServerState,
}));
vi.mock('./spamBot', () => ({
  askSpamBot: mocks.askSpamBot,
  getHasPremium: mocks.getHasPremium,
  noteSpamAnswerTold: mocks.noteSpamAnswerTold,
}));
vi.mock('./storage', () => ({ getJwt: mocks.getJwt }));
// The clock of the server is the clock of the test
vi.mock('./clock', () => ({ getServerNow: () => Date.now() }));
vi.mock('./telegram', () => ({ sendText: mocks.sendText, SEND_TIMEOUT_MS: 90000 }));

const MESSAGE_LINK = 'https://t.me/c/1993415687/55';
const MIN_INTERVAL_SECONDS = 3;
const INTERVAL_MS = MIN_INTERVAL_SECONDS * 1000;
// How long nothing is asked for after a request or an answer has failed
const FAILURE_HOLD_MS = 15000;
const MINUTE_MS = 60000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// How long one part of a long text may take to go before the rest is not written: as long as a message
// is waited for, and a minute over it
const PART_LEASE_MS = 90000 + MINUTE_MS;
const BUYER = {
  user: { id: '777', isMin: false, type: 'userTypeRegular', phoneNumber: '' },
  chat: { id: '777', type: 'chatTypePrivate', title: 'Иван', accessHash: '1' },
};
const EMPTY: GbClaimResponse = { tasks: [], reason: 'none' };
// The server waits to hear what @SpamBot says, and what the bot may say
const SPAM_CHECK: GbClaimResponse = { tasks: [], reason: 'spam_check' };
const GO_ON: GbSpamCheckResponse = { reason: '', retry: 0 };
const BOT_LIMITED_TEXT = 'Your account is now limited until 22 Dec 2026, 21:16 UTC.';
const BOT_FREE_TEXT = 'Good news, no limits are currently applied to your account.';
// How long the word of the bot is kept for a server that could not be told it
const SPAM_REPORT_KEEP_MS = 10 * 60000;
const QUIET: GbWatchResponse = { reason: '', live: 0 };
// A server that keeps a watch, and one from before it
const CONFIG = {
  autoreply: {
    enabled: true, min_interval_seconds: MIN_INTERVAL_SECONDS, max_age_seconds: 900, protocol: 2,
  },
};
const OLD_CONFIG = { autoreply: { enabled: true, min_interval_seconds: MIN_INTERVAL_SECONDS, max_age_seconds: 900 } };
const MISSED: GbMissedRequests = {
  watch: 7, since: '2026-12-09T08:05:00Z', since_seconds: 3600, total: 12, recent: 2, window_seconds: 900,
};
const DAY_OFF = { enabled: false, from: '09:00', to: '22:00' };
const DAYS_OFF = {
  mon: DAY_OFF, tue: DAY_OFF, wed: DAY_OFF, thu: DAY_OFF, fri: DAY_OFF, sat: DAY_OFF, sun: DAY_OFF,
};
// The hours of the answers: from nine to ten in the evening in Moscow, and hours that never open
const WORK_HOURS = { mode: 'week', week: { from: '09:00', to: '22:00' }, days: DAYS_OFF };
const NO_HOURS = { mode: 'days', week: { from: '09:00', to: '22:00' }, days: DAYS_OFF };

// The clock of Telegram, which dates the messages
function getNow() {
  return Math.floor(Date.now() / 1000);
}

// `attempt` is what a server that keeps a watch names the taking of an answer by
function buildTask(notificationId: number, text = '15 pro 256 - 79.000', attempt = 1): GbAutoreplyTask {
  return { ...buildOldTask(notificationId, text), attempt };
}

// A task of a server that keeps no watch
function buildOldTask(notificationId: number, text = '15 pro 256 - 79.000'): GbAutoreplyTask {
  return {
    notification_id: notificationId,
    author_link: 'https://t.me/ivan_buyer',
    message_link: MESSAGE_LINK,
    text,
    source_text: 'куплю 15 pro 256',
    author_fingerprint: '',
  };
}

function buildBotMessage(id: number, overrides: Partial<ApiMessage> = {}): ApiMessage {
  return {
    id,
    chatId: mocks.BOT_ID,
    isOutgoing: false,
    date: getNow(),
    content: { text: { text: 'Иван · ➡️' } },
    inlineButtons: [[
      { text: 'ЛС', action: { type: 'userProfile', userId: '777' } },
      { text: '➡️', action: { type: 'url', url: MESSAGE_LINK } },
    ]],
    ...overrides,
  };
}

function claimWith(...tasks: GbAutoreplyTask[]) {
  mocks.claimAutoreply.mockResolvedValueOnce({ tasks, reason: '' });
}

function getClaims() {
  return mocks.claimAutoreply.mock.calls.map(([request]) => request);
}

// The claims made for a message of the bot, apart from the ones the service makes by itself
function getMessageClaims() {
  return getClaims().filter(({ links }) => links);
}

function notifyServerState() {
  mocks.serverStateListeners.forEach((listener) => listener());
}

function getReports() {
  return mocks.reportResult.mock.calls.map(([report]) => report);
}

function getJournal(type: string) {
  return mocks.addJournalEntry.mock.calls.map(([, entry]) => entry).filter((entry) => entry.type === type);
}

function setIsOnline(isOnline: boolean) {
  mocks.getIsOnline.mockReturnValue(isOnline);
  mocks.onlineListeners.forEach((listener) => listener());
}

function showPage() {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

function hidePage() {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

function defer<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

// Lets a chain of requests that go one after another run to its end
async function drain() {
  for (let i = 0; i < 30; i++) {
    await flush();
  }
}

async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await drain();
}

let stopCurrent: NoneToVoidFunction | undefined;

// The service tells the server that it is alive as it starts. Most tests are about what comes after that.
async function start({ isFirstKept = false } = {}) {
  vi.resetModules();
  mocks.onlineListeners.length = 0;
  mocks.serverStateListeners.length = 0;
  const autoReply = await import('./autoReply');
  autoReply.startAutoReply();
  stopCurrent = autoReply.stopAutoReply;

  await drain();
  if (!isFirstKept) {
    mocks.keepWatch.mockClear();
    mocks.claimAutoreply.mockClear();
  }

  return autoReply;
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
  vi.resetAllMocks();

  mocks.claimAutoreply.mockResolvedValue(EMPTY);
  mocks.keepWatch.mockResolvedValue(QUIET);
  mocks.startAutoreply.mockResolvedValue('begun');
  mocks.dismissMissed.mockResolvedValue(undefined);
  mocks.handleMarkMessage.mockReturnValue(false);
  mocks.findBuyer.mockResolvedValue({ buyer: BUYER });
  mocks.findNotification.mockResolvedValue(undefined);
  mocks.sendText.mockResolvedValue({ status: 'sent', message: {} });
  mocks.askSpamBot.mockResolvedValue({ status: 'open', text: BOT_FREE_TEXT, replyId: 31 });
  mocks.getHasPremium.mockReturnValue(false);
  mocks.reportSpamCheck.mockResolvedValue(GO_ON);
  mocks.reportResult.mockResolvedValue(undefined);
  mocks.getIsOnline.mockReturnValue(true);
  mocks.getJwt.mockReturnValue('jwt');
  mocks.getServerConfig.mockReturnValue(CONFIG);
  mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
  mocks.isMobile = false;
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

afterEach(() => {
  // The listener of the page the service has set is taken off
  stopCurrent?.();
  stopCurrent = undefined;
  vi.useRealTimers();
});

describe('Signal from the bot', () => {
  test('Asks the server with the message id and its links, says that it begins, then answers the buyer', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1, undefined, 3));

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();

    expect(mocks.claimAutoreply).toHaveBeenCalledWith({ bot_message_id: 4821, links: [MESSAGE_LINK] });
    expect(mocks.findBuyer).toHaveBeenCalledWith(buildTask(1, undefined, 3), {
      botChatId: mocks.BOT_ID, botMessageId: 4821, authorUserId: '777',
    });
    // The chat the seller has open stays open
    expect(mocks.openChat).not.toHaveBeenCalled();
    expect(mocks.startAutoreply).toHaveBeenCalledTimes(1);
    // With the buyer it is about to write to
    expect(mocks.startAutoreply).toHaveBeenCalledWith(1, 3, '777');
    expect(mocks.sendText).toHaveBeenCalledWith(BUYER.chat, '15 pro 256 - 79.000');
    // The server hears of the answer before the buyer does
    expect(mocks.startAutoreply.mock.invocationCallOrder[0]).toBeLessThan(mocks.sendText.mock.invocationCallOrder[0]);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', attempt: 3 }]);
    expect(mocks.addJournalEntry).toHaveBeenCalledWith('1000', expect.objectContaining({
      type: 'autoreply', status: 'sent', notificationId: 1, peerId: '777',
    }));
    // The dialog is for the folder of the answers
    expect(mocks.noteAnsweredChat).toHaveBeenCalledTimes(1);
    expect(mocks.noteAnsweredChat).toHaveBeenCalledWith('777');
  });

  test.each([
    ['an outgoing message', { isOutgoing: true }],
    ['a message of another chat', { chatId: '999' }],
    ['a message without links', { inlineButtons: undefined }],
  ])('Ignores %s', async (_, overrides) => {
    const { handleAutoReplyMessage } = await start();

    handleAutoReplyMessage(buildBotMessage(1, overrides));
    await drain();

    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Asks nothing when the seller or the server has turned answers off, or the account is not bound', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
    handleAutoReplyMessage(buildBotMessage(1));
    expect(getAutoReplyState().isEnabled).toBe(false);

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    mocks.getServerConfig.mockReturnValue(undefined);
    handleAutoReplyMessage(buildBotMessage(2));

    mocks.getServerConfig.mockReturnValue(CONFIG);
    mocks.getJwt.mockReturnValue(undefined);
    handleAutoReplyMessage(buildBotMessage(3));
    await drain();

    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Asks nothing about a notification of a request that has its answer: it only gets the mark', async () => {
    const { handleAutoReplyMessage } = await start();
    const message = buildBotMessage(4822);
    mocks.handleMarkMessage.mockReturnValue(true);

    handleAutoReplyMessage(message);
    await drain();

    expect(mocks.handleMarkMessage).toHaveBeenCalledWith(message);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Asks nothing about a buyer who wrote too long ago', async () => {
    const { handleAutoReplyMessage } = await start();

    handleAutoReplyMessage(buildBotMessage(1, { date: getNow() - 901 }));
    await drain();

    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });
});

describe('Empty answers of the server', () => {
  test('Asks once more in two seconds after "not_found" and never after that', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValue({ tasks: [], reason: 'not_found' });

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await advance(1999);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
    expect(getClaims()[1]).toEqual({ bot_message_id: 1, links: [MESSAGE_LINK] });

    await advance(10000);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
  });

  test('Answers the task that the second attempt brings', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'not_found' });
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await advance(2000);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('Does not hold the other messages while it waits to ask again', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'not_found' });
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    handleAutoReplyMessage(buildBotMessage(2));
    await drain();

    expect(getClaims().map((request) => request.bot_message_id)).toEqual([1, 2]);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    // The first one is asked about again when its time comes, after the pause between two answers
    await advance(INTERVAL_MS);
    expect(getClaims().map((request) => request.bot_message_id)).toEqual([1, 2, 1]);
  });

  test.each(['disabled', 'server_disabled', 'denied', 'schedule'] as const)(
    'Stops asking for a minute after "%s"',
    async (reason) => {
      // The client counts the hours as well, and sees them closed
      if (reason === 'schedule') {
        mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true, schedule: NO_HOURS });
      }
      const { handleAutoReplyMessage, getAutoReplyState } = await start();
      mocks.claimAutoreply.mockResolvedValue({ tasks: [], reason });

      handleAutoReplyMessage(buildBotMessage(1));
      await drain();
      handleAutoReplyMessage(buildBotMessage(2));
      await drain();

      expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
      expect(getAutoReplyState().lastEmptyReason).toBe(reason);

      // The server is still told that the client is alive, and it answers the same
      mocks.keepWatch.mockResolvedValue({ reason, live: 0 });
      await advance(MINUTE_MS);
      mocks.keepWatch.mockResolvedValue(QUIET);
      await advance(MINUTE_MS);
      handleAutoReplyMessage(buildBotMessage(3));
      await drain();

      expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
    },
  );

  test('Does not repeat the request after "none"', async () => {
    const { handleAutoReplyMessage } = await start();

    handleAutoReplyMessage(buildBotMessage(1));
    await advance(10000);

    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
  });

  // A server newer than this build may refuse for a reason the build has never heard of. It is a refusal
  // like any other, and not a broken answer to ask about again at once.
  test('Stops asking for a minute after a refusal it does not know, and goes on telling that it is alive', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    mocks.claimAutoreply.mockResolvedValue({ tasks: [], reason: 'other' });

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    handleAutoReplyMessage(buildBotMessage(2));
    await drain();

    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    expect(getAutoReplyState().lastEmptyReason).toBe('other');

    mocks.keepWatch.mockResolvedValue({ reason: 'other', live: 0 });
    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    expect(getAutoReplyState().lastEmptyReason).toBe('other');

    mocks.keepWatch.mockResolvedValue(QUIET);
    await advance(MINUTE_MS);
    handleAutoReplyMessage(buildBotMessage(3));
    await drain();

    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
  });

  // A browser keeps the delay of a timer in 32 bits. The timer that waits for the end of a pause of more
  // than 24.8 days fired at once and set itself anew, hundreds of times a second.
  test('A pause that ends in a month is waited for in steps a timer can hold', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    const pausedUntil = Date.now() + 30 * DAY_MS;
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: new Date(pausedUntil).toISOString(),
    });
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    await advance(3000);

    const delays = setTimeoutSpy.mock.calls.map(([, delay]) => delay ?? 0);
    expect(Math.max(...delays)).toBeLessThanOrEqual(DAY_MS);
    // Not one timer after another: the pause is looked at once, and then a day later
    expect(delays.filter((delay) => delay === DAY_MS)).toHaveLength(1);
    expect(getAutoReplyState().pausedUntil).toBe(pausedUntil);

    // And once more with every minute, as any pause is: a timer is late in a tab that was asleep
    setTimeoutSpy.mockClear();
    await advance(MINUTE_MS);
    expect(setTimeoutSpy.mock.calls.filter(([, delay]) => delay === DAY_MS)).toHaveLength(1);
    expect(getAutoReplyState().pausedUntil).toBe(pausedUntil);
  });

  test('Waits until the end of a pause', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    const pausedUntil = Date.now() + 10 * MINUTE_MS;
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: new Date(pausedUntil).toISOString(),
    });

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    expect(getAutoReplyState().pausedUntil).toBe(pausedUntil);

    await advance(9 * MINUTE_MS);
    handleAutoReplyMessage(buildBotMessage(2));
    await drain();
    // Neither a question nor a sign of life: the client could not answer
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    expect(mocks.keepWatch).not.toHaveBeenCalled();

    await advance(MINUTE_MS + 1000);
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
    handleAutoReplyMessage(buildBotMessage(3));
    await drain();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
  });

  test('Asks again not at once after a request the server did not answer', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockRejectedValueOnce(new Error('Failed to fetch'));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(14999);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(getClaims().map((request) => request.bot_message_id)).toEqual([1, 2]);
  });
});

describe('One answer at a time', () => {
  test('Asks for the next answer only when its turn has come', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await drain();

    // The second request is nobody's yet: a tab closed now holds nothing
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getAutoReplyState().queueLength).toBe(1);

    await advance(INTERVAL_MS - 1);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);
    expect(getAutoReplyState().queueLength).toBe(0);
  });

  test('Keeps the pause between answers to notifications that came apart', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    await advance(1000);
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(1999);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);
  });

  test('Waits out a flood limit before it asks for the next answer', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_40' });
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(39999);
    expect(getReports()).toEqual([{
      notification_id: 1, status: 'flood_wait', detail: 'FLOOD_WAIT_40', attempt: 1, wait_seconds: 40,
    }]);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);
  });

  test('Does not hold the next answer when Telegram limits only one way of the search', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.findBuyer.mockResolvedValueOnce({ status: 'flood_wait', detail: 'search: FLOOD_WAIT_600' });
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(INTERVAL_MS);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('After an answer Telegram refused goes on with what waited, once the server can have heard', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'PEER_FLOOD' });
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await drain();
    expect(getReports()).toEqual([expect.objectContaining({ notification_id: 1, status: 'spam_limited' })]);

    await advance(FAILURE_HOLD_MS - 1);
    // The server counts the refusals in a row, so the next buyer is not asked for before it has this one
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await advance(1);
    // One buyer Telegram refused costs the others nothing: the second message was not forgotten
    expect(getClaims().map((request) => request.bot_message_id)).toEqual([1, 2]);
    expect(getReports()).toEqual([
      expect.objectContaining({ notification_id: 1, status: 'spam_limited' }),
      expect.objectContaining({ notification_id: 2, status: 'sent' }),
    ]);
  });

  test('After a refused answer stops only when the server says the answers are paused', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    const pausedUntil = Date.now() + 60 * MINUTE_MS;
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'PEER_FLOOD' });
    claimWith(buildTask(1));
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: new Date(pausedUntil).toISOString(),
    });

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    handleAutoReplyMessage(buildBotMessage(3));
    await advance(FAILURE_HOLD_MS);

    expect(getClaims().map((request) => request.bot_message_id)).toEqual([1, 2]);
    expect(getAutoReplyState().pausedUntil).toBe(pausedUntil);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await advance(5 * MINUTE_MS);
    // What waited when the pause began is not kept for its end
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
    expect(getAutoReplyState().queueLength).toBe(0);
  });

  test('On a stop finishes the answer that is being written', async () => {
    const { handleAutoReplyMessage, stopAutoReply } = await start();
    const sending = defer<{ status: string }>();
    mocks.sendText.mockReturnValueOnce(sending.promise);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await drain();
    expect(mocks.startAutoreply).toHaveBeenCalledTimes(1);

    stopAutoReply();
    sending.resolve({ status: 'sent' });
    await advance(MINUTE_MS);

    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', attempt: 1 }]);
    expect(mocks.noteAnswered).toHaveBeenCalledTimes(1);
    // What waited is forgotten, and nothing was taken for it
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    expect(mocks.resetBuyerSearch).toHaveBeenCalled();
    expect(mocks.stopMarks).toHaveBeenCalled();
  });

  test('An answer that was taken and not begun before a stop is left to the server', async () => {
    const { handleAutoReplyMessage, stopAutoReply } = await start();
    const search = defer<object>();
    mocks.findBuyer.mockReturnValueOnce(search.promise);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    stopAutoReply();
    search.resolve({ buyer: BUYER });
    await drain();

    // No report: it would close the request, and the server gives it to whoever asks next
    expect(mocks.startAutoreply).not.toHaveBeenCalled();
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.reportResult).not.toHaveBeenCalled();
    expect(getJournal('autoreply')).toEqual([]);
  });

  // A stop ends the search of the buyer with nothing found. Reported as a buyer who is not there, it
  // closed a request that the tab which has taken the service over could still answer.
  test('A search of the buyer that a stop has ended is no word about the buyer', async () => {
    const { handleAutoReplyMessage, stopAutoReply } = await start();
    const search = defer<undefined>();
    mocks.findBuyer.mockReturnValueOnce(search.promise);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    stopAutoReply();
    search.resolve(undefined);
    await drain();

    expect(mocks.startAutoreply).not.toHaveBeenCalled();
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.reportResult).not.toHaveBeenCalled();
    expect(getJournal('autoreply')).toEqual([]);
  });

  test('An answer the server gives after a stop is left to it as well', async () => {
    const { handleAutoReplyMessage, stopAutoReply } = await start();
    const claim = defer<GbClaimResponse>();
    mocks.claimAutoreply.mockReturnValueOnce(claim.promise);

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    stopAutoReply();
    claim.resolve({ tasks: [buildTask(1)], reason: '' });
    await drain();

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.reportResult).not.toHaveBeenCalled();
  });
});

describe('The word that an answer is being written', () => {
  test('Writes nothing when the server says the answer is not this device\'s any more', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.startAutoreply.mockResolvedValueOnce('left');
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await drain();

    // Somebody else writes the first answer, or has written it. Nothing was sent, so the next one goes at once.
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()).toEqual([{ notification_id: 2, status: 'sent', attempt: 1 }]);
    expect(getJournal('autoreply').map((entry) => entry.notificationId)).toEqual([2]);
    expect(mocks.noteAnswered).toHaveBeenCalledTimes(1);
  });

  test('Writes nothing to a buyer who has had the one text already, and reports nothing', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.startAutoreply.mockResolvedValueOnce('repeat');
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await drain();

    // The server has closed the first answer itself. Nothing was sent, so the next one goes at once.
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()).toEqual([{ notification_id: 2, status: 'sent', attempt: 1 }]);
    // The journal alone tells the seller why the request got no answer, and whose it was
    expect(getJournal('autoreply').map(({ notificationId, status, peerId }) => [notificationId, status, peerId]))
      .toEqual([[1, 'repeat', '777'], [2, 'sent', '777']]);
    // No mark of an answer on the notification, and no dialog for the folder
    expect(mocks.noteAnswered).toHaveBeenCalledTimes(1);
    expect(mocks.noteAnsweredChat).toHaveBeenCalledTimes(1);
  });

  test('Says it again when the server did not answer, and writes once it has', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.startAutoreply.mockRejectedValueOnce(new Error('Failed to fetch'));
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await advance(1999);
    expect(mocks.startAutoreply).toHaveBeenCalledTimes(1);
    expect(mocks.sendText).not.toHaveBeenCalled();

    await advance(1);
    expect(mocks.startAutoreply).toHaveBeenCalledTimes(2);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('Writes nothing and reports nothing when the server stays silent', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.startAutoreply.mockRejectedValue(new Error('Failed to fetch'));
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await advance(2000);
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(14999);

    expect(mocks.startAutoreply).toHaveBeenCalledTimes(2);
    expect(mocks.sendText).not.toHaveBeenCalled();
    // Whether the server has heard is not known, so the request is neither answered nor closed
    expect(mocks.reportResult).not.toHaveBeenCalled();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
  });

  test('Writes nothing when the connection with Telegram is lost before the answer is begun', async () => {
    const { handleAutoReplyMessage } = await start();
    const search = defer<object>();
    mocks.findBuyer.mockReturnValueOnce(search.promise);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    mocks.getIsOnline.mockReturnValue(false);
    search.resolve({ buyer: BUYER });
    await drain();

    expect(mocks.startAutoreply).not.toHaveBeenCalled();
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.reportResult).not.toHaveBeenCalled();
  });

  test('Says nothing for an answer that will not be written: the server is told how it ended', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.findBuyer.mockResolvedValueOnce(undefined);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();

    expect(mocks.startAutoreply).not.toHaveBeenCalled();
    expect(getReports()).toEqual([{ notification_id: 1, status: 'buyer_not_found', attempt: 1 }]);
  });
});

describe('Connection with Telegram', () => {
  test('Keeps a message of the bot that comes without the connection and asks about it once it is back', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();

    claimWith(buildTask(1));
    setIsOnline(true);
    await drain();

    expect(getMessageClaims()).toEqual([{ bot_message_id: 4821, links: [MESSAGE_LINK] }]);
    expect(mocks.findBuyer).toHaveBeenCalledWith(buildTask(1), {
      botChatId: mocks.BOT_ID, botMessageId: 4821, authorUserId: '777',
    });
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('Asks about nothing that has become too old for an answer while it waited', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);

    handleAutoReplyMessage(buildBotMessage(1, { date: getNow() - 890 }));
    handleAutoReplyMessage(buildBotMessage(2, { date: getNow() }));
    await advance(11000);
    setIsOnline(true);
    await drain();

    expect(getMessageClaims().map((request) => request.bot_message_id)).toEqual([2]);
  });

  test('Keeps the fifty latest messages and asks about them in the order they came', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);

    for (let id = 1; id <= 55; id++) {
      handleAutoReplyMessage(buildBotMessage(id));
    }
    // The same message twice is one question
    handleAutoReplyMessage(buildBotMessage(55));
    setIsOnline(true);
    await drain();
    await drain();

    expect(getMessageClaims().map((request) => request.bot_message_id)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 6),
    );
  });

  test('Keeps the rest when the connection is lost again', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));

    const claim = defer<GbClaimResponse>();
    mocks.claimAutoreply.mockReturnValueOnce(claim.promise);
    setIsOnline(true);
    await drain();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    setIsOnline(false);
    claim.resolve(EMPTY);
    await drain();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    setIsOnline(true);
    await drain();
    expect(getMessageClaims().map((request) => request.bot_message_id)).toEqual([1, 2]);
  });

  test('Leaves the rest alone after an answer that puts the questions off', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'schedule' });

    setIsOnline(true);
    await advance(2 * MINUTE_MS);

    expect(getMessageClaims().map((request) => request.bot_message_id)).toEqual([1]);
  });

  test('Asks about nothing when answers are off as the connection returns', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    handleAutoReplyMessage(buildBotMessage(1));

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
    setIsOnline(true);
    await drain();
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    notifyServerState();
    await drain();

    expect(getMessageClaims()).toEqual([]);
  });

  test('Forgets the kept messages when the service stops', async () => {
    const { handleAutoReplyMessage, stopAutoReply, startAutoReply } = await start();
    setIsOnline(false);
    handleAutoReplyMessage(buildBotMessage(1));

    stopAutoReply();
    startAutoReply();
    setIsOnline(true);
    await drain();

    expect(getMessageClaims()).toEqual([]);
  });

  test('Asks for nothing without the connection, whatever the server has said waits', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 1 });
    const watch = defer<GbWatchResponse>();
    mocks.keepWatch.mockReturnValueOnce(watch.promise);
    await start({ isFirstKept: true });
    mocks.claimAutoreply.mockClear();

    await advance(MINUTE_MS);
    mocks.getIsOnline.mockReturnValue(false);
    watch.resolve({ reason: '', live: 1 });
    await drain();
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();

    setIsOnline(true);
    await drain();
    expect(getClaims()).toEqual([{}]);
  });
});

describe('Outcome of a task', () => {
  async function answerOne(task = buildTask(1)) {
    const { handleAutoReplyMessage } = await start();
    claimWith(task);
    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();
  }

  test.each([
    ['a buyer that is not found', undefined, { status: 'buyer_not_found', detail: undefined }],
    [
      'a request to wait while looking for the buyer',
      { status: 'flood_wait', detail: 'FLOOD_WAIT_30', waitSeconds: 30 },
      // The whole account is told to wait, and the server is told for how long
      { status: 'flood_wait', detail: 'FLOOD_WAIT_30', wait_seconds: 30 },
    ],
    [
      'somebody who is not the author by the fingerprint',
      { status: 'buyer_not_found', detail: 'fingerprint_mismatch' },
      { status: 'buyer_not_found', detail: 'fingerprint_mismatch' },
    ],
    ['a buyer who takes paid messages only', { buyer: { ...BUYER, user: { ...BUYER.user, paidMessagesStars: 250 } } }, {
      status: 'buyer_refused', detail: 'paid_messages',
    }],
    ['the account itself', { buyer: { ...BUYER, user: { ...BUYER.user, id: '1000' } } }, {
      status: 'buyer_not_found', detail: 'self',
    }],
  ])('Sends nothing to %s', async (_, search, report) => {
    mocks.findBuyer.mockResolvedValueOnce(search);

    await answerOne();

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.startAutoreply).not.toHaveBeenCalled();
    expect(mocks.openChat).not.toHaveBeenCalled();
    expect(mocks.noteAnsweredChat).not.toHaveBeenCalled();
    expect(mocks.noteAnswered).not.toHaveBeenCalled();
    expect(getReports()).toEqual([{ notification_id: 1, attempt: 1, ...report }]);
  });

  test.each([
    [{ status: 'unknown' }, { status: 'unknown', detail: undefined }],
    [{ status: 'failed', error: 'USER_PRIVACY_RESTRICTED' }, {
      status: 'buyer_refused', detail: 'USER_PRIVACY_RESTRICTED',
    }],
    [{ status: 'failed', error: 'ALLOW_PAYMENT_REQUIRED_250' }, {
      status: 'buyer_refused', detail: 'ALLOW_PAYMENT_REQUIRED_250',
    }],
    [{ status: 'failed', error: 'PEER_ID_INVALID' }, { status: 'buyer_not_found', detail: 'PEER_ID_INVALID' }],
    [{ status: 'failed', error: 'CHAT_WRITE_FORBIDDEN' }, { status: 'failed', detail: 'CHAT_WRITE_FORBIDDEN' }],
  ])('Reports %j once and never sends again', async (sendResult, report) => {
    mocks.sendText.mockResolvedValueOnce(sendResult);

    await answerOne();
    await advance(10 * MINUTE_MS);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(mocks.noteAnsweredChat).not.toHaveBeenCalled();
    expect(mocks.noteAnswered).not.toHaveBeenCalled();
    expect(getReports()).toEqual([{ notification_id: 1, attempt: 1, ...report }]);
  });

  test('Reports a failure of the search itself', async () => {
    mocks.findBuyer.mockRejectedValueOnce(new Error('boom'));

    await answerOne();

    expect(getReports()).toEqual([{
      notification_id: 1, status: 'failed', detail: 'boom', attempt: 1,
    }]);
  });

  test('Sends a long text in parts, says once that it begins and counts it as sent when all have gone', async () => {
    const lines = Array.from({ length: 200 }, (_, i) => `${i} iPhone 17 Pro Max 256 Natural - 129.000`);

    await answerOne(buildTask(1, lines.join('\n')));

    const parts = mocks.sendText.mock.calls.map(([, text]) => text as string);
    expect(parts.length).toBe(3);
    expect(parts.join('\n')).toBe(lines.join('\n'));
    expect(mocks.startAutoreply).toHaveBeenCalledTimes(1);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', attempt: 1 }]);
    expect(mocks.noteAnswered).toHaveBeenCalledTimes(1);
  });

  test('Stops at the part that failed', async () => {
    mocks.sendText.mockResolvedValueOnce({ status: 'sent', message: {} });
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_90' });

    await answerOne(buildTask(1, `${'a'.repeat(4096)}\n${'b'.repeat(4096)}\n${'c'.repeat(10)}`));

    expect(mocks.sendText).toHaveBeenCalledTimes(2);
    expect(getReports()).toEqual([{
      notification_id: 1, status: 'flood_wait', detail: 'part 2/3: FLOOD_WAIT_90', attempt: 1, wait_seconds: 90,
    }]);
    // The buyer has the first part, so the dialog is one of the answered
    expect(mocks.noteAnsweredChat).toHaveBeenCalledTimes(1);
    expect(mocks.noteAnsweredChat).toHaveBeenCalledWith('777');
    // And an answer that has not gone whole gets no mark
    expect(mocks.noteAnswered).not.toHaveBeenCalled();
  });

  test('Names the part after which nothing is known', async () => {
    mocks.sendText.mockResolvedValueOnce({ status: 'sent', message: {} });
    mocks.sendText.mockResolvedValueOnce({ status: 'unknown' });

    await answerOne(buildTask(1, `${'a'.repeat(4096)}\n${'b'.repeat(4096)}`));

    expect(mocks.sendText).toHaveBeenCalledTimes(2);
    expect(getReports()).toEqual([{
      notification_id: 1, status: 'unknown', detail: 'part 2/2', attempt: 1,
    }]);
    expect(mocks.noteAnswered).not.toHaveBeenCalled();
  });
});

describe('Mark of an answered notification', () => {
  test('The answer is noted for its mark once it has gone and is reported, with the message of its claim', async () => {
    const { handleAutoReplyMessage } = await start();
    const task = buildTask(1);
    claimWith(task);
    const claimedAt = Date.now();

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();

    expect(mocks.noteAnswered).toHaveBeenCalledTimes(1);
    expect(mocks.noteAnswered).toHaveBeenCalledWith(
      task, { botChatId: mocks.BOT_ID, botMessageId: 4821, authorUserId: '777' }, claimedAt,
    );
    expect(mocks.reportResult.mock.invocationCallOrder[0]).toBeLessThan(mocks.noteAnswered.mock.invocationCallOrder[0]);
    expect(mocks.sendText.mock.invocationCallOrder[0]).toBeLessThan(mocks.noteAnswered.mock.invocationCallOrder[0]);
  });

  test('Gives each answer the message of its own claim', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(4821));
    handleAutoReplyMessage(buildBotMessage(4822));
    await advance(INTERVAL_MS);

    expect(mocks.noteAnswered.mock.calls.map(([task, hint]) => [task.notification_id, hint.botMessageId])).toEqual([
      [1, 4821], [2, 4822],
    ]);
  });

  test('The marks that wait are tried again every minute, and the service starts and stops them', async () => {
    const { stopAutoReply } = await start();
    expect(mocks.startMarks).toHaveBeenCalledTimes(1);
    expect(mocks.retryMarks).not.toHaveBeenCalled();

    await advance(2 * MINUTE_MS);
    expect(mocks.retryMarks).toHaveBeenCalledTimes(2);

    stopAutoReply();
    expect(mocks.stopMarks).toHaveBeenCalledTimes(1);
    expect(mocks.resetAnswerMarks).toHaveBeenCalledTimes(1);
  });
});

describe('The watch', () => {
  test('Tells the server that it is alive as the service starts and every minute after', async () => {
    await start({ isFirstKept: true });
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    // The server hands out nothing to that, and nothing is asked for
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();

    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);

    await advance(5 * MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(7);
  });

  test('Does not say it twice in half a minute, however many reasons come', async () => {
    await start({ isFirstKept: true });

    notifyServerState();
    setIsOnline(true);
    showPage();
    await advance(29000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    await advance(1000);
    notifyServerState();
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
  });

  test('Does not say it again while the server has not answered the last time', async () => {
    const watch = defer<GbWatchResponse>();
    mocks.keepWatch.mockReturnValue(watch.promise);
    await start({ isFirstKept: true });

    await advance(3 * MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    watch.resolve(QUIET);
    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
  });

  test('Says it as the connection returns and as the seller comes back to the page', async () => {
    await start();

    await advance(31000);
    setIsOnline(true);
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    // A tab the browser had put to sleep: its minute has not come, and the seller is asked now
    await advance(31000);
    mocks.keepWatch.mockClear();
    showPage();
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
  });

  test('On a computer a tab that is hidden says nothing of it at once, and goes on saying it is alive', async () => {
    await start();
    await advance(31000);

    hidePage();
    await drain();
    expect(mocks.keepWatch).not.toHaveBeenCalled();

    // The minute comes: the tab is alive, and says where it is
    await advance(29000);
    expect(mocks.keepWatch.mock.calls).toEqual([[true]]);
  });

  test('A page in a phone tells the server at once that it has left the screen, and that it is back', async () => {
    mocks.isMobile = true;
    await start({ isFirstKept: true });
    expect(mocks.keepWatch.mock.calls).toEqual([[false]]);

    // Seconds after the last sign of life: for anything else that would be too soon
    await advance(5000);
    hidePage();
    await drain();
    expect(mocks.keepWatch.mock.calls).toEqual([[false], [true]]);

    // The seller is looking at the page again before the minute the server waits is out
    await advance(5000);
    showPage();
    await drain();
    expect(mocks.keepWatch.mock.calls).toEqual([[false], [true], [false]]);
  });

  test('A page in a phone that is still running off the screen goes on saying so', async () => {
    mocks.isMobile = true;
    await start();

    hidePage();
    await advance(2 * MINUTE_MS);

    expect(mocks.keepWatch.mock.calls).toEqual([[true], [true], [true]]);
  });

  test('What the page in a phone became while a sign of life was on its way is said after it', async () => {
    mocks.isMobile = true;
    await start();
    const watch = defer<GbWatchResponse>();
    mocks.keepWatch.mockReturnValueOnce(watch.promise);
    await advance(MINUTE_MS);
    expect(mocks.keepWatch.mock.calls).toEqual([[false]]);

    hidePage();
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    watch.resolve(QUIET);
    await drain();
    expect(mocks.keepWatch.mock.calls).toEqual([[false], [true]]);
  });

  test('A page in a phone that left the screen and came back within one request owes one sign of life', async () => {
    mocks.isMobile = true;
    await start();
    const watch = defer<GbWatchResponse>();
    mocks.keepWatch.mockReturnValueOnce(watch.promise);
    await advance(MINUTE_MS);

    hidePage();
    showPage();
    watch.resolve(QUIET);
    await drain();

    expect(mocks.keepWatch.mock.calls).toEqual([[false], [false]]);
  });

  test('A page in a phone that comes back with no connection says so as soon as there is one', async () => {
    mocks.isMobile = true;
    await start({ isFirstKept: true });
    await advance(5000);
    hidePage();
    await drain();
    expect(mocks.keepWatch.mock.calls).toEqual([[false], [true]]);

    // A phone drops the connection of a page it does not show, and has not got it back as the page is shown
    mocks.getIsOnline.mockReturnValue(false);
    await advance(5000);
    showPage();
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);

    // Seconds after the last sign of life, which for any other reason would be too soon
    await advance(3000);
    setIsOnline(true);
    await drain();
    expect(mocks.keepWatch.mock.calls).toEqual([[false], [true], [false]]);

    // It was owed once
    await advance(3000);
    setIsOnline(true);
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(3);
  });

  test('A sign of life the server did not get is sent once more in ten seconds, and only once', async () => {
    await start({ isFirstKept: true });
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    mocks.keepWatch.mockRejectedValueOnce(new Error('no answer'));
    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
    await advance(9000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
    await advance(1000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(3);

    // The server is down for longer: the second try fails as well, and the next one comes with the minute
    mocks.keepWatch.mockRejectedValue(new Error('no answer'));
    await advance(50000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(4);
    await advance(10000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(5);
    await advance(40000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(5);
    await advance(10000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(6);
    await advance(30000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(6);

    // It answers again, and a failure after that is tried again like the first
    mocks.keepWatch.mockResolvedValue(QUIET);
    await advance(30000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(7);
    mocks.keepWatch.mockRejectedValueOnce(new Error('no answer'));
    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(8);
    await advance(10000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(9);
  });

  test('A sign of life is not sent again for a service that has been stopped', async () => {
    const { stopAutoReply } = await start({ isFirstKept: true });
    mocks.keepWatch.mockRejectedValueOnce(new Error('no answer'));
    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);

    stopAutoReply();
    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
  });

  test('A page in a phone says nothing of the screen while it could not answer, nor once stopped', async () => {
    mocks.isMobile = true;
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
    const { stopAutoReply } = await start();

    hidePage();
    showPage();
    await drain();
    expect(mocks.keepWatch).not.toHaveBeenCalled();

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    stopAutoReply();
    hidePage();
    await drain();
    expect(mocks.keepWatch).not.toHaveBeenCalled();
  });

  test.each([
    ['there is no connection with Telegram', () => mocks.getIsOnline.mockReturnValue(false)],
    ['the seller has the answers off', () => mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false })],
    ['the server has the answers off', () => mocks.getServerConfig.mockReturnValue({
      autoreply: { ...CONFIG.autoreply, enabled: false },
    })],
    ['the account is not bound', () => mocks.getJwt.mockReturnValue(undefined)],
    ['the server keeps no watch', () => mocks.getServerConfig.mockReturnValue(OLD_CONFIG)],
  ])('Says nothing while %s: the server ends the watch by the silence', async (_, prepare) => {
    prepare();
    await start({ isFirstKept: true });

    await advance(5 * MINUTE_MS);

    expect(mocks.keepWatch).not.toHaveBeenCalled();
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Waits for the settings of the server and says it as soon as they have the answers on', async () => {
    mocks.getServerSettings.mockReturnValue(undefined);
    await start({ isFirstKept: true });
    expect(mocks.keepWatch).not.toHaveBeenCalled();

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    notifyServerState();
    await drain();

    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    expect(mocks.flushPendingReports).toHaveBeenCalledTimes(2);
  });

  test('Says it at once when the seller turns the answers on, however lately it was said', async () => {
    await start({ isFirstKept: true });
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
    notifyServerState();
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    notifyServerState();
    await drain();

    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
  });

  test('Asks for the requests the server says wait, one at a time, until none is left', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 2 });
    claimWith(buildTask(1));
    claimWith(buildTask(2));
    await start({ isFirstKept: true });

    // No message of the bot has brought them, so the server is asked without one
    expect(getClaims()).toEqual([{}]);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await advance(INTERVAL_MS);
    expect(getClaims()).toEqual([{}, {}]);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);

    await advance(INTERVAL_MS);
    expect(getClaims()).toEqual([{}, {}, {}]);

    await advance(50000);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(3);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);
  });

  test('Asks for nothing by itself while the server says that nothing waits', async () => {
    await start({ isFirstKept: true });

    await advance(10 * MINUTE_MS);

    expect(mocks.keepWatch).toHaveBeenCalledTimes(11);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Finds the notification of a request no message has brought: the buyer and the mark come from it', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 1 });
    const task = buildTask(1);
    claimWith(task);
    mocks.findNotification.mockResolvedValueOnce(buildBotMessage(4900));
    const claimedAt = Date.now();
    await start({ isFirstKept: true });

    const hint = { botChatId: mocks.BOT_ID, botMessageId: 4900, authorUserId: '777' };
    expect(mocks.findNotification).toHaveBeenCalledWith(task, {}, claimedAt);
    expect(mocks.findBuyer).toHaveBeenCalledWith(task, hint);
    expect(mocks.noteAnswered).toHaveBeenCalledWith(task, hint, claimedAt);
  });

  test('Answers all the same when the notification is not found or the search for it fails', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 2 });
    claimWith(buildTask(1));
    claimWith(buildTask(2));
    mocks.findNotification.mockResolvedValueOnce(undefined);
    mocks.findNotification.mockRejectedValueOnce(new Error('boom'));
    await start({ isFirstKept: true });

    await advance(INTERVAL_MS);

    expect(mocks.sendText).toHaveBeenCalledTimes(2);
    expect(mocks.findBuyer).toHaveBeenLastCalledWith(buildTask(2), {});
  });

  test('Does not look for the notification of a task a message has claimed', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();

    expect(mocks.findNotification).not.toHaveBeenCalled();
  });

  test.each(['disabled', 'server_disabled', 'denied', 'schedule'] as const)(
    'Asks for nothing for a minute when the server answers "%s" to the sign of life',
    async (reason) => {
      if (reason === 'schedule') {
        mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true, schedule: NO_HOURS });
      }
      mocks.keepWatch.mockResolvedValueOnce({ reason, live: 0 });
      const { handleAutoReplyMessage, getAutoReplyState } = await start({ isFirstKept: true });

      handleAutoReplyMessage(buildBotMessage(1));
      await drain();
      expect(mocks.claimAutoreply).not.toHaveBeenCalled();
      expect(getAutoReplyState().lastEmptyReason).toBe(reason);

      // The next sign of life is let through: the hours of the answers have come
      await advance(MINUTE_MS);
      handleAutoReplyMessage(buildBotMessage(2));
      await drain();
      expect(getMessageClaims().map((request) => request.bot_message_id)).toEqual([2]);
    },
  );

  test('Takes the end of a pause from the answer to the sign of life', async () => {
    // Between two signs of life, so that none of them falls on the very end of the pause
    const pausedUntil = Date.now() + 5.5 * MINUTE_MS;
    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: new Date(pausedUntil).toISOString(),
    });
    const { getAutoReplyState } = await start({ isFirstKept: true });

    expect(getAutoReplyState().pausedUntil).toBe(pausedUntil);

    await advance(5 * MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
  });

  test('Stops when the service stops and starts anew with it', async () => {
    const { stopAutoReply, startAutoReply } = await start({ isFirstKept: true });

    stopAutoReply();
    showPage();
    await advance(5 * MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    startAutoReply();
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);

    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(3);
  });

  test('An answer of the server that comes after a stop changes nothing', async () => {
    const watch = defer<GbWatchResponse>();
    mocks.keepWatch.mockReturnValueOnce(watch.promise);
    const { stopAutoReply, startAutoReply, getAutoReplyState } = await start({ isFirstKept: true });

    stopAutoReply();
    startAutoReply();
    watch.resolve({ reason: '', live: 3, missed: MISSED });
    await drain();

    expect(getAutoReplyState().missed).toBeUndefined();
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });
});

describe('What came while nobody was answering', () => {
  async function startWithQuestion() {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });

    return start({ isFirstKept: true });
  }

  test('Is not answered: the seller is asked', async () => {
    const { getAutoReplyState } = await startWithQuestion();

    expect(getAutoReplyState().missed).toEqual(MISSED);

    await advance(10 * MINUTE_MS);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.dismissMissed).not.toHaveBeenCalled();
  });

  test('The question follows what the server counts, and goes when the server has none', async () => {
    const { getAutoReplyState } = await startWithQuestion();

    const later = { ...MISSED, recent: 1, since_seconds: 3660 };
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: later });
    await advance(MINUTE_MS);
    expect(getAutoReplyState().missed).toEqual(later);

    // Every one of them has become too old for an answer
    await advance(MINUTE_MS);
    expect(getAutoReplyState().missed).toBeUndefined();
  });

  test('The requests of the watch are answered meanwhile', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await startWithQuestion();
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getAutoReplyState().missed).toEqual(MISSED);
  });

  // A pause ends the watch, and the server may tell of it in its answer to a claim, before any sign of
  // life has. The question stayed on the screen then: the seller's yes was written into the journal, and
  // nobody was answered.
  test.each([
    ['a pause', { reason: 'paused', paused_until: '2099-01-01T00:00:00Z' }],
    ['the answers switched off', { reason: 'disabled' }],
    ['the answers switched off by the server', { reason: 'server_disabled' }],
    ['the answers taken from the seller', { reason: 'denied' }],
    ['a refusal this build does not know', { reason: 'other' }],
  ] as const)('The question goes when a claim is answered with %s', async (_, refusal) => {
    const { handleAutoReplyMessage, answerMissed, getAutoReplyState } = await startWithQuestion();
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], ...refusal });

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();

    expect(getAutoReplyState().missed).toBeUndefined();

    // Nothing to say yes to, and nothing is written down
    answerMissed();
    await drain();
    expect(getJournal('missed')).toEqual([]);
    expect(getClaims().filter(({ missed_watch: watch }) => watch !== undefined)).toEqual([]);
  });

  test.each([
    ['there is nothing to answer', { reason: 'none' }],
    ['the server does not know the message yet', { reason: 'not_found' }],
    ['a wait Telegram has named', { reason: 'paused', paused_until: '2099-01-01T00:00:00Z', paused_by: 'flood_wait' }],
  ] as const)('The question stays when a claim is told that %s', async (_, answer) => {
    const { handleAutoReplyMessage, getAutoReplyState } = await startWithQuestion();
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], ...answer });

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();

    expect(getAutoReplyState().missed).toEqual(MISSED);
  });

  test('An answer Telegram refused does not end the answers the seller has agreed to', async () => {
    const { answerMissed } = await startWithQuestion();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'PEER_FLOOD' });
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    answerMissed();
    await drain();
    expect(getClaims()).toEqual([{ missed_watch: 7 }]);

    await advance(FAILURE_HOLD_MS);
    expect(getClaims()).toEqual([{ missed_watch: 7 }, { missed_watch: 7 }]);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);
  });

  test('On a yes asks for them one at a time, naming the watch the seller agreed in', async () => {
    const { answerMissed, getAutoReplyState } = await startWithQuestion();
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    answerMissed();
    expect(getAutoReplyState().missed).toBeUndefined();
    await drain();
    expect(getClaims()).toEqual([{ missed_watch: 7 }]);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await advance(INTERVAL_MS);
    expect(getClaims()).toEqual([{ missed_watch: 7 }, { missed_watch: 7 }]);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);

    // The third time the server has none left
    await advance(INTERVAL_MS);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(3);

    await advance(50000);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(3);
    expect(getJournal('missed')).toEqual([expect.objectContaining({ status: 'answer', detail: '2' })]);
    expect(mocks.dismissMissed).not.toHaveBeenCalled();
  });

  test('Does not ask again while the yes is being carried out', async () => {
    const { answerMissed, getAutoReplyState } = await startWithQuestion();
    mocks.claimAutoreply.mockResolvedValue({ tasks: [buildTask(1)], reason: '' });
    mocks.keepWatch.mockResolvedValue({ reason: '', live: 0, missed: { ...MISSED, recent: 1 } });

    answerMissed();
    await advance(MINUTE_MS);

    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
    expect(getAutoReplyState().missed).toBeUndefined();
    expect(getClaims().every((request) => request.missed_watch === 7)).toBe(true);
  });

  test('They go before the messages that wait: they get too old sooner', async () => {
    const { answerMissed, handleAutoReplyMessage } = await startWithQuestion();
    setIsOnline(false);
    handleAutoReplyMessage(buildBotMessage(4821));
    answerMissed();
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    setIsOnline(true);
    await advance(2 * INTERVAL_MS);

    // The third time the server has none of them left, and the message is asked about at once
    expect(getClaims()).toEqual([
      { missed_watch: 7 }, { missed_watch: 7 }, { missed_watch: 7 }, { bot_message_id: 4821, links: [MESSAGE_LINK] },
    ]);
  });

  test('A yes given in a watch that has ended is no yes: the seller is asked about the new one', async () => {
    const { answerMissed, getAutoReplyState } = await startWithQuestion();
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'missed' });
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: { ...MISSED, watch: 8, recent: 5 } });

    answerMissed();
    await drain();

    // Asked at once, however lately the server was told of this client
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
    expect(getAutoReplyState().missed).toEqual({ ...MISSED, watch: 8, recent: 5 });
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('The yes is over when the sign of life shows another watch', async () => {
    const { answerMissed, getAutoReplyState } = await startWithQuestion();
    mocks.claimAutoreply.mockResolvedValue({ tasks: [buildTask(1)], reason: '' });
    const send = defer<{ status: string }>();
    mocks.sendText.mockReturnValueOnce(send.promise);
    mocks.keepWatch.mockResolvedValue({ reason: '', live: 0, missed: { ...MISSED, watch: 8 } });

    answerMissed();
    await advance(MINUTE_MS);
    send.resolve({ status: 'sent' });
    await advance(MINUTE_MS);

    expect(getAutoReplyState().missed).toEqual({ ...MISSED, watch: 8 });
    expect(getClaims()).toEqual([{ missed_watch: 7 }]);
  });

  test('On a no tells the server, and nothing is answered', async () => {
    const { declineMissed, getAutoReplyState } = await startWithQuestion();

    declineMissed();
    expect(getAutoReplyState().missed).toBeUndefined();
    await advance(5 * MINUTE_MS);

    expect(mocks.dismissMissed).toHaveBeenCalledTimes(1);
    expect(mocks.dismissMissed).toHaveBeenCalledWith(7);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
    expect(getJournal('missed')).toEqual([expect.objectContaining({ status: 'decline', detail: '2' })]);
  });

  test('A no the server has not heard is said again, and the seller is not asked twice', async () => {
    const { declineMissed, getAutoReplyState } = await startWithQuestion();
    mocks.dismissMissed.mockRejectedValueOnce(new Error('Failed to fetch'));
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });

    declineMissed();
    await advance(MINUTE_MS);

    expect(mocks.dismissMissed).toHaveBeenCalledTimes(2);
    expect(getAutoReplyState().missed).toBeUndefined();

    // Another gap is another question
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: { ...MISSED, watch: 9 } });
    await advance(MINUTE_MS);
    expect(getAutoReplyState().missed).toEqual({ ...MISSED, watch: 9 });
    expect(mocks.dismissMissed).toHaveBeenCalledTimes(2);
  });

  test('A message about such a request is not answered, and the rest of them cost one more question', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    // What Telegram brings as the tab wakes up: the notifications of the time it slept
    handleAutoReplyMessage(buildBotMessage(1, { date: getNow() - 300 }));
    handleAutoReplyMessage(buildBotMessage(2, { date: getNow() - 200 }));
    handleAutoReplyMessage(buildBotMessage(3, { date: getNow() - 100 }));
    handleAutoReplyMessage(buildBotMessage(4, { date: getNow() - 50 }));
    mocks.claimAutoreply.mockResolvedValue({ tasks: [], reason: 'missed' });
    mocks.keepWatch.mockResolvedValue({ reason: '', live: 0, missed: MISSED });

    setIsOnline(true);
    await advance(10000);

    // The oldest, then the newest: everything between them came while nobody was answering as well
    expect(getMessageClaims().map((request) => request.bot_message_id)).toEqual([1, 4]);
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test('After such a message the newer ones are still answered', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    handleAutoReplyMessage(buildBotMessage(1, { date: getNow() - 300 }));
    handleAutoReplyMessage(buildBotMessage(2, { date: getNow() - 200 }));
    handleAutoReplyMessage(buildBotMessage(3, { date: getNow() }));
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'missed' });
    claimWith(buildTask(3));
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'missed' });

    setIsOnline(true);
    await advance(INTERVAL_MS);

    expect(getMessageClaims().map((request) => request.bot_message_id)).toEqual([1, 3, 2]);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['the service stops', (autoReply: { stopAutoReply: NoneToVoidFunction }) => autoReply.stopAutoReply()],
    ['the seller turns the answers off', () => {
      mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
      notifyServerState();
    }],
  ])('The question and the yes are over when %s', async (_, end) => {
    const autoReply = await startWithQuestion();
    expect(autoReply.getAutoReplyState().missed).toEqual(MISSED);

    end(autoReply);
    expect(autoReply.getAutoReplyState().missed).toBeUndefined();

    autoReply.answerMissed();
    autoReply.declineMissed();
    await advance(MINUTE_MS);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
    expect(mocks.dismissMissed).not.toHaveBeenCalled();
  });

  test('The question is over when the server refuses the answers', async () => {
    const { getAutoReplyState, answerMissed } = await startWithQuestion();
    mocks.claimAutoreply.mockResolvedValue({ tasks: [buildTask(1)], reason: '' });
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'schedule', live: 0 });

    await advance(MINUTE_MS);
    expect(getAutoReplyState().missed).toBeUndefined();

    answerMissed();
    await advance(5 * MINUTE_MS);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });
});

describe('Manual check', () => {
  test('Asks the server at once and tells how many requests wait', async () => {
    const { checkNow } = await start();
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 2 });
    claimWith(buildTask(1));

    // Half a minute has not passed since the last sign of life
    expect(await checkNow()).toEqual({ taskCount: 2 });
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    await drain();
    expect(getClaims()[0]).toEqual({});
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('Tells why nothing came and what went wrong', async () => {
    const { checkNow, stopAutoReply, startAutoReply } = await start();

    expect(await checkNow()).toEqual({ taskCount: 0, reason: 'none' });

    mocks.keepWatch.mockResolvedValueOnce({ reason: 'schedule', live: 0 });
    expect(await checkNow()).toEqual({ taskCount: 0, reason: 'schedule' });

    mocks.keepWatch.mockRejectedValueOnce(new Error('Failed to fetch'));
    expect(await checkNow()).toEqual({ taskCount: 0, error: 'Failed to fetch' });

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
    expect(await checkNow()).toEqual({ taskCount: 0, reason: 'disabled' });
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });

    mocks.getServerConfig.mockReturnValue(OLD_CONFIG);
    expect(await checkNow()).toEqual({ taskCount: 0, error: 'OLD_SERVER' });
    mocks.getServerConfig.mockReturnValue(CONFIG);

    mocks.getIsOnline.mockReturnValue(false);
    expect(await checkNow()).toEqual({ taskCount: 0, error: 'OFFLINE' });
    mocks.getIsOnline.mockReturnValue(true);

    stopAutoReply();
    expect(await checkNow()).toEqual({ taskCount: 0, error: 'NOT_RUNNING' });

    startAutoReply();
    mocks.keepWatch.mockClear();
    expect(await checkNow()).toEqual({ taskCount: 0, reason: 'none' });
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Shows the question about what came while nobody was answering', async () => {
    const { checkNow, getAutoReplyState } = await start();
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });

    expect(await checkNow()).toEqual({ taskCount: 0, reason: 'none' });

    expect(getAutoReplyState().missed).toEqual(MISSED);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });
});

describe('A server that keeps no watch', () => {
  beforeEach(() => {
    mocks.getServerConfig.mockReturnValue(OLD_CONFIG);
  });

  test('Is asked about the messages of the bot only, and answers go one by one without a word to it', async () => {
    const { handleAutoReplyMessage } = await start({ isFirstKept: true });
    // It gives every request of the author at once, and names no taking
    claimWith(buildOldTask(1), buildOldTask(2));

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await advance(INTERVAL_MS - 1);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);

    await advance(10 * MINUTE_MS);
    expect(mocks.keepWatch).not.toHaveBeenCalled();
    expect(mocks.startAutoreply).not.toHaveBeenCalled();
    expect(getClaims()).toEqual([{ bot_message_id: 4821, links: [MESSAGE_LINK] }]);
    expect(getReports()).toEqual([
      { notification_id: 1, status: 'sent' },
      { notification_id: 2, status: 'sent' },
    ]);
    expect(getReports().every((report) => !('attempt' in report))).toBe(true);
  });

  test('Is told of the answers a stop has left unwritten: it gave them for good', async () => {
    const { handleAutoReplyMessage, stopAutoReply } = await start();
    claimWith(buildOldTask(1), buildOldTask(2));

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();
    stopAutoReply();
    await advance(INTERVAL_MS);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()).toEqual([
      { notification_id: 1, status: 'sent' },
      { notification_id: 2, status: 'failed', detail: 'skipped: stopped' },
    ]);
  });

  test('Is told of the answers the spam limit has left unwritten', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'PEER_FLOOD' });
    claimWith(buildOldTask(1), buildOldTask(2));

    handleAutoReplyMessage(buildBotMessage(4821));
    await advance(5 * MINUTE_MS);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()).toEqual([
      expect.objectContaining({ notification_id: 1, status: 'spam_limited' }),
      { notification_id: 2, status: 'failed', detail: 'skipped: spam_limited' },
    ]);
  });

  test('Gives up an answer that has waited longer than a notification may be answered', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_1000' });
    claimWith(buildOldTask(1), buildOldTask(2));

    handleAutoReplyMessage(buildBotMessage(4821));
    await advance(1000 * 1000);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()[1]).toEqual({ notification_id: 2, status: 'failed', detail: 'skipped: stale' });
  });
});

describe('Word of @SpamBot', () => {
  function getSpamReports() {
    return mocks.reportSpamCheck.mock.calls.map(([report]) => report);
  }

  function pauseUntil(until: number): GbSpamCheckResponse {
    return { reason: 'paused', paused_until: new Date(until).toISOString(), retry: 0 };
  }

  test('Asks the bot when the server says so, tells the server its word, and waits as long as told', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    const limitedUntil = Date.now() + 29 * 60 * MINUTE_MS;
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    mocks.askSpamBot.mockResolvedValueOnce({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    mocks.reportSpamCheck.mockResolvedValueOnce(pauseUntil(limitedUntil));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(5 * MINUTE_MS);

    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
    expect(getSpamReports()).toEqual([{
      status: 'limited', limited_until: new Date(limitedUntil).toISOString(), premium: false, detail: BOT_LIMITED_TEXT,
    }]);
    expect(getAutoReplyState().pausedUntil).toBe(limitedUntil);
    // The seller reads in the journal that the bot was written to, and what it said
    expect(getJournal('spamCheck')).toEqual([{
      date: expect.any(Number), type: 'spamCheck', status: 'limited', until: limitedUntil, detail: BOT_LIMITED_TEXT,
    }]);
    // Nothing is asked for while the pause lasts, and no buyer was written to
    expect(getClaims().map((request) => request.bot_message_id)).toEqual([1]);
    expect(mocks.keepWatch).not.toHaveBeenCalled();
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  test.each([
    [{ status: 'open', text: BOT_FREE_TEXT, replyId: 31 }, { status: 'open', premium: false, detail: BOT_FREE_TEXT }],
    [{ status: 'failed', detail: 'NO_ANSWER' }, { status: 'failed', premium: false, detail: 'NO_ANSWER' }],
  ])('Tells the server of an answer that names no end, and of no answer: %j', async (answer, report) => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    mocks.askSpamBot.mockResolvedValueOnce(answer);
    mocks.reportSpamCheck.mockResolvedValueOnce(pauseUntil(Date.now() + 60 * MINUTE_MS));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();

    expect(getSpamReports()).toEqual([report]);
    expect(getJournal('spamCheck')).toEqual([
      expect.objectContaining({ status: report.status, until: undefined, detail: report.detail }),
    ]);
  });

  test('The request that was asked about when the server sent to the bot is answered after it', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await advance(MINUTE_MS);

    // The message is not asked about again: its request waits on the server with the others of the watch
    expect(getClaims()).toEqual([{ bot_message_id: 1, links: [MESSAGE_LINK] }, {}, {}]);
    expect(getReports()).toEqual([expect.objectContaining({ notification_id: 1, status: 'sent' })]);
    expect(getJournal('spamCheck').map(({ status }) => status)).toEqual(['open']);
  });

  test('With Telegram Premium the answers Telegram refused go again, before anything new', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    const limitedUntil = Date.now() + 29 * 60 * MINUTE_MS;
    mocks.getHasPremium.mockReturnValue(true);
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    mocks.askSpamBot.mockResolvedValueOnce({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    mocks.reportSpamCheck.mockResolvedValueOnce({ reason: '', retry: 2 });
    // What the server gives back is taken like any request that waits, as the next attempt at it
    claimWith(buildTask(11, undefined, 2));
    claimWith(buildTask(12, undefined, 2));
    mocks.claimAutoreply.mockResolvedValueOnce(EMPTY);
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(MINUTE_MS);

    expect(getSpamReports()).toEqual([expect.objectContaining({ status: 'limited', premium: true })]);
    expect(getClaims()).toEqual([
      { bot_message_id: 1, links: [MESSAGE_LINK] }, {}, {}, {}, { bot_message_id: 2, links: [MESSAGE_LINK] },
    ]);
    expect(getReports().map((report) => [report.notification_id, report.status, report.attempt])).toEqual([
      [11, 'sent', 2], [12, 'sent', 2], [2, 'sent', 1],
    ]);
    // Whatever the bot said, there is no pause while the server names none
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
    expect(getJournal('spamCheck')).toEqual([
      expect.objectContaining({ status: 'limited', until: limitedUntil }),
      expect.objectContaining({ status: 'retry', detail: '2' }),
    ]);
  });

  test('With Telegram Premium stops when the answers are refused again and the server names the pause', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    const limitedUntil = Date.now() + 29 * 60 * MINUTE_MS;
    mocks.getHasPremium.mockReturnValue(true);
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    mocks.askSpamBot.mockResolvedValueOnce({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    mocks.reportSpamCheck.mockResolvedValueOnce({ reason: '', retry: 1 });
    claimWith(buildTask(11, undefined, 2));
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'PEER_FLOOD' });
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: new Date(limitedUntil).toISOString(),
    });

    handleAutoReplyMessage(buildBotMessage(1));
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(MINUTE_MS);

    expect(getReports()).toEqual([
      expect.objectContaining({ notification_id: 11, status: 'spam_limited', attempt: 2 }),
    ]);
    expect(getClaims()).toEqual([{ bot_message_id: 1, links: [MESSAGE_LINK] }, {}, {}]);
    expect(getAutoReplyState().pausedUntil).toBe(limitedUntil);
    // The bot is not asked a second time: the server has its word already
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
  });

  test('Asks the bot when a sign of life is answered with it, and keeps the question about the missed', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });
    const { getAutoReplyState } = await start({ isFirstKept: true });
    expect(getAutoReplyState().missed).toEqual(MISSED);

    mocks.keepWatch.mockResolvedValueOnce({ reason: 'spam_check', live: 0 });
    await advance(MINUTE_MS);

    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
    expect(getSpamReports()).toHaveLength(1);
    // The server has not ended the watch, so the seller's question stands
    expect(getAutoReplyState().missed).toEqual(MISSED);
    // What came while the bot was asked is taken as soon as the server lets
    expect(getClaims()).toEqual([{}]);
  });

  test('Does not write to the bot again for a server that could not be told', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    mocks.reportSpamCheck.mockRejectedValue(new Error('502'));
    mocks.keepWatch.mockResolvedValue({ reason: 'spam_check', live: 0 });

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
    expect(getSpamReports()).toHaveLength(1);

    // The server says at every sign of life that it still waits, and is told the same word again
    await advance(SPAM_REPORT_KEEP_MS - MINUTE_MS);
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
    expect(getSpamReports().length).toBeGreaterThan(3);
    expect(new Set(getSpamReports().map((report) => JSON.stringify(report))).size).toBe(1);
    expect(getJournal('spamCheck')).toHaveLength(1);

    // A word that old may not be true any more
    await advance(2 * MINUTE_MS);
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(2);
    expect(getJournal('spamCheck')).toHaveLength(2);
  });

  test('Asks for nothing right after a word the server could not be told', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK).mockResolvedValueOnce(SPAM_CHECK);
    mocks.reportSpamCheck.mockRejectedValueOnce(new Error('502'));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    handleAutoReplyMessage(buildBotMessage(2));
    await advance(FAILURE_HOLD_MS - 1);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await advance(1);
    // The next request finds the server still waiting, and the word the bot gave is passed on. Then
    // comes what waited meanwhile.
    expect(getClaims().map((request) => request.bot_message_id)).toEqual([1, 2, undefined]);
    expect(getSpamReports()).toHaveLength(2);
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
  });

  test('A server that waits for no word any more is asked what it has decided, and the word is forgotten', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK).mockResolvedValueOnce(SPAM_CHECK);
    // Another device has told the server already
    mocks.reportSpamCheck.mockResolvedValueOnce(undefined);

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    expect(getSpamReports()).toHaveLength(1);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    handleAutoReplyMessage(buildBotMessage(2));
    await advance(FAILURE_HOLD_MS);
    // Sent to the bot anew, the client asks it anew: the word it had was for another asking
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(2);
    expect(getSpamReports()).toHaveLength(2);
  });

  // Which answers of the bot the server has heard of is kept with the account, in the browser: a page
  // that was loaded anew used to read the old answer of the bot as the answer to its new question
  test('An answer of the bot is noted as told once the server has it, and only then', async () => {
    const { handleAutoReplyMessage } = await start();
    // The server sends to the bot, hears its word, and has nothing more to give
    const sendToBot = async (botMessageId: number) => {
      mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK).mockResolvedValueOnce(EMPTY);
      handleAutoReplyMessage(buildBotMessage(botMessageId));
      await drain();
    };
    mocks.askSpamBot
      .mockResolvedValueOnce({ status: 'open', text: BOT_FREE_TEXT, replyId: 31 })
      .mockResolvedValueOnce({ status: 'failed', detail: 'NO_ANSWER' })
      .mockResolvedValueOnce({ status: 'open', text: BOT_FREE_TEXT, replyId: 35 });

    await sendToBot(1);
    expect(mocks.noteSpamAnswerTold.mock.calls).toEqual([[31]]);
    expect(mocks.reportSpamCheck.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.noteSpamAnswerTold.mock.invocationCallOrder[0]);

    // An asking the bot did not answer has nothing to note
    await sendToBot(2);
    expect(mocks.noteSpamAnswerTold.mock.calls).toEqual([[31]]);

    await sendToBot(3);
    expect(mocks.noteSpamAnswerTold.mock.calls).toEqual([[31], [35]]);
    // The bot is asked the same way every time: what was told is not this module's to keep
    expect(mocks.askSpamBot.mock.calls).toEqual([[], [], []]);
  });

  test('An answer of the bot the server could not be told is not noted as told', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    mocks.reportSpamCheck.mockRejectedValueOnce(new Error('502'));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();

    expect(mocks.reportSpamCheck).toHaveBeenCalledTimes(1);
    expect(mocks.noteSpamAnswerTold).not.toHaveBeenCalled();
  });

  test('A sign of life that comes while the bot is asked starts no second asking', async () => {
    const { handleAutoReplyMessage } = await start();
    const answer = defer<{ status: 'open'; text: string; replyId: number }>();
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    mocks.askSpamBot.mockReturnValueOnce(answer.promise);
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'spam_check', live: 0 });

    handleAutoReplyMessage(buildBotMessage(1));
    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    answer.resolve({ status: 'open', text: BOT_FREE_TEXT, replyId: 31 });
    await drain();

    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
    expect(getSpamReports()).toHaveLength(1);
  });

  test('Tells the server nothing when the answers were stopped while the bot was asked', async () => {
    const { handleAutoReplyMessage, stopAutoReply, startAutoReply } = await start();
    const answer = defer<{ status: 'open'; text: string; replyId: number }>();
    mocks.claimAutoreply.mockResolvedValueOnce(SPAM_CHECK);
    mocks.askSpamBot.mockReturnValueOnce(answer.promise);

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    stopAutoReply();
    startAutoReply();
    answer.resolve({ status: 'open', text: BOT_FREE_TEXT, replyId: 31 });
    await drain();

    // The run that asked has ended, and with it the account it asked for may have changed
    expect(mocks.reportSpamCheck).not.toHaveBeenCalled();
    expect(getJournal('spamCheck')).toEqual([]);
  });

  test('Forgets that the server waits when the answers are turned off meanwhile', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockImplementationOnce(() => {
      // The seller turns the answers off while the server is being asked
      mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
      return Promise.resolve(SPAM_CHECK);
    });

    handleAutoReplyMessage(buildBotMessage(1));
    await advance(MINUTE_MS);
    expect(mocks.askSpamBot).not.toHaveBeenCalled();

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    notifyServerState();
    await drain();
    // Turned on again, the client asks the server first and the bot only if it is sent there
    expect(mocks.askSpamBot).not.toHaveBeenCalled();
  });
});

describe('Check of the bar during a pause', () => {
  const HOUR_MS = 60 * MINUTE_MS;

  function getSpamReports() {
    return mocks.reportSpamCheck.mock.calls.map(([report]) => report);
  }

  function pauseUntil(until: number): GbSpamCheckResponse {
    return { reason: 'paused', paused_until: new Date(until).toISOString(), retry: 0 };
  }

  // A server that takes a word of the bot it did not send for says so by its way of asking
  beforeEach(() => {
    mocks.getServerConfig.mockReturnValue({ autoreply: { ...CONFIG.autoreply, protocol: 4 } });
  });

  // The server has put the answers on a pause, which the client learns from its first sign of life
  async function startPaused(until = Date.now() + HOUR_MS) {
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'paused', live: 0, paused_until: new Date(until).toISOString() });
    const autoReply = await start({ isFirstKept: true });
    expect(autoReply.getAutoReplyState().pausedUntil).toBe(until);
    mocks.keepWatch.mockClear();

    return autoReply;
  }

  test('Asks the bot, tells the server that the seller asked, and ends the pause the server has lifted', async () => {
    const { checkSpamNow, getAutoReplyState } = await startPaused();

    expect(await checkSpamNow()).toEqual({ status: 'open' });

    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
    expect(getSpamReports()).toEqual([{
      status: 'open', premium: false, detail: BOT_FREE_TEXT, manual: true,
    }]);
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
    expect(getAutoReplyState().isCheckingSpam).toBe(false);
    // The journal tells that the bot was written to, as when the server sends to it
    expect(getJournal('spamCheck')).toEqual([expect.objectContaining({ status: 'open', detail: BOT_FREE_TEXT })]);

    // The pause ended the watch, so a new one begins at once, and not at the next minute
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    expect(getClaims()).toEqual([{}]);
  });

  test('Moves the end of the pause to the time the bot has named, and tells it', async () => {
    const { checkSpamNow, getAutoReplyState } = await startPaused();
    const limitedUntil = Date.now() + 5 * HOUR_MS;
    mocks.askSpamBot.mockResolvedValueOnce({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    mocks.reportSpamCheck.mockResolvedValueOnce(pauseUntil(limitedUntil));

    expect(await checkSpamNow()).toEqual({ status: 'limited', until: limitedUntil, isProbing: false });

    expect(getSpamReports()).toEqual([{
      status: 'limited',
      limited_until: new Date(limitedUntil).toISOString(),
      premium: false,
      detail: BOT_LIMITED_TEXT,
      manual: true,
    }]);
    expect(getAutoReplyState().pausedUntil).toBe(limitedUntil);
    // Nothing is asked for while the pause lasts
    await advance(5 * MINUTE_MS);
    expect(mocks.keepWatch).not.toHaveBeenCalled();
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Tells the end the server has set, when that is not the one the bot named', async () => {
    const { checkSpamNow, getAutoReplyState } = await startPaused();
    const limitedUntil = Date.now() + 5 * HOUR_MS;
    const serverUntil = limitedUntil + MINUTE_MS;
    mocks.askSpamBot.mockResolvedValueOnce({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    mocks.reportSpamCheck.mockResolvedValueOnce(pauseUntil(serverUntil));

    // The bar and the window name one time
    expect(await checkSpamNow()).toEqual({ status: 'limited', until: serverUntil, isProbing: false });
    expect(getAutoReplyState().pausedUntil).toBe(serverUntil);
  });

  // Another device of the seller is at the bot already, and its word is on the way: the server tells
  // this one to wait for it some seconds at a time
  test('The bot is not asked while another device of the seller is at it', async () => {
    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: new Date(Date.now() + 15000).toISOString(),
    });
    const { checkSpamNow, getAutoReplyState } = await start({ isFirstKept: true });
    expect(getAutoReplyState().pausedUntil).toBeUndefined();

    expect(await checkSpamNow()).toEqual({ status: 'idle' });

    expect(mocks.askSpamBot).not.toHaveBeenCalled();
    expect(mocks.reportSpamCheck).not.toHaveBeenCalled();
  });

  test('A server older than the button is not told, and the bot is not written to for nothing', async () => {
    mocks.getServerConfig.mockReturnValue({ autoreply: { ...CONFIG.autoreply, protocol: 3 } });
    const until = Date.now() + HOUR_MS;
    const { checkSpamNow, getAutoReplyState } = await startPaused(until);

    expect(await checkSpamNow()).toEqual({ status: 'idle' });

    expect(mocks.askSpamBot).not.toHaveBeenCalled();
    expect(mocks.reportSpamCheck).not.toHaveBeenCalled();
    expect(getAutoReplyState().pausedUntil).toBe(until);
  });

  test('Outside the hours the pause stays on the bar, with the time the bot has named', async () => {
    const { checkSpamNow, getAutoReplyState } = await startPaused();
    const limitedUntil = Date.now() + 5 * HOUR_MS;
    mocks.askSpamBot.mockResolvedValueOnce({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    // The server names the hours before the pause, which it has set all the same
    mocks.reportSpamCheck.mockResolvedValueOnce({ reason: 'schedule', retry: 0 });

    expect(await checkSpamNow()).toEqual({ status: 'limited', until: limitedUntil, isProbing: false });
    expect(getAutoReplyState().pausedUntil).toBe(limitedUntil);

    await advance(5 * MINUTE_MS);
    expect(mocks.keepWatch).not.toHaveBeenCalled();
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Outside the hours a limit the bot has lifted leaves no pause', async () => {
    const { checkSpamNow, getAutoReplyState } = await startPaused();
    mocks.reportSpamCheck.mockResolvedValueOnce({ reason: 'schedule', retry: 0 });

    expect(await checkSpamNow()).toEqual({ status: 'open' });
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
  });

  test('With Telegram Premium the next answers are tried, outside the hours too, and no pause is kept', async () => {
    const { checkSpamNow, getAutoReplyState } = await startPaused();
    const limitedUntil = Date.now() + 5 * HOUR_MS;
    mocks.getHasPremium.mockReturnValue(true);
    mocks.askSpamBot.mockResolvedValue({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    // After a pause the server gives nothing back: the next answer that goes out is the one it tries
    mocks.reportSpamCheck.mockResolvedValueOnce({ reason: '', retry: 0 });

    expect(await checkSpamNow()).toEqual({ status: 'limited', until: limitedUntil, isProbing: true });
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    expect(getJournal('spamCheck')).toEqual([expect.objectContaining({ status: 'limited', until: limitedUntil })]);

    // The same word outside the hours: what the window says holds once they open
    mocks.keepWatch.mockResolvedValue({
      reason: 'paused', live: 0, paused_until: new Date(limitedUntil).toISOString(),
    });
    await advance(2 * MINUTE_MS);
    expect(getAutoReplyState().pausedUntil).toBe(limitedUntil);
    mocks.reportSpamCheck.mockResolvedValueOnce({ reason: 'schedule', retry: 0 });
    expect(await checkSpamNow()).toEqual({ status: 'limited', until: limitedUntil, isProbing: true });
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
  });

  test('A stop forgets the pause, and the next start asks the server how things stand', async () => {
    const autoReply = await startPaused();

    autoReply.stopAutoReply();
    expect(autoReply.getAutoReplyState().pausedUntil).toBeUndefined();

    // Another tab, or another browser, may have had the pause lifted meanwhile
    autoReply.startAutoReply();
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    expect(autoReply.getAutoReplyState().pausedUntil).toBeUndefined();
  });

  test('With Telegram Premium the answers the server gives back go again, whatever limit the bot names', async () => {
    const { checkSpamNow, getAutoReplyState } = await startPaused();
    const limitedUntil = Date.now() + 5 * HOUR_MS;
    mocks.getHasPremium.mockReturnValue(true);
    mocks.askSpamBot.mockResolvedValueOnce({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    mocks.reportSpamCheck.mockResolvedValueOnce({ reason: '', retry: 2 });
    claimWith(buildTask(11, undefined, 2));
    claimWith(buildTask(12, undefined, 2));

    expect(await checkSpamNow()).toEqual({ status: 'limited', until: limitedUntil, isProbing: true });
    expect(getSpamReports()).toEqual([expect.objectContaining({ status: 'limited', premium: true, manual: true })]);
    expect(getAutoReplyState().pausedUntil).toBeUndefined();

    await advance(MINUTE_MS);
    expect(getReports().map((report) => [report.notification_id, report.status, report.attempt])).toEqual([
      [11, 'sent', 2], [12, 'sent', 2],
    ]);
    expect(getJournal('spamCheck')).toEqual([
      expect.objectContaining({ status: 'limited', until: limitedUntil }),
      expect.objectContaining({ status: 'retry', detail: '2' }),
    ]);
  });

  test('A bot that could not be asked changes nothing, and the server is told nothing', async () => {
    const until = Date.now() + HOUR_MS;
    const { checkSpamNow, getAutoReplyState } = await startPaused(until);
    mocks.askSpamBot.mockResolvedValueOnce({ status: 'failed', detail: 'NO_ANSWER' });

    expect(await checkSpamNow()).toEqual({ status: 'failed', detail: 'NO_ANSWER' });

    expect(mocks.reportSpamCheck).not.toHaveBeenCalled();
    expect(getAutoReplyState().pausedUntil).toBe(until);
    expect(getJournal('spamCheck')).toEqual([expect.objectContaining({ status: 'failed', detail: 'NO_ANSWER' })]);

    // The bot may have been written to all the same, so it is not written to again at once
    expect(await checkSpamNow()).toEqual({ status: 'tooSoon' });
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
  });

  test('Does not go to the bot twice within a minute, and goes again after it', async () => {
    const { checkSpamNow } = await startPaused();
    const limitedUntil = Date.now() + 5 * HOUR_MS;
    mocks.askSpamBot.mockResolvedValue({
      status: 'limited', limitedUntil, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    mocks.reportSpamCheck.mockResolvedValue(pauseUntil(limitedUntil));

    expect((await checkSpamNow()).status).toBe('limited');
    await advance(MINUTE_MS - 1);
    expect(await checkSpamNow()).toEqual({ status: 'tooSoon' });
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);
    expect(getSpamReports()).toHaveLength(1);

    await advance(1);
    expect((await checkSpamNow()).status).toBe('limited');
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(2);
    // The answers the server has heard of are noted, so that none is taken for a new one
    expect(mocks.noteSpamAnswerTold.mock.calls).toEqual([[31], [31]]);
  });

  test('A server that could not be told is told at the next press, with no wait', async () => {
    const until = Date.now() + HOUR_MS;
    const { checkSpamNow, getAutoReplyState } = await startPaused(until);
    mocks.reportSpamCheck.mockRejectedValueOnce(new Error('502'));

    expect(await checkSpamNow()).toEqual({ status: 'unreported' });
    expect(getAutoReplyState().pausedUntil).toBe(until);
    // The server has not heard of the answer of the bot, so it stays one to read in its chat
    expect(mocks.noteSpamAnswerTold).not.toHaveBeenCalled();

    expect(await checkSpamNow()).toEqual({ status: 'open' });
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(2);
    expect(mocks.noteSpamAnswerTold.mock.calls).toEqual([[31]]);
    expect(getSpamReports()).toHaveLength(2);
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
  });

  test('A server that holds nothing back any more is asked how things stand', async () => {
    const { checkSpamNow, getAutoReplyState } = await startPaused();
    // 409: the pause has ended on the server, by another device or by its time
    mocks.reportSpamCheck.mockResolvedValueOnce(undefined);

    expect(await checkSpamNow()).toEqual({ status: 'idle' });

    expect(getAutoReplyState().pausedUntil).toBeUndefined();
    await drain();
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
  });

  test('Says that the bot is being asked, and takes no second press meanwhile', async () => {
    const { checkSpamNow, getAutoReplyState, addAutoReplyListener } = await startPaused();
    const answer = defer<{ status: 'open'; text: string; replyId: number }>();
    mocks.askSpamBot.mockReturnValueOnce(answer.promise);
    const listener = vi.fn();
    addAutoReplyListener(listener);

    const first = checkSpamNow();
    expect(getAutoReplyState().isCheckingSpam).toBe(true);
    expect(listener).toHaveBeenCalled();
    expect(await checkSpamNow()).toEqual({ status: 'idle' });
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(1);

    listener.mockClear();
    answer.resolve({ status: 'open', text: BOT_FREE_TEXT, replyId: 31 });
    expect(await first).toEqual({ status: 'open' });
    expect(getAutoReplyState().isCheckingSpam).toBe(false);
    expect(listener).toHaveBeenCalled();
  });

  test('Has nothing to check without a pause, without the connection, or in a service that is stopped', async () => {
    const { checkSpamNow, stopAutoReply } = await start();

    expect(await checkSpamNow()).toEqual({ status: 'idle' });

    mocks.getIsOnline.mockReturnValue(false);
    expect(await checkSpamNow()).toEqual({ status: 'failed', detail: 'OFFLINE' });
    mocks.getIsOnline.mockReturnValue(true);

    stopAutoReply();
    expect(await checkSpamNow()).toEqual({ status: 'failed', detail: 'NOT_RUNNING' });

    expect(mocks.askSpamBot).not.toHaveBeenCalled();
    expect(mocks.reportSpamCheck).not.toHaveBeenCalled();
  });

  test('A pause that has run out is not asked about', async () => {
    const { checkSpamNow } = await startPaused(Date.now() + MINUTE_MS / 2);

    await vi.advanceTimersByTimeAsync(MINUTE_MS / 2);

    expect(await checkSpamNow()).toEqual({ status: 'idle' });
    expect(mocks.askSpamBot).not.toHaveBeenCalled();
  });

  test('A service that was stopped while the bot was asked tells the server nothing', async () => {
    const { checkSpamNow, stopAutoReply } = await startPaused();
    const answer = defer<{ status: 'open'; text: string; replyId: number }>();
    mocks.askSpamBot.mockReturnValueOnce(answer.promise);

    const check = checkSpamNow();
    stopAutoReply();
    answer.resolve({ status: 'open', text: BOT_FREE_TEXT, replyId: 31 });

    expect(await check).toEqual({ status: 'failed', detail: 'NOT_RUNNING' });
    expect(mocks.reportSpamCheck).not.toHaveBeenCalled();
  });
});

describe('Switch turned somewhere else', () => {
  test.each(['disabled', 'server_disabled', 'denied'] as const)(
    'Reads the settings again when the server answers "%s" to a client that thinks the answers are on',
    async (reason) => {
      const { handleAutoReplyMessage } = await start();
      mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason });

      handleAutoReplyMessage(buildBotMessage(1));
      await drain();

      expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);
    },
  );

  test('Does not read them again for the hours of the seller, which the client counts itself', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'schedule' });

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();

    expect(mocks.refreshServerState).not.toHaveBeenCalled();
  });

  test('Reads them again when the sign of life is answered so', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'disabled', live: 0 });
    await start({ isFirstKept: true });

    expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);
  });
});

describe('A wait Telegram has named', () => {
  function getIso(time: number) {
    return new Date(time).toISOString();
  }

  // The bar used to say that the answers were working for as long as Telegram had told the account to wait
  test('Is told to the page and to the server at once, and the server is asked what it makes of it', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_40' });
    claimWith(buildTask(1));
    const waitEnd = Date.now() + 40000;

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();

    expect(getAutoReplyState().waitUntil).toBe(waitEnd);
    expect(getReports()).toEqual([{
      notification_id: 1, status: 'flood_wait', detail: 'FLOOD_WAIT_40', attempt: 1, wait_seconds: 40,
    }]);
    // A sign of life, however lately the server heard of this client: its answer names the end it keeps
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    expect(mocks.reportResult.mock.invocationCallOrder[0]).toBeLessThan(mocks.keepWatch.mock.invocationCallOrder[0]);

    await advance(40000);
    expect(getAutoReplyState().waitUntil).toBeUndefined();
  });

  test('Is shown as the server keeps it, is nothing to ask @SpamBot about, and ends with a sign of life', async () => {
    mocks.getServerConfig.mockReturnValue({ autoreply: { ...CONFIG.autoreply, protocol: 4 } });
    const { handleAutoReplyMessage, getAutoReplyState, checkSpamNow } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_90' });
    claimWith(buildTask(1));
    // The server counts the wait from the report, a moment after Telegram has named it
    const pausedUntil = Date.now() + 90500;
    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(pausedUntil), paused_by: 'flood_wait',
    });

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();

    expect(getAutoReplyState()).toMatchObject({ pausedUntil, pausedBy: 'flood_wait' });
    expect(await checkSpamNow()).toEqual({ status: 'idle' });
    expect(mocks.askSpamBot).not.toHaveBeenCalled();

    // Nothing is asked for while it lasts, the minute that passes included
    mocks.keepWatch.mockClear();
    await advance(90500);
    expect(mocks.keepWatch).not.toHaveBeenCalled();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    // What came meanwhile waits on the server, and is taken as soon as the wait is over
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 1 });
    claimWith(buildTask(2));
    await advance(1000);

    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
    expect(getClaims()[1]).toEqual({});
    expect(getReports()[1]).toMatchObject({ notification_id: 2, status: 'sent' });
  });

  // The server goes on with the same watch after such a wait, so nothing of it is forgotten here
  test('Leaves the seller\'s yes to what was missed as it was', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });
    const { answerMissed, getAutoReplyState } = await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();
    mocks.claimAutoreply.mockClear();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_30' });
    claimWith(buildTask(1));
    const pausedUntil = Date.now() + 30200;
    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(pausedUntil), paused_by: 'flood_wait',
    });

    answerMissed();
    await drain();
    expect(getClaims()).toEqual([{ missed_watch: 7 }]);
    expect(getAutoReplyState().pausedBy).toBe('flood_wait');

    mocks.keepWatch.mockResolvedValue({ reason: '', live: 0, missed: MISSED });
    claimWith(buildTask(2));
    await advance(31200);

    // The seller is not asked a second time, and the rest of what he agreed to is taken
    expect(getAutoReplyState().missed).toBeUndefined();
    expect(getClaims()).toEqual([{ missed_watch: 7 }, { missed_watch: 7 }]);
  });

  // Another device of the seller was told to wait, and this one learns of it from its own claim
  test('Told by a claim for what the seller has agreed to, leaves his yes as it was', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });
    const { answerMissed, getAutoReplyState } = await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();
    mocks.claimAutoreply.mockClear();
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: getIso(Date.now() + 40000), paused_by: 'flood_wait',
    });

    answerMissed();
    await drain();
    expect(getClaims()).toEqual([{ missed_watch: 7 }]);
    expect(getAutoReplyState().pausedBy).toBe('flood_wait');

    mocks.keepWatch.mockResolvedValue({ reason: '', live: 0, missed: MISSED });
    claimWith(buildTask(2));
    await advance(41000);

    expect(getAutoReplyState().missed).toBeUndefined();
    expect(getClaims()).toEqual([{ missed_watch: 7 }, { missed_watch: 7 }]);
  });

  // The server has ended the watch with such a pause, and the yes was given in that watch
  test('A pause after the refusals of Telegram ends the yes a claim for it is answered with', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });
    const { answerMissed, getAutoReplyState } = await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();
    mocks.claimAutoreply.mockClear();
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: getIso(Date.now() + 2 * MINUTE_MS),
    });

    answerMissed();
    await drain();
    expect(getClaims()).toEqual([{ missed_watch: 7 }]);

    // The new watch has a question of its own, and the seller is asked it
    const next = { ...MISSED, watch: 8 };
    mocks.keepWatch.mockResolvedValue({ reason: '', live: 0, missed: next });
    await advance(2 * MINUTE_MS + 1000);

    expect(getAutoReplyState().missed).toEqual(next);
    expect(getClaims()).toEqual([{ missed_watch: 7 }]);
  });

  test('A pause after the refusals of Telegram still ends the question about what was missed', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });
    const { getAutoReplyState } = await start({ isFirstKept: true });
    expect(getAutoReplyState().missed).toEqual(MISSED);

    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(Date.now() + 60 * MINUTE_MS),
    });
    await advance(MINUTE_MS);

    expect(getAutoReplyState().missed).toBeUndefined();
  });

  test('On one way of the search alone holds nothing, and the server is told of no wait', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    mocks.findBuyer.mockResolvedValueOnce({ status: 'flood_wait', detail: 'search: FLOOD_WAIT_600' });
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();

    expect(getReports()).toEqual([{
      notification_id: 1, status: 'flood_wait', detail: 'search: FLOOD_WAIT_600', attempt: 1,
    }]);
    expect(getAutoReplyState().waitUntil).toBeUndefined();
    expect(mocks.keepWatch).not.toHaveBeenCalled();
  });

  test('Is the account\'s: a stop forgets it', async () => {
    const { handleAutoReplyMessage, getAutoReplyState, stopAutoReply } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_40' });
    claimWith(buildTask(1));
    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    expect(getAutoReplyState().waitUntil).toBeDefined();

    stopAutoReply();

    expect(getAutoReplyState().waitUntil).toBeUndefined();
  });
});

describe('The first minute after a pause, and after the hours have opened', () => {
  function getIso(time: number) {
    return new Date(time).toISOString();
  }

  // 08:59:30 in Moscow, half a minute before the hours of `WORK_HOURS` open
  const BEFORE_HOURS = Date.UTC(2026, 11, 23, 5, 59, 30);

  // The server ends the watch for a pause, and what came before the next sign of life was "missed": the
  // requests of the first minute went to the question window and not to their buyers
  test('The server hears of the client the moment a pause ends, and not when the minute comes round', async () => {
    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(Date.now() + 90000),
    });
    const { handleAutoReplyMessage } = await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();

    await advance(90999);
    expect(mocks.keepWatch).not.toHaveBeenCalled();

    await advance(1);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    claimWith(buildTask(1));
    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    expect(getReports()).toEqual([expect.objectContaining({ notification_id: 1, status: 'sent' })]);
  });

  test('The server hears of the client the moment the hours open, and a refusal of before holds nothing', async () => {
    vi.setSystemTime(BEFORE_HOURS);
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true, schedule: WORK_HOURS });
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'schedule', live: 0 });
    const { handleAutoReplyMessage } = await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();
    const watch = defer<GbWatchResponse>();
    mocks.keepWatch.mockReturnValueOnce(watch.promise);

    await advance(30999);
    expect(mocks.keepWatch).not.toHaveBeenCalled();

    // 09:00:01
    await advance(1);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    // The server said "outside the hours" half a minute ago, and that puts no question off any more:
    // a request of this very second is asked about before the sign of life has its answer
    claimWith(buildTask(1));
    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    expect(getMessageClaims()).toHaveLength(1);
    expect(getReports()).toEqual([expect.objectContaining({ notification_id: 1, status: 'sent' })]);

    watch.resolve(QUIET);
    await drain();
  });

  test('A pause that the server moves is waited out to its new end', async () => {
    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(Date.now() + 90000),
    });
    const { getAutoReplyState } = await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();
    const nextEnd = Date.now() + 91000 + 40000;
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'paused', live: 0, paused_until: getIso(nextEnd) });

    await advance(91000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    expect(getAutoReplyState().pausedUntil).toBe(nextEnd);

    await advance(40999);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
  });

  // Another device of the seller is at @SpamBot: the server asks this one to wait some seconds at a
  // time, and tells it what the bot said when it asks again
  test('A short wait for another device is asked about again as soon as it is over', async () => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: getIso(Date.now() + 10000),
    });
    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    // The server tells the seller of no pause for it, and neither does the bar
    expect(getAutoReplyState().pausedUntil).toBeUndefined();

    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(Date.now() + 11000 + 10000),
    });
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 1 });
    claimWith(buildTask(1));

    // Nothing is asked for while the wait lasts
    await advance(10999);
    expect(mocks.keepWatch).not.toHaveBeenCalled();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    await advance(11000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
    expect(getReports()).toEqual([expect.objectContaining({ notification_id: 1, status: 'sent' })]);
  });

  // The 15 seconds of the server at their longest, and a pause that is no such wait right past them
  test.each([
    [15000, false],
    [20000, false],
    [20001, true],
    [60 * MINUTE_MS, true],
  ])('A pause without a cause that ends in %i ms is told to the seller: %j', async (ahead, isTold) => {
    const until = Date.now() + ahead;
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'paused', live: 0, paused_until: getIso(until) });
    const { getAutoReplyState } = await start({ isFirstKept: true });

    expect(getAutoReplyState().pausedUntil).toBe(isTold ? until : undefined);
  });

  // A wait Telegram has named is told whatever its length: it has a line of its own
  test('A wait Telegram has named is told however soon it ends', async () => {
    const until = Date.now() + 5000;
    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(until), paused_by: 'flood_wait',
    });
    const { getAutoReplyState } = await start({ isFirstKept: true });

    expect(getAutoReplyState().pausedUntil).toBe(until);
    expect(getAutoReplyState().pausedBy).toBe('flood_wait');
  });

  // The watch goes on through such a wait, as while this device itself is at the bot
  test('A short wait for another device keeps the question about what was missed', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });
    const { getAutoReplyState } = await start({ isFirstKept: true });
    expect(getAutoReplyState().missed).toEqual(MISSED);

    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(Date.now() + MINUTE_MS + 15000),
    });
    await advance(MINUTE_MS);

    expect(getAutoReplyState().missed).toEqual(MISSED);
  });

  test('A short wait for another device leaves the seller\'s yes to what was missed as it was', async () => {
    mocks.keepWatch.mockResolvedValueOnce({ reason: '', live: 0, missed: MISSED });
    const { answerMissed, getAutoReplyState } = await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();
    mocks.claimAutoreply.mockClear();
    // The first of what he agreed to is answered with the wait
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: getIso(Date.now() + 15000),
    });

    answerMissed();
    await drain();
    expect(getClaims()).toEqual([{ missed_watch: 7 }]);

    mocks.keepWatch.mockResolvedValue({ reason: '', live: 0, missed: MISSED });
    claimWith(buildTask(2));
    await advance(16000);

    // The seller is not asked a second time, and what he agreed to is taken
    expect(getAutoReplyState().missed).toBeUndefined();
    expect(getClaims()).toEqual([{ missed_watch: 7 }, { missed_watch: 7 }]);
    expect(getReports()).toEqual([expect.objectContaining({ notification_id: 2, status: 'sent' })]);
  });

  // The client reckons the clock of the server to the second, and its sign of life may come a moment early
  test('A server that still holds a pause that is over by this clock is asked again in a moment', async () => {
    const paused = { reason: 'paused' as const, live: 0, paused_until: getIso(Date.now() + 90000) };
    mocks.keepWatch.mockResolvedValueOnce(paused);
    await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();
    mocks.keepWatch.mockResolvedValueOnce(paused);

    await advance(91000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    await advance(1999);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
  });

  test('A server that still keeps the hours closed after they have opened by this clock is asked again', async () => {
    vi.setSystemTime(BEFORE_HOURS);
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true, schedule: WORK_HOURS });
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'schedule', live: 0 });
    const { handleAutoReplyMessage } = await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'schedule', live: 0 });

    await advance(31000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    await advance(2000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);

    claimWith(buildTask(1));
    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    expect(getMessageClaims()).toHaveLength(1);
  });

  test('A server whose clock is far from what the client takes it for is not asked over and over', async () => {
    const paused = { reason: 'paused' as const, live: 0, paused_until: getIso(Date.now() + 90000) };
    mocks.keepWatch.mockResolvedValue(paused);
    await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();

    // The moment the pause ends by this clock, five more tries two seconds apart, and then the minute
    await advance(150000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(6);
  });

  // The bar went on saying that the answers work until the settings were next read, minutes later
  test('A server that goes on refusing has its clock and settings read anew, once', async () => {
    const paused = { reason: 'paused' as const, live: 0, paused_until: getIso(Date.now() + 90000) };
    mocks.keepWatch.mockResolvedValue(paused);
    await start({ isFirstKept: true });
    mocks.refreshServerState.mockClear();

    // The end of the pause by this clock and four tries after it: a moment between the two clocks
    // may still be all there is to it
    await advance(99999);
    expect(mocks.refreshServerState).not.toHaveBeenCalled();

    await advance(2001);
    expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);

    // The minutes that follow are refused the same, and nothing more is read for them
    await advance(5 * MINUTE_MS);
    expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);
  });

  // The seller has changed the hours in another browser, and this one goes by the copy it has
  test('Hours the server keeps closed while this client has them open are read anew', async () => {
    vi.setSystemTime(BEFORE_HOURS);
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true, schedule: WORK_HOURS });
    mocks.keepWatch.mockResolvedValue({ reason: 'schedule', live: 0 });
    await start({ isFirstKept: true });
    mocks.refreshServerState.mockClear();

    await advance(31000 + 4 * 2000);
    expect(mocks.refreshServerState).not.toHaveBeenCalled();

    await advance(2000);
    expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);
  });

  test('A refusal that has ended lets the next one be looked into again', async () => {
    const paused = { reason: 'paused' as const, live: 0, paused_until: getIso(Date.now() + 90000) };
    mocks.keepWatch.mockResolvedValue(paused);
    await start({ isFirstKept: true });
    mocks.refreshServerState.mockClear();
    await advance(102000);
    expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);

    // The server takes the client again, and then holds another pause past its end
    mocks.keepWatch.mockResolvedValue({ reason: '', live: 0 });
    await advance(2 * MINUTE_MS);
    mocks.keepWatch.mockResolvedValue({
      reason: 'paused', live: 0, paused_until: getIso(Date.now() + 90000),
    });
    await advance(4 * MINUTE_MS);

    expect(mocks.refreshServerState).toHaveBeenCalledTimes(2);
  });

  test('A sign of life the server has just taken is not said twice', async () => {
    mocks.keepWatch.mockResolvedValueOnce({
      reason: 'paused', live: 0, paused_until: getIso(Date.now() + 59500),
    });
    await start({ isFirstKept: true });
    mocks.keepWatch.mockClear();

    // The minute that comes round falls after the end of the pause and before the moment set for it
    await advance(MINUTE_MS + 1000);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);
  });
});

describe('A clock of the device that was set back', () => {
  const HOUR_MS = 60 * MINUTE_MS;

  // "Not thirty seconds since the last one" held for as long as the clock had been set back by, and the
  // server took the client for gone
  test('Does not stop the signs of life', async () => {
    await start();
    await advance(MINUTE_MS);
    expect(mocks.keepWatch).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() - 3 * HOUR_MS);
    await advance(MINUTE_MS);

    expect(mocks.keepWatch).toHaveBeenCalledTimes(2);
  });

  test('Does not keep the check of the bar from being pressed again', async () => {
    mocks.getServerConfig.mockReturnValue({ autoreply: { ...CONFIG.autoreply, protocol: 4 } });
    const until = Date.now() + 10 * HOUR_MS;
    const pausedUntil = new Date(until).toISOString();
    mocks.keepWatch.mockResolvedValueOnce({ reason: 'paused', live: 0, paused_until: pausedUntil });
    const { checkSpamNow } = await start({ isFirstKept: true });
    mocks.askSpamBot.mockResolvedValue({
      status: 'limited', limitedUntil: until, text: BOT_LIMITED_TEXT, replyId: 31,
    });
    mocks.reportSpamCheck.mockResolvedValue({ reason: 'paused', paused_until: pausedUntil, retry: 0 });

    expect((await checkSpamNow()).status).toBe('limited');
    vi.setSystemTime(Date.now() - HOUR_MS);

    expect((await checkSpamNow()).status).toBe('limited');
    expect(mocks.askSpamBot).toHaveBeenCalledTimes(2);
  });

  // A sync that puts the clock a moment back must not cost the buyer the answer
  test('Does not make an answer that waits for its turn too old to be written', async () => {
    mocks.getServerConfig.mockReturnValue(OLD_CONFIG);
    const { handleAutoReplyMessage } = await start();
    claimWith(buildOldTask(1), buildOldTask(2));

    handleAutoReplyMessage(buildBotMessage(4821));
    await drain();
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() - HOUR_MS);
    await advance(INTERVAL_MS);

    expect(mocks.sendText).toHaveBeenCalledTimes(2);
  });

  test('Does not make an answer the server has just let begin a late one', async () => {
    const { handleAutoReplyMessage } = await start();
    const begun = defer<'begun'>();
    mocks.startAutoreply.mockReturnValueOnce(begun.promise);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    vi.setSystemTime(Date.now() - HOUR_MS);
    begun.resolve('begun');
    await drain();

    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', attempt: 1 }]);
  });
});

describe('An answer that is late', () => {
  const LONG_TEXT = `${'a'.repeat(4096)}\n${'b'.repeat(4096)}\n${'c'.repeat(10)}`;

  // The server holds an answer for the device that took it only for a while. A tab that fell asleep over
  // the request wrote to the buyer after another device had.
  test.each([
    ['the request took longer than the answer is held for', () => advance(MINUTE_MS + 1)],
    ['the computer slept over the request', () => {
      vi.setSystemTime(Date.now() + MINUTE_MS + 1);

      return Promise.resolve();
    }],
  ])('Is not written when %s', async (_, wait) => {
    const { handleAutoReplyMessage } = await start();
    const begun = defer<'begun'>();
    mocks.startAutoreply.mockReturnValueOnce(begun.promise);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    await wait();
    begun.resolve('begun');
    await drain();

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.noteAnsweredChat).not.toHaveBeenCalled();
    // The server has taken the answer for begun, and gives it to nobody else: it is told how it ended
    expect(getReports()).toEqual([{
      notification_id: 1, status: 'failed', detail: 'skipped: late', attempt: 1,
    }]);
  });

  test('Is written when the server has heard within the time the answer is held for', async () => {
    const { handleAutoReplyMessage } = await start();
    const begun = defer<'begun'>();
    mocks.startAutoreply.mockReturnValueOnce(begun.promise);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    await advance(MINUTE_MS);
    begun.resolve('begun');
    await drain();

    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', attempt: 1 }]);
  });

  // Telegram holds a message of an account that writes a lot for up to a minute before it takes it. The
  // rest of the text used to be dropped after such a part: the buyer got the beginning of the prices.
  test('Goes on after a part that Telegram held for more than a minute', async () => {
    const { handleAutoReplyMessage } = await start();
    const firstPart = defer<{ status: 'sent'; message: object }>();
    mocks.sendText.mockReturnValueOnce(firstPart.promise);
    claimWith(buildTask(1, LONG_TEXT));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    await advance(MINUTE_MS + 20000);
    firstPart.resolve({ status: 'sent', message: {} });
    await drain();

    expect(mocks.sendText).toHaveBeenCalledTimes(3);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', attempt: 1 }]);
    expect(mocks.noteAnswered).toHaveBeenCalledTimes(1);
  });

  test('Every part has its own time: three slow ones go whole', async () => {
    const { handleAutoReplyMessage } = await start();
    const parts = [0, 1, 2].map(() => defer<{ status: 'sent'; message: object }>());
    parts.forEach(({ promise }) => mocks.sendText.mockReturnValueOnce(promise));
    claimWith(buildTask(1, LONG_TEXT));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    for (const part of parts) {
      await advance(MINUTE_MS + 20000);
      part.resolve({ status: 'sent', message: {} });
      await drain();
    }

    expect(mocks.sendText).toHaveBeenCalledTimes(3);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', attempt: 1 }]);
  });

  test.each([
    ['took longer than a message is waited for', () => advance(PART_LEASE_MS + 1)],
    ['was slept through', () => {
      vi.setSystemTime(Date.now() + PART_LEASE_MS + 1);

      return Promise.resolve();
    }],
  ])('Is not gone on with after a part that %s, and the server is told which part', async (_, wait) => {
    const { handleAutoReplyMessage } = await start();
    const firstPart = defer<{ status: 'sent'; message: object }>();
    mocks.sendText.mockReturnValueOnce(firstPart.promise);
    claimWith(buildTask(1, LONG_TEXT));

    handleAutoReplyMessage(buildBotMessage(1));
    await drain();
    await wait();
    firstPart.resolve({ status: 'sent', message: {} });
    await drain();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    // "part 2/3": the parts before it are with the buyer, which is how the server reads the label
    expect(getReports()).toEqual([{
      notification_id: 1, status: 'failed', detail: 'part 2/3: skipped: late', attempt: 1,
    }]);
    expect(mocks.noteAnsweredChat).toHaveBeenCalledWith('777');
    expect(mocks.noteAnswered).not.toHaveBeenCalled();
  });
});

describe('A message of the bot with a login link', () => {
  const LOGIN_LINK = 'https://gorbushkinbot.ru/auth/1W1Y5uFf';

  // Whoever has the link gets into the seller's account on the site, and the client sent it to the server
  // as the link of a request
  test.each([
    ['in a button', { inlineButtons: [[{ text: 'Войти', action: { type: 'url', url: LOGIN_LINK } }]] }],
    ['in the text', {
      inlineButtons: undefined,
      content: {
        text: {
          text: 'Войти на сайт',
          entities: [{
            type: 'MessageEntityTextUrl', offset: 0, length: 13, url: LOGIN_LINK,
          }],
        },
      },
    }],
  ])('Is no notification of a request, with the link %s', async (_, overrides) => {
    const { handleAutoReplyMessage, getAutoReplyState } = await start();

    handleAutoReplyMessage(buildBotMessage(1, overrides as Partial<ApiMessage>));
    await drain();

    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
    expect(getAutoReplyState().queueLength).toBe(0);
  });

  test('A request from a chat that is named "auth" is asked about like any other', async () => {
    const { handleAutoReplyMessage } = await start();
    const link = 'https://t.me/auth/55';

    handleAutoReplyMessage(buildBotMessage(1, {
      inlineButtons: [[{ text: '➡️', action: { type: 'url', url: link } }]],
    }));
    await drain();

    expect(mocks.claimAutoreply).toHaveBeenCalledWith({ bot_message_id: 1, links: [link] });
  });
});
