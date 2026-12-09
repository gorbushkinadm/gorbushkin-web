import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { ApiMessage } from '../api/types';
import type { GbAutoreplyTask, GbClaimResponse } from './types';

const mocks = vi.hoisted(() => ({
  BOT_ID: '555',
  addJournalEntry: vi.fn(),
  claimAutoreply: vi.fn(),
  findBuyer: vi.fn(),
  findNotification: vi.fn(),
  flushPendingReports: vi.fn(),
  getIsOnline: vi.fn(),
  getJwt: vi.fn(),
  getServerConfig: vi.fn(),
  getServerSettings: vi.fn(),
  markAnswered: vi.fn(),
  noteAnsweredChat: vi.fn(),
  onlineListeners: [] as (() => void)[],
  openChat: vi.fn(),
  reportResult: vi.fn(),
  resetAnswerMarks: vi.fn(),
  resetBuyerSearch: vi.fn(),
  sendText: vi.fn(),
  serverStateListeners: [] as (() => void)[],
}));

vi.mock('../global', () => ({
  getGlobal: () => ({ currentUserId: '1000' }),
  getActions: () => ({ openChat: mocks.openChat }),
}));
vi.mock('./answerMark', () => ({
  findNotification: mocks.findNotification,
  markAnswered: mocks.markAnswered,
  resetAnswerMarks: mocks.resetAnswerMarks,
}));
vi.mock('./backend', () => ({ claimAutoreply: mocks.claimAutoreply }));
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
vi.mock('./reports', () => ({ reportResult: mocks.reportResult, flushPendingReports: mocks.flushPendingReports }));
vi.mock('./resolve', () => ({ findBuyer: mocks.findBuyer, resetBuyerSearch: mocks.resetBuyerSearch }));
vi.mock('./serverState', () => ({
  addServerStateListener: (listener: () => void) => {
    mocks.serverStateListeners.push(listener);
  },
  getServerConfig: mocks.getServerConfig,
  getServerSettings: mocks.getServerSettings,
}));
vi.mock('./storage', () => ({ getJwt: mocks.getJwt }));
vi.mock('./telegram', () => ({ sendText: mocks.sendText }));

const MESSAGE_LINK = 'https://t.me/c/1993415687/55';
const MIN_INTERVAL_SECONDS = 3;
const BUYER = {
  user: { id: '777', isMin: false, type: 'userTypeRegular', phoneNumber: '' },
  chat: { id: '777', type: 'chatTypePrivate', title: 'Иван', accessHash: '1' },
};
const EMPTY: GbClaimResponse = { tasks: [], reason: 'none' };

