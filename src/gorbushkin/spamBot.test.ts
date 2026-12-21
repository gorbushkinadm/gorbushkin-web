import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

import { askSpamBot, getHasPremium } from './spamBot';

const mocks = vi.hoisted(() => {
  const users: Record<string, { id: string; type: string; isPremium?: boolean }> = {};

  return {
    callApi: vi.fn(),
    fetchChatByUsername: vi.fn(),
    sendText: vi.fn(),
    users,
  };
});

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: '1000' }) }));
vi.mock('../global/actions/api/chats', () => ({ fetchChatByUsername: mocks.fetchChatByUsername }));
vi.mock('../global/selectors', () => ({
  selectBot: (_: unknown, userId: string) => (
    mocks.users[userId]?.type === 'userTypeBot' ? mocks.users[userId] : undefined
  ),
  selectUser: (_: unknown, userId: string) => mocks.users[userId],
}));
vi.mock('../api/gramjs', () => ({ callApi: mocks.callApi }));
vi.mock('../api/types', () => ({ MAIN_THREAD_ID: -1 }));
// The clock of the server is the clock of the test
vi.mock('./clock', () => ({ getServerNow: () => Date.now() }));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./telegram', () => ({ sendText: mocks.sendText }));

const NOW = Date.UTC(2026, 11, 21, 16, 0);
const LIMITED_UNTIL = Date.UTC(2026, 11, 22, 21, 16);
const LIMITED_TEXT = 'Your account is now limited until 22 Dec 2026, 21:16 UTC.';
const FREE_TEXT = 'Good news, no limits are currently applied to your account.';
const SPAM_BOT_CHAT = { id: '178220800', type: 'chatTypePrivate', title: 'Spam Info Bot' };
const START_ID = 10;
const POLL_MS = 2000;
const TIMEOUT_MS = 20000;

function buildReply(id: number, text: string, secondsAgo = 0) {
  return {
    id,
    chatId: SPAM_BOT_CHAT.id,
    isOutgoing: false,
    date: Math.floor(NOW / 1000) - secondsAgo,
    content: { text: { text } },
  };
}

function setHistory(...histories: unknown[][]) {
  mocks.callApi.mockReset();
  histories.forEach((messages) => mocks.callApi.mockResolvedValueOnce({ messages }));
  mocks.callApi.mockResolvedValue({ messages: histories[histories.length - 1] || [] });
}

// The bot is asked, and the time it is waited for passes
async function ask() {
  const promise = askSpamBot();
  await vi.advanceTimersByTimeAsync(TIMEOUT_MS + POLL_MS);

  return promise;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'], now: NOW });
  vi.resetAllMocks();
  Object.keys(mocks.users).forEach((id) => delete mocks.users[id]);
  mocks.users[SPAM_BOT_CHAT.id] = { id: SPAM_BOT_CHAT.id, type: 'userTypeBot' };
  mocks.users['1000'] = { id: '1000', type: 'userTypeRegular' };

  mocks.fetchChatByUsername.mockResolvedValue(SPAM_BOT_CHAT);
  mocks.sendText.mockResolvedValue({ status: 'sent', message: { id: START_ID } });
  setHistory([]);
});

