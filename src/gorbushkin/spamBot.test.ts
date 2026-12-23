import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

import { askSpamBot, getHasPremium, noteSpamAnswerTold } from './spamBot';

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

// What the seller, or the client, has written to the bot
function buildOutgoing(id: number, text = '/start', secondsAgo = 0) {
  return { ...buildReply(id, text, secondsAgo), isOutgoing: true };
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
  // The answers the server has been told of are kept in the browser, by the real storage
  localStorage.clear();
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

  test('Reads a fresh answer of the bot to a /start instead of writing to it again', async () => {
    setHistory([buildReply(8, LIMITED_TEXT, 119), buildOutgoing(7, '/start', 120), buildReply(6, FREE_TEXT, 500)]);

    const answer = await ask();

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(answer).toEqual({
      status: 'limited', limitedUntil: LIMITED_UNTIL, text: LIMITED_TEXT, replyId: 8,
    });
    expect(mocks.callApi).toHaveBeenCalledTimes(1);
  });

  test('Writes to the bot anew when its fresh answer is one the server has been told', async () => {
    const before = [buildReply(8, LIMITED_TEXT, 30), buildOutgoing(7, '/start', 31)];
    setHistory(before, [buildReply(START_ID + 1, FREE_TEXT), ...before]);
    noteSpamAnswerTold(8);

    const answer = await ask();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(answer).toEqual({ status: 'open', text: FREE_TEXT, replyId: START_ID + 1 });
  });

  // The tab that takes the service over, or the page opened again, would read as news what the server has
  test('What the server has been told is remembered by the browser, and not by the tab', async () => {
    const before = [buildReply(8, LIMITED_TEXT, 30), buildOutgoing(7, '/start', 31)];
    setHistory(before, [buildReply(START_ID + 1, FREE_TEXT), ...before]);
    noteSpamAnswerTold(8);

    vi.resetModules();
    const reopened = await import('./spamBot');
    const promise = reopened.askSpamBot();
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + POLL_MS);

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(await promise).toEqual({ status: 'open', text: FREE_TEXT, replyId: START_ID + 1 });
  });

  // One id in memory forgot the answer before the last one
  test('Every answer the server has been told lately is remembered, and not the last one alone', async () => {
    const before = [buildReply(8, LIMITED_TEXT, 30), buildOutgoing(7, '/start', 31)];
    setHistory(before, [buildReply(START_ID + 1, FREE_TEXT), ...before]);
    noteSpamAnswerTold(8);
    noteSpamAnswerTold(5);

    await ask();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });

  test('Reads a fresh answer that is not one the server has been told', async () => {
    setHistory([
      buildReply(11, FREE_TEXT, 30), buildOutgoing(10, '/start', 31),
      buildReply(8, LIMITED_TEXT, 60), buildOutgoing(7, '/start', 61),
    ]);
    noteSpamAnswerTold(8);

    const answer = await ask();

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(answer).toEqual({ status: 'open', text: FREE_TEXT, replyId: 11 });
  });

  test('An answer that is not fresh is no answer to this question', async () => {
    const before = [buildReply(8, FREE_TEXT, 120), buildOutgoing(7, '/start', 121)];
    setHistory(before, [buildReply(START_ID + 1, LIMITED_TEXT), ...before]);

    const answer = await ask();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(answer).toEqual({
      status: 'limited', limitedUntil: LIMITED_UNTIL, text: LIMITED_TEXT, replyId: START_ID + 1,
    });
  });

  // The seller talks to the bot too. What it says to a button of his names no date, and would be read
  // as "no limit" while the account is limited.
  test.each([
    ['says to something else than /start', [
      buildReply(9, 'You can ask the moderators to lift the limit.', 20), buildOutgoing(8, 'But I can’t message', 21),
      buildReply(7, LIMITED_TEXT, 40), buildOutgoing(6, '/start', 41),
    ]],
    ['said before the seller wrote to it again', [
      buildOutgoing(9, 'This is a mistake', 10), buildReply(8, LIMITED_TEXT, 30), buildOutgoing(7, '/start', 31),
    ]],
    ['says with no /start before it', [buildReply(8, FREE_TEXT, 30), buildReply(7, LIMITED_TEXT, 31)]],
  ])('What the bot %s is not its word about the account: it is asked anew', async (_, before) => {
    const start = buildOutgoing(START_ID);
    setHistory(before, [start, ...before], [buildReply(START_ID + 1, LIMITED_TEXT), start, ...before]);

    const answer = await ask();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(answer).toEqual({
      status: 'limited', limitedUntil: LIMITED_UNTIL, text: LIMITED_TEXT, replyId: START_ID + 1,
    });
  });

  // Telegram answers a request it has had already with a refusal that names it a copy: the first one went
  test('A /start Telegram says it has had is answered all the same, and the answer is found', async () => {
    mocks.sendText.mockResolvedValue({ status: 'sent' });
    const start = buildOutgoing(START_ID);
    setHistory([], [start], [buildReply(START_ID + 1, LIMITED_TEXT), start]);

    const answer = await ask();

    expect(mocks.sendText).toHaveBeenCalledTimes(1);
    expect(answer).toEqual({
      status: 'limited', limitedUntil: LIMITED_UNTIL, text: LIMITED_TEXT, replyId: START_ID + 1,
    });
  });

  test('With no /start to tell the answer by, what the bot said before is not taken for it', async () => {
    mocks.sendText.mockResolvedValue({ status: 'sent' });
    const before = [buildReply(8, FREE_TEXT, 300), buildOutgoing(7, '/start', 301)];
    setHistory(before);

    expect(await ask()).toEqual({ status: 'failed', detail: 'NO_ANSWER' });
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