function buildTask(notificationId: number, text = '15 pro 256 - 79.000'): GbAutoreplyTask {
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
    date: 1764260000,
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

// The claims made for a message of the bot, apart from the ones the service makes by itself
function getMessageClaims() {
  return mocks.claimAutoreply.mock.calls.map(([request]) => request).filter(({ links }) => links);
}

// The claims without links: what the service asks by itself, and the manual check
function getSweepCount() {
  return mocks.claimAutoreply.mock.calls.filter(([request]) => !request.links).length;
}

function notifyServerState() {
  mocks.serverStateListeners.forEach((listener) => listener());
}

function getMarkEntries() {
  return mocks.addJournalEntry.mock.calls.map(([, entry]) => entry).filter(({ type }) => type === 'mark');
}

function getReports() {
  return mocks.reportResult.mock.calls.map(([report]) => report);
}

function setIsOnline(isOnline: boolean) {
  mocks.getIsOnline.mockReturnValue(isOnline);
  mocks.onlineListeners.forEach((listener) => listener());
}

// The service asks the server for what was missed as it starts. Most tests are about what comes after that.
async function start({ isSweepKept = false } = {}) {
  vi.resetModules();
  mocks.onlineListeners.length = 0;
  mocks.serverStateListeners.length = 0;
  const autoReply = await import('./autoReply');
  autoReply.startAutoReply();

  if (!isSweepKept) {
    await vi.advanceTimersByTimeAsync(0);
    mocks.claimAutoreply.mockClear();
  }

  return autoReply;
}

const flush = () => vi.advanceTimersByTimeAsync(0);

// Lets a chain of requests that go one after another run to its end
async function drain() {
  for (let i = 0; i < 30; i++) {
    await flush();
  }
}

// The clock of Telegram, which dates the messages
function getNow() {
  return Math.floor(Date.now() / 1000);
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
  vi.clearAllMocks();

  mocks.claimAutoreply.mockResolvedValue(EMPTY);
  mocks.findBuyer.mockResolvedValue({ buyer: BUYER });
  mocks.findNotification.mockResolvedValue(undefined);
  mocks.markAnswered.mockResolvedValue({ status: 'set' });
  mocks.sendText.mockResolvedValue({ status: 'sent', message: {} });
  mocks.getIsOnline.mockReturnValue(true);
  mocks.getJwt.mockReturnValue('jwt');
  mocks.getServerConfig.mockReturnValue({
    autoreply: { enabled: true, min_interval_seconds: MIN_INTERVAL_SECONDS, max_age_seconds: 900 },
  });
  mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Signal from the bot', () => {
  test('Asks the server with the message id and its links, then answers the buyer', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(4821));
    await flush();

    expect(mocks.claimAutoreply).toHaveBeenCalledWith({ bot_message_id: 4821, links: [MESSAGE_LINK] });
    expect(mocks.findBuyer).toHaveBeenCalledWith(buildTask(1), {
      botChatId: mocks.BOT_ID, botMessageId: 4821, authorUserId: '777',
    });
    // The chat the seller has open stays open
    expect(mocks.openChat).not.toHaveBeenCalled();
    expect(mocks.sendText).toHaveBeenCalledWith(BUYER.chat, '15 pro 256 - 79.000');
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', detail: undefined }]);
    expect(mocks.addJournalEntry).toHaveBeenCalledWith('1000', expect.objectContaining({
      type: 'autoreply', status: 'sent', notificationId: 1, peerId: '777',
    }));
    // The dialog is for the folder of the answers
    expect(mocks.noteAnsweredChat).toHaveBeenCalledTimes(1);
    expect(mocks.noteAnsweredChat).toHaveBeenCalledWith('777');
  });

  test.each([
    ['an outgoing message', buildBotMessage(1, { isOutgoing: true })],
    ['a message of another chat', buildBotMessage(1, { chatId: '999' })],
    ['a message without links', buildBotMessage(1, { inlineButtons: undefined })],
  ])('Ignores %s', async (_, message) => {
    const { handleAutoReplyMessage } = await start();

    handleAutoReplyMessage(message);
    await flush();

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

    mocks.getServerConfig.mockReturnValue({ autoreply: { enabled: true, min_interval_seconds: 3 } });
    mocks.getJwt.mockReturnValue(undefined);
    handleAutoReplyMessage(buildBotMessage(3));
    await flush();

    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });
});

describe('Empty answers of the server', () => {
  test('Asks once more in two seconds after "not_found" and never after that', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValue({ tasks: [], reason: 'not_found' });

    handleAutoReplyMessage(buildBotMessage(1));
    await vi.advanceTimersByTimeAsync(1999);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10000);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
  });

  test('Answers the task that the second attempt brings', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'not_found' });
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(1));
    await vi.advanceTimersByTimeAsync(2000);

    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', detail: undefined }]);
  });

  test.each(['disabled', 'server_disabled', 'schedule'] as const)(
    'Leaves the server alone for a minute after "%s"',
    async (reason) => {
      const { handleAutoReplyMessage, getAutoReplyState } = await start();
      mocks.claimAutoreply.mockResolvedValue({ tasks: [], reason });

      handleAutoReplyMessage(buildBotMessage(1));
      await flush();
      handleAutoReplyMessage(buildBotMessage(2));
      await vi.advanceTimersByTimeAsync(59000);

      expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
      expect(getAutoReplyState().lastEmptyReason).toBe(reason);

      await vi.advanceTimersByTimeAsync(1000);
      handleAutoReplyMessage(buildBotMessage(3));
      await flush();

      expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
    },
  );

  test('Does not repeat the request after "none"', async () => {
    const { handleAutoReplyMessage } = await start();

    handleAutoReplyMessage(buildBotMessage(1));
    await vi.advanceTimersByTimeAsync(10000);
    handleAutoReplyMessage(buildBotMessage(2));
    await flush();

    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
  });

  test('Waits until the end of a pause', async () => {
    vi.setSystemTime(new Date('2026-11-27T12:00:00Z'));
    const { handleAutoReplyMessage, getAutoReplyState } = await start();
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: '2026-11-27T13:00:00Z',
    });

    handleAutoReplyMessage(buildBotMessage(1));
    await flush();
    expect(getAutoReplyState().pausedUntil).toBe(Date.parse('2026-11-27T13:00:00Z'));

    await vi.advanceTimersByTimeAsync(59 * 60 * 1000);
    handleAutoReplyMessage(buildBotMessage(2));
    await flush();
    // Neither a message nor the minute that has passed asks the server while the pause lasts
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(getAutoReplyState().pausedUntil).toBeUndefined();
    handleAutoReplyMessage(buildBotMessage(3));
    await flush();
    expect(getMessageClaims().length).toBe(2);
  });
});