describe('Asking @SpamBot', () => {
  test('Writes /start to the bot and reads what it answers', async () => {
    const outgoing = { ...buildReply(START_ID, '/start'), isOutgoing: true };
    setHistory([], [outgoing], [buildReply(START_ID + 1, LIMITED_TEXT), outgoing]);

    const answer = await ask();

    expect(mocks.fetchChatByUsername).toHaveBeenCalledWith(expect.anything(), 'SpamBot');
    expect(mocks.sendText.mock.calls).toEqual([[SPAM_BOT_CHAT, '/start']]);
    expect(answer).toEqual({
      status: 'limited', limitedUntil: LIMITED_UNTIL, text: LIMITED_TEXT, replyId: START_ID + 1,
    });
    // The chat was read before the message, and twice after it: the answer was there the second time
    expect(mocks.callApi).toHaveBeenCalledTimes(3);
    expect(mocks.callApi).toHaveBeenCalledWith('fetchMessages', { chat: SPAM_BOT_CHAT, threadId: -1, limit: 6 });
  });

  test('An answer that names no end is an answer all the same', async () => {
    setHistory([], [buildReply(START_ID + 1, FREE_TEXT)]);

    expect(await ask()).toEqual({ status: 'open', text: FREE_TEXT, replyId: START_ID + 1 });
  });

  test('Reads an answer of the bot that is fresh instead of writing to it again', async () => {
    setHistory([buildReply(8, LIMITED_TEXT, 119), buildReply(6, FREE_TEXT, 500)]);

    const answer = await ask();

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(answer).toEqual({
      status: 'limited', limitedUntil: LIMITED_UNTIL, text: LIMITED_TEXT, replyId: 8,
    });
    expect(mocks.callApi).toHaveBeenCalledTimes(1);
  });

  test('Writes to the bot anew when its fresh answer is the one the last question ended with', async () => {
    const told = buildReply(8, LIMITED_TEXT, 30);
    setHistory([told], [buildReply(START_ID + 1, FREE_TEXT), told]);

    const promise = askSpamBot(8);
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + POLL_MS);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(await promise).toEqual({ status: 'open', text: FREE_TEXT, replyId: START_ID + 1 });
  });

  test('Reads a fresh answer that is not the one the last question ended with', async () => {
    setHistory([buildReply(9, FREE_TEXT, 30), buildReply(8, LIMITED_TEXT, 60)]);

    const promise = askSpamBot(8);
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + POLL_MS);

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(await promise).toEqual({ status: 'open', text: FREE_TEXT, replyId: 9 });
  });

  test('An answer that is not fresh is no answer to this question', async () => {
    const old = buildReply(8, FREE_TEXT, 120);
    setHistory([old], [buildReply(START_ID + 1, LIMITED_TEXT), old]);

    const answer = await ask();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(answer).toEqual({
      status: 'limited', limitedUntil: LIMITED_UNTIL, text: LIMITED_TEXT, replyId: START_ID + 1,
    });
  });

  test('Takes neither its own message nor an earlier one of the bot for the answer', async () => {
    const outgoing = { ...buildReply(START_ID + 1, LIMITED_TEXT), isOutgoing: true };
    setHistory([], [outgoing, buildReply(START_ID, LIMITED_TEXT, 300), buildReply(START_ID - 1, LIMITED_TEXT, 300)]);

    expect(await ask()).toEqual({ status: 'failed', detail: 'NO_ANSWER' });
    // Before the message, and then every two seconds for as long as the bot is waited for
    expect(mocks.callApi).toHaveBeenCalledTimes(1 + TIMEOUT_MS / POLL_MS);
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('Takes the newest of the answers', async () => {
    setHistory([], [buildReply(START_ID + 1, FREE_TEXT), buildReply(START_ID + 2, LIMITED_TEXT)]);

    expect(await ask()).toEqual({
      status: 'limited', limitedUntil: LIMITED_UNTIL, text: LIMITED_TEXT, replyId: START_ID + 2,
    });
  });

  test('Writes to nobody when the name is not a bot, or is nobody', async () => {
    mocks.users[SPAM_BOT_CHAT.id].type = 'userTypeRegular';
    expect(await ask()).toEqual({ status: 'failed', detail: 'BOT_NOT_FOUND' });

    mocks.fetchChatByUsername.mockResolvedValue(undefined);
    expect(await ask()).toEqual({ status: 'failed', detail: 'BOT_NOT_FOUND' });

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test.each([
    [{ status: 'failed', error: 'USER_IS_BLOCKED' }, 'USER_IS_BLOCKED'],
    [{ status: 'unknown' }, 'SEND_RESULT_UNKNOWN'],
  ])('Does not wait for an answer to a message that has not gone: %j', async (sent, detail) => {
    mocks.sendText.mockResolvedValue(sent);

    expect(await ask()).toEqual({ status: 'failed', detail });
    expect(mocks.callApi).toHaveBeenCalledTimes(1);
  });

  test('Whatever goes wrong is an answer that could not be had', async () => {
    mocks.callApi.mockReset();
    mocks.callApi.mockRejectedValue({ message: 'CONNECTION_LOST' });
    expect(await ask()).toEqual({ status: 'failed', detail: 'CONNECTION_LOST' });

    mocks.fetchChatByUsername.mockRejectedValue(new Error('TIMEOUT'));
    expect(await ask()).toEqual({ status: 'failed', detail: 'TIMEOUT' });
  });

  test('An answer without a text names no end', async () => {
    setHistory([], [{ ...buildReply(START_ID + 1, ''), content: {} }]);

    expect(await ask()).toEqual({ status: 'open', text: '', replyId: START_ID + 1 });
  });
});

describe('Telegram Premium of the account', () => {
  test('Is what Telegram tells about the user of this client', () => {
    expect(getHasPremium()).toBe(false);

    mocks.users['1000'].isPremium = true;
    expect(getHasPremium()).toBe(true);

    // The user has not been loaded yet
    delete mocks.users['1000'];
    expect(getHasPremium()).toBe(false);
  });
});