describe('Queue', () => {
  test('Sends one answer at a time with the pause the server asks for', async () => {
    const { checkNow } = await start();
    claimWith(buildTask(1), buildTask(2), buildTask(3));

    expect(await checkNow()).toEqual({ taskCount: 3 });
    expect(mocks.claimAutoreply).toHaveBeenCalledWith({});
    await flush();
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_SECONDS * 1000 - 1);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_SECONDS * 1000);
    expect(getReports().map(({ notification_id: id, status }) => [id, status])).toEqual([
      [1, 'sent'], [2, 'sent'], [3, 'sent'],
    ]);
  });

  test('Keeps the pause between answers to notifications that came apart', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1));
    handleAutoReplyMessage(buildBotMessage(1));
    await vi.advanceTimersByTimeAsync(1000);

    claimWith(buildTask(2));
    handleAutoReplyMessage(buildBotMessage(2));
    await vi.advanceTimersByTimeAsync(1999);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.sendText).toHaveBeenCalledTimes(2);
  });

  test('Stops after the spam limit and gives the rest back as not sent', async () => {
    const { checkNow } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'PEER_FLOOD' });
    claimWith(buildTask(1), buildTask(2), buildTask(3));

    await checkNow();
    await vi.advanceTimersByTimeAsync(60000);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()).toEqual([
      { notification_id: 1, status: 'spam_limited', detail: 'PEER_FLOOD' },
      { notification_id: 2, status: 'failed', detail: 'skipped: spam_limited' },
      { notification_id: 3, status: 'failed', detail: 'skipped: spam_limited' },
    ]);
  });

  test('Waits out a flood limit before the next answer', async () => {
    const { checkNow } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_120' });
    claimWith(buildTask(1), buildTask(2));

    await checkNow();
    await vi.advanceTimersByTimeAsync(119000);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'flood_wait', detail: 'FLOOD_WAIT_120' }]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(getReports()[1]).toEqual({ notification_id: 2, status: 'sent', detail: undefined });
  });

  test('Gives the rest back when the flood limit is longer than five minutes', async () => {
    const { checkNow } = await start();
    mocks.findBuyer.mockResolvedValueOnce({ status: 'flood_wait', detail: 'FLOOD_WAIT_600', waitSeconds: 600 });
    claimWith(buildTask(1), buildTask(2));

    await checkNow();
    await vi.advanceTimersByTimeAsync(3600 * 1000);

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(getReports()).toEqual([
      { notification_id: 1, status: 'flood_wait', detail: 'FLOOD_WAIT_600' },
      { notification_id: 2, status: 'flood_wait', detail: 'FLOOD_WAIT_600' },
    ]);
  });

  test('Does not hold the queue when Telegram limits only one way of the search', async () => {
    const { checkNow } = await start();
    mocks.findBuyer.mockResolvedValueOnce({ status: 'flood_wait', detail: 'FLOOD_WAIT_3000' });
    claimWith(buildTask(1), buildTask(2));

    await checkNow();
    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_SECONDS * 1000);

    expect(getReports()).toEqual([
      { notification_id: 1, status: 'flood_wait', detail: 'FLOOD_WAIT_3000' },
      { notification_id: 2, status: 'sent', detail: undefined },
    ]);
  });

  test('Takes no more than fifty tasks', async () => {
    const { checkNow, getAutoReplyState } = await start();
    mocks.sendText.mockReturnValue(new Promise(() => {}));
    claimWith(...Array.from({ length: 53 }, (_, i) => buildTask(i + 1)));

    await checkNow();
    await flush();

    expect(getAutoReplyState().queueLength).toBe(49);
    expect(getReports()).toEqual([51, 52, 53].map((id) => (
      { notification_id: id, status: 'failed', detail: 'skipped: queue_full' }
    )));
  });

  test('On a stop finishes the answer that is being sent and gives the rest back', async () => {
    const { checkNow, stopAutoReply, handleAutoReplyMessage } = await start();
    let finishSend!: (result: unknown) => void;
    mocks.sendText.mockReturnValueOnce(new Promise((resolve) => {
      finishSend = resolve;
    }));
    claimWith(buildTask(1), buildTask(2));

    await checkNow();
    await flush();
    stopAutoReply();
    handleAutoReplyMessage(buildBotMessage(9));
    await flush();

    expect(getReports()).toEqual([{ notification_id: 2, status: 'failed', detail: 'skipped: stopped' }]);
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    expect(mocks.resetBuyerSearch).toHaveBeenCalledTimes(1);

    finishSend({ status: 'sent', message: {} });
    await vi.advanceTimersByTimeAsync(60000);

    expect(getReports()[1]).toEqual({ notification_id: 1, status: 'sent', detail: undefined });
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('Gives back tasks that arrive after a stop', async () => {
    const { checkNow, stopAutoReply } = await start();
    let finishClaim!: (response: GbClaimResponse) => void;
    mocks.claimAutoreply.mockReturnValueOnce(new Promise((resolve) => {
      finishClaim = resolve;
    }));

    const check = checkNow();
    stopAutoReply();
    finishClaim({ tasks: [buildTask(1)], reason: '' });
    await check;
    await flush();

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(getReports()).toEqual([{ notification_id: 1, status: 'failed', detail: 'skipped: stopped' }]);
  });
});

describe('Connection with Telegram', () => {
  test('Keeps a message of the bot that comes without the connection and asks about it once it is back', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(4821, { date: getNow() }));
    // The same message delivered twice is one question
    handleAutoReplyMessage(buildBotMessage(4821, { date: getNow() }));
    await vi.advanceTimersByTimeAsync(60000);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();

    setIsOnline(true);
    await drain();

    expect(getMessageClaims()).toEqual([{ bot_message_id: 4821, links: [MESSAGE_LINK] }]);
    expect(mocks.findBuyer).toHaveBeenCalledWith(buildTask(1), {
      botChatId: mocks.BOT_ID, botMessageId: 4821, authorUserId: '777',
    });
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', detail: undefined }]);

    setIsOnline(false);
    setIsOnline(true);
    await drain();
    expect(getMessageClaims().length).toBe(1);
  });

  test('Asks about nothing that has become too old for an answer while it waited', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);

    handleAutoReplyMessage(buildBotMessage(1, { date: getNow() - 890 }));
    handleAutoReplyMessage(buildBotMessage(2, { date: getNow() - 100 }));
    await vi.advanceTimersByTimeAsync(20000);
    setIsOnline(true);
    await drain();

    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    expect(mocks.claimAutoreply).toHaveBeenCalledWith({ bot_message_id: 2, links: [MESSAGE_LINK] });
  });

  test('Keeps the twenty latest messages and asks about them in the order they came', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);

    for (let id = 1; id <= 25; id++) {
      handleAutoReplyMessage(buildBotMessage(id, { date: getNow() }));
    }
    setIsOnline(true);
    await drain();

    expect(mocks.claimAutoreply.mock.calls.map(([request]) => request.bot_message_id))
      .toEqual(Array.from({ length: 20 }, (_, i) => i + 6));
  });

  test('Asks one question at a time and keeps the rest when the connection is lost again', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    let finishClaim!: (response: GbClaimResponse) => void;
    mocks.claimAutoreply.mockReturnValueOnce(new Promise((resolve) => {
      finishClaim = resolve;
    }));

    [1, 2, 3].forEach((id) => handleAutoReplyMessage(buildBotMessage(id, { date: getNow() })));
    setIsOnline(true);
    await drain();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    setIsOnline(false);
    finishClaim(EMPTY);
    await drain();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    setIsOnline(true);
    await drain();
    expect(mocks.claimAutoreply.mock.calls.map(([request]) => request.bot_message_id)).toEqual([1, 2, 3]);
  });

  test('Leaves the rest alone after an answer that puts the questions off', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'schedule' });

    [1, 2, 3].forEach((id) => handleAutoReplyMessage(buildBotMessage(id, { date: getNow() })));
    setIsOnline(true);
    await drain();
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);

    // They are not kept for later. What is still fresh when the questions go on comes with the claim
    // the service makes by itself.
    await vi.advanceTimersByTimeAsync(60000);
    setIsOnline(false);
    setIsOnline(true);
    await drain();
    expect(getMessageClaims().length).toBe(1);
  });

  test('Asks about nothing when answers are off or the account is not bound as the connection returns', async () => {
    const { handleAutoReplyMessage } = await start();

    setIsOnline(false);
    handleAutoReplyMessage(buildBotMessage(1, { date: getNow() }));
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
    setIsOnline(true);
    await drain();

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    setIsOnline(false);
    handleAutoReplyMessage(buildBotMessage(2, { date: getNow() }));
    mocks.getJwt.mockReturnValue(undefined);
    setIsOnline(true);
    await drain();

    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Asks about a message that came while answers were off, if they are on as the connection returns', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });

    handleAutoReplyMessage(buildBotMessage(1, { date: getNow() }));
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    setIsOnline(true);
    await drain();

    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
  });

  test('Forgets the kept messages when the service stops', async () => {
    const { handleAutoReplyMessage, stopAutoReply, startAutoReply } = await start();
    setIsOnline(false);

    handleAutoReplyMessage(buildBotMessage(1, { date: getNow() }));
    stopAutoReply();
    startAutoReply();
    setIsOnline(true);
    await drain();

    expect(getMessageClaims()).toEqual([]);
  });

  test('Keeps nothing of a message that is not a notification of the bot', async () => {
    const { handleAutoReplyMessage } = await start();
    setIsOnline(false);

    handleAutoReplyMessage(buildBotMessage(1, { date: getNow(), isOutgoing: true }));
    handleAutoReplyMessage(buildBotMessage(2, { date: getNow(), chatId: '999' }));
    handleAutoReplyMessage(buildBotMessage(3, { date: getNow(), inlineButtons: undefined }));
    setIsOnline(true);
    await drain();

    expect(mocks.claimAutoreply).not.toHaveBeenCalled();
  });

  test('Holds the tasks until the connection is back', async () => {
    const { checkNow, getAutoReplyState } = await start();
    claimWith(buildTask(1), buildTask(2), buildTask(3));

    await checkNow();
    await flush();
    setIsOnline(false);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getAutoReplyState().queueLength).toBe(2);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', detail: undefined }]);

    setIsOnline(true);
    await flush();
    expect(mocks.sendText).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_SECONDS * 1000);
    expect(getReports().map(({ notification_id: id, status }) => [id, status])).toEqual([
      [1, 'sent'], [2, 'sent'], [3, 'sent'],
    ]);
  });

  test('Gives up a task that has waited longer than the server lets a notification be answered', async () => {
    const { checkNow } = await start();
    claimWith(buildTask(1), buildTask(2));

    await checkNow();
    await flush();
    setIsOnline(false);
    await vi.advanceTimersByTimeAsync(900 * 1000 + 1);
    setIsOnline(true);
    await flush();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()).toEqual([
      { notification_id: 1, status: 'sent', detail: undefined },
      { notification_id: 2, status: 'failed', detail: 'skipped: stale' },
    ]);
  });

  test('Counts the age of a task by the usual limit when the server has not named its own', async () => {
    const { checkNow } = await start();
    mocks.getServerConfig.mockReturnValue(undefined);

    // The connection drops while the server is answering, so the task is taken and has to wait
    async function claimOffline(notificationId: number) {
      claimWith(buildTask(notificationId));
      const check = checkNow();
      setIsOnline(false);
      await check;
    }

    await claimOffline(1);
    await vi.advanceTimersByTimeAsync(900 * 1000 - 1000);
    setIsOnline(true);
    await flush();
    expect(mocks.sendText).toHaveBeenCalledTimes(1);

    await claimOffline(2);
    await vi.advanceTimersByTimeAsync(900 * 1000 + 1);
    setIsOnline(true);
    await flush();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(getReports()[1]).toEqual({ notification_id: 2, status: 'failed', detail: 'skipped: stale' });
  });
});

describe('Outcome of a task', () => {
  test.each([
    ['a buyer that is not found', undefined, { status: 'buyer_not_found', detail: undefined }],
    [
      'a request to wait while looking for the buyer',
      { status: 'flood_wait', detail: 'FLOOD_WAIT_30', waitSeconds: 30 },
      { status: 'flood_wait', detail: 'FLOOD_WAIT_30' },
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
    const { checkNow } = await start();
    mocks.findBuyer.mockResolvedValueOnce(search);
    claimWith(buildTask(1));

    await checkNow();
    await flush();

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.openChat).not.toHaveBeenCalled();
    expect(mocks.noteAnsweredChat).not.toHaveBeenCalled();
    expect(getReports()).toEqual([{ notification_id: 1, ...report }]);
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
    const { checkNow } = await start();
    mocks.sendText.mockResolvedValueOnce(sendResult);
    claimWith(buildTask(1));

    await checkNow();
    await vi.advanceTimersByTimeAsync(600000);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(mocks.noteAnsweredChat).not.toHaveBeenCalled();
    expect(getReports()).toEqual([{ notification_id: 1, ...report }]);
  });

  test('Reports a failure of the search itself', async () => {
    const { checkNow } = await start();
    mocks.findBuyer.mockRejectedValueOnce(new Error('boom'));
    claimWith(buildTask(1));

    await checkNow();
    await flush();

    expect(getReports()).toEqual([{ notification_id: 1, status: 'failed', detail: 'boom' }]);
  });

  test('Sends a long text in parts and counts it as sent when all have gone', async () => {
    const { checkNow } = await start();
    const lines = Array.from({ length: 200 }, (_, i) => `${i} iPhone 17 Pro Max 256 Natural - 129.000`);
    claimWith(buildTask(1, lines.join('\n')));

    await checkNow();
    await flush();

    const parts = mocks.sendText.mock.calls.map(([, text]) => text as string);
    expect(parts.length).toBe(3);
    expect(parts.join('\n')).toBe(lines.join('\n'));
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', detail: undefined }]);
  });

  test('Stops at the part that failed', async () => {
    const { checkNow } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'sent', message: {} });
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_90' });
    claimWith(buildTask(1, `${'a'.repeat(4096)}\n${'b'.repeat(4096)}\n${'c'.repeat(10)}`));

    await checkNow();
    await flush();

    expect(mocks.sendText).toHaveBeenCalledTimes(2);
    expect(getReports()).toEqual([{
      notification_id: 1, status: 'flood_wait', detail: 'part 2/3: FLOOD_WAIT_90',
    }]);
    // The buyer has the first part, so the dialog is one of the answered
    expect(mocks.noteAnsweredChat).toHaveBeenCalledTimes(1);
    expect(mocks.noteAnsweredChat).toHaveBeenCalledWith('777');
  });

  test('Names the part after which nothing is known', async () => {
    const { checkNow } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'sent', message: {} });
    mocks.sendText.mockResolvedValueOnce({ status: 'unknown' });
    claimWith(buildTask(1, `${'a'.repeat(4096)}\n${'b'.repeat(4096)}`));

    await checkNow();
    await flush();

    expect(mocks.sendText).toHaveBeenCalledTimes(2);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'unknown', detail: 'part 2/2' }]);
  });
});

describe('Mark of an answered notification', () => {
  test('Marks the message of the bot the claim came from, after the answer has gone and is reported', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1));
    const claimedAt = Date.now();

    handleAutoReplyMessage(buildBotMessage(4821));
    await flush();

    expect(mocks.markAnswered).toHaveBeenCalledTimes(1);
    expect(mocks.markAnswered).toHaveBeenCalledWith(buildTask(1), {
      botChatId: mocks.BOT_ID, botMessageId: 4821, authorUserId: '777',
    }, claimedAt);

    const [markOrder] = mocks.markAnswered.mock.invocationCallOrder;
    expect(mocks.sendText.mock.invocationCallOrder[0]).toBeLessThan(markOrder);
    expect(mocks.reportResult.mock.invocationCallOrder[0]).toBeLessThan(markOrder);
    // A mark that is put leaves nothing in the journal but the answer itself
    expect(getMarkEntries()).toEqual([]);
  });

  test('Gives each answer the message of its own claim', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(4821));
    handleAutoReplyMessage(buildBotMessage(4822));
    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_SECONDS * 1000);

    expect(mocks.markAnswered.mock.calls.map(([task, hint]) => [task.notification_id, hint.botMessageId])).toEqual([
      [1, 4821],
      [2, 4822],
    ]);
  });

  test('Names no message for an answer of a manual check', async () => {
    const { checkNow } = await start();
    claimWith(buildTask(1));

    await checkNow();
    await flush();

    expect(mocks.markAnswered).toHaveBeenCalledWith(buildTask(1), {}, expect.any(Number));
  });

  test.each([
    ['is not known to have gone', { status: 'unknown' }],
    ['was refused', { status: 'failed', error: 'USER_PRIVACY_RESTRICTED' }],
    ['failed', { status: 'failed', error: 'CHAT_WRITE_FORBIDDEN' }],
  ])('Marks nothing when the answer %s', async (_, sendResult) => {
    const { handleAutoReplyMessage } = await start();
    mocks.sendText.mockResolvedValueOnce(sendResult);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(4821));
    await vi.advanceTimersByTimeAsync(600000);

    expect(mocks.markAnswered).not.toHaveBeenCalled();
  });

  test('Marks nothing when the buyer is not found', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.findBuyer.mockResolvedValueOnce(undefined);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(4821));
    await flush();

    expect(mocks.markAnswered).not.toHaveBeenCalled();
  });

  test('Marks a long answer once, after its last part', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1, `${'a'.repeat(4096)}\n${'b'.repeat(4096)}\n${'c'.repeat(10)}`));

    handleAutoReplyMessage(buildBotMessage(4821));
    await flush();

    expect(mocks.sendText).toHaveBeenCalledTimes(3);
    expect(mocks.markAnswered).toHaveBeenCalledTimes(1);
    expect(mocks.sendText.mock.invocationCallOrder[2]).toBeLessThan(mocks.markAnswered.mock.invocationCallOrder[0]);
  });

  test('Marks nothing when only a part of a long answer has gone', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.sendText.mockResolvedValueOnce({ status: 'sent', message: {} });
    mocks.sendText.mockResolvedValueOnce({ status: 'failed', error: 'FLOOD_WAIT_90' });
    claimWith(buildTask(1, `${'a'.repeat(4096)}\n${'b'.repeat(4096)}`));

    handleAutoReplyMessage(buildBotMessage(4821));
    await vi.advanceTimersByTimeAsync(600000);

    expect(mocks.markAnswered).not.toHaveBeenCalled();
  });

  test.each([
    [{ status: 'noMessage' }, { status: 'noMessage', detail: undefined }],
    [{ status: 'failed', error: 'REACTION_INVALID' }, { status: 'failed', detail: 'REACTION_INVALID' }],
  ])('Writes a mark that was not put (%j) into the journal and leaves the answer as sent', async (result, entry) => {
    const { handleAutoReplyMessage } = await start();
    mocks.markAnswered.mockResolvedValueOnce(result);
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(4821));
    await flush();

    expect(getMarkEntries()).toEqual([expect.objectContaining({ type: 'mark', notificationId: 1, ...entry })]);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', detail: undefined }]);
    expect(mocks.addJournalEntry).toHaveBeenCalledWith('1000', expect.objectContaining({
      type: 'autoreply', status: 'sent', notificationId: 1,
    }));
  });

  test('Does not hold the next answer while Telegram is silent about the mark', async () => {
    const { handleAutoReplyMessage } = await start();
    mocks.markAnswered.mockReturnValueOnce(new Promise(() => {}));
    claimWith(buildTask(1));
    claimWith(buildTask(2));

    handleAutoReplyMessage(buildBotMessage(4821));
    handleAutoReplyMessage(buildBotMessage(4822));
    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_SECONDS * 1000);

    expect(getReports().map(({ notification_id: id, status }) => [id, status])).toEqual([[1, 'sent'], [2, 'sent']]);
    expect(mocks.markAnswered).toHaveBeenCalledTimes(2);
  });
});

describe('What no message of the bot has brought', () => {
  const SWEEP_INTERVAL = 60000;

  test('Asks the server for everything waiting as the service starts, and answers it', async () => {
    claimWith(buildTask(1), buildTask(2));
    await start({ isSweepKept: true });
    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_SECONDS * 1000);

    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(1);
    expect(mocks.claimAutoreply).toHaveBeenCalledWith({});
    expect(getReports()).toEqual([
      { notification_id: 1, status: 'sent', detail: undefined },
      { notification_id: 2, status: 'sent', detail: undefined },
    ]);
  });

  test('Asks again every minute', async () => {
    await start({ isSweepKept: true });
    await flush();
    expect(getSweepCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL - 1);
    expect(getSweepCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(getSweepCount()).toBe(2);

    claimWith(buildTask(7));
    await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL);
    expect(getSweepCount()).toBe(3);
    expect(getReports()).toEqual([{ notification_id: 7, status: 'sent', detail: undefined }]);
  });

  test('Waits for the settings of the server and asks as soon as they say the answers are on', async () => {
    mocks.getServerSettings.mockReturnValue(undefined);
    await start({ isSweepKept: true });
    await vi.advanceTimersByTimeAsync(10000);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    notifyServerState();
    await flush();
    expect(getSweepCount()).toBe(1);
  });

  test('Asks at once when the seller turns the answers on', async () => {
    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: false });
    await start({ isSweepKept: true });
    await vi.advanceTimersByTimeAsync(5 * SWEEP_INTERVAL);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();

    mocks.getServerSettings.mockReturnValue({ autoreply_enabled: true });
    claimWith(buildTask(1));
    notifyServerState();
    await flush();

    expect(getSweepCount()).toBe(1);
    expect(getReports()).toEqual([{ notification_id: 1, status: 'sent', detail: undefined }]);
  });

  test('Asks nothing without the connection and asks when it is back, after the messages kept meanwhile', async () => {
    mocks.getIsOnline.mockReturnValue(false);
    const { handleAutoReplyMessage } = await start({ isSweepKept: true });
    await vi.advanceTimersByTimeAsync(3 * SWEEP_INTERVAL);
    expect(mocks.claimAutoreply).not.toHaveBeenCalled();

    handleAutoReplyMessage(buildBotMessage(4821, { date: getNow() }));
    setIsOnline(true);
    await drain();

    expect(mocks.claimAutoreply.mock.calls.map(([request]) => request)).toEqual([
      { bot_message_id: 4821, links: [MESSAGE_LINK] },
      {},
    ]);
  });

  test('Does not ask twice in half a minute, however many reasons come', async () => {
    await start({ isSweepKept: true });
    await flush();

    notifyServerState();
    setIsOnline(false);
    setIsOnline(true);
    await drain();
    await vi.advanceTimersByTimeAsync(29000);
    notifyServerState();
    await flush();
    expect(getSweepCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);
    notifyServerState();
    await flush();
    expect(getSweepCount()).toBe(2);
  });

  test('Does not ask again while the server has not answered the last time', async () => {
    mocks.claimAutoreply.mockReturnValueOnce(new Promise(() => {}));
    await start({ isSweepKept: true });

    await vi.advanceTimersByTimeAsync(5 * SWEEP_INTERVAL);

    expect(getSweepCount()).toBe(1);
  });

  test('Does not ask a second time in two seconds when the server knows of nothing', async () => {
    mocks.claimAutoreply.mockResolvedValue({ tasks: [], reason: 'not_found' });
    await start({ isSweepKept: true });

    await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL - 1);

    expect(getSweepCount()).toBe(1);
  });

  test.each(['disabled', 'server_disabled', 'schedule'] as const)(
    'Goes on asking, no more than once a minute, while the server answers "%s"',
    async (reason) => {
      mocks.claimAutoreply.mockResolvedValue({ tasks: [], reason });
      await start({ isSweepKept: true });

      await vi.advanceTimersByTimeAsync(10 * SWEEP_INTERVAL);

      // That is how the service learns that the answers are on again or the hours of the schedule have come.
      // The minute the server is left alone after such an answer ends with the next one here, where the
      // server answers in no time; an answer that takes a moment makes it every other minute.
      expect(getSweepCount()).toBe(11);
    },
  );

  test('Asks nothing while a pause lasts', async () => {
    vi.setSystemTime(new Date('2026-11-27T12:00:00Z'));
    mocks.claimAutoreply.mockResolvedValueOnce({
      tasks: [], reason: 'paused', paused_until: '2026-11-27T12:30:00Z',
    });
    await start({ isSweepKept: true });

    await vi.advanceTimersByTimeAsync(29 * SWEEP_INTERVAL);
    expect(getSweepCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(2 * SWEEP_INTERVAL);
    expect(getSweepCount()).toBeGreaterThan(1);
  });

  test('Stops asking when the service stops and starts anew with it', async () => {
    const { stopAutoReply, startAutoReply } = await start({ isSweepKept: true });
    await flush();
    stopAutoReply();

    await vi.advanceTimersByTimeAsync(5 * SWEEP_INTERVAL);
    expect(getSweepCount()).toBe(1);

    startAutoReply();
    await flush();
    expect(getSweepCount()).toBe(2);

    // A new start may be for another account, so it does not wait out the half a minute
    stopAutoReply();
    startAutoReply();
    await flush();
    expect(getSweepCount()).toBe(3);
  });

  test('Finds the notification of such a task, so that the buyer and the mark come from it', async () => {
    const notification = buildBotMessage(4700);
    mocks.findNotification.mockResolvedValue(notification);
    claimWith(buildTask(1));
    const claimedAt = Date.now();
    await start({ isSweepKept: true });
    await flush();

    const hint = { botChatId: mocks.BOT_ID, botMessageId: 4700, authorUserId: '777' };
    expect(mocks.findNotification).toHaveBeenCalledWith(buildTask(1), {}, claimedAt);
    expect(mocks.findBuyer).toHaveBeenCalledWith(buildTask(1), hint);
    expect(mocks.markAnswered).toHaveBeenCalledWith(buildTask(1), hint, claimedAt);
  });

  test('Answers all the same when the notification is not found or the search for it fails', async () => {
    mocks.findNotification.mockResolvedValueOnce(undefined);
    mocks.findNotification.mockRejectedValueOnce(new Error('boom'));
    claimWith(buildTask(1), buildTask(2));
    await start({ isSweepKept: true });
    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_SECONDS * 1000);

    expect(mocks.findBuyer.mock.calls).toEqual([[buildTask(1), {}], [buildTask(2), {}]]);
    expect(getReports().map(({ status }) => status)).toEqual(['sent', 'sent']);
  });

  test('Does not look for the notification of a task a message has claimed', async () => {
    const { handleAutoReplyMessage } = await start();
    claimWith(buildTask(1));

    handleAutoReplyMessage(buildBotMessage(4821));
    await flush();

    expect(mocks.findNotification).not.toHaveBeenCalled();
  });
});

describe('Manual check', () => {
  test('Tells why nothing came and what went wrong', async () => {
    const { checkNow, stopAutoReply } = await start();

    mocks.claimAutoreply.mockResolvedValueOnce({ tasks: [], reason: 'schedule' });
    expect(await checkNow()).toEqual({ taskCount: 0, reason: 'schedule' });

    mocks.claimAutoreply.mockRejectedValueOnce(new Error('Network error'));
    expect(await checkNow()).toEqual({ taskCount: 0, error: 'Network error' });

    setIsOnline(false);
    expect(await checkNow()).toEqual({ taskCount: 0, error: 'OFFLINE' });

    stopAutoReply();
    expect(await checkNow()).toEqual({ taskCount: 0, error: 'NOT_RUNNING' });
    expect(mocks.claimAutoreply).toHaveBeenCalledTimes(2);
  });
});
