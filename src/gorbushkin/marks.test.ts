import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { ApiMessage } from '../api/types';
import type { GbAutoreplyTask } from './types';

const mocks = vi.hoisted(() => ({
  userId: '1000',
  addJournalEntry: vi.fn(),
  markAnswered: vi.fn(),
  markMessage: vi.fn(),
}));

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: mocks.userId }) }));
vi.mock('./answerMark', () => ({
  // A link to a message of a chat, as the notifications of these tests carry it
  getMessageLinkKey: (link: string) => (
    /t\.me\/c\/\d+\/\d+/.test(link) ? link.replace('https://t.me/c/', 't.me/') : ''
  ),
  markAnswered: mocks.markAnswered,
  markMessage: mocks.markMessage,
}));
vi.mock('./journal', () => ({ addJournalEntry: mocks.addJournalEntry }));
vi.mock('./log', () => ({ logGb: () => {} }));

const USER_ID = '1000';
const BOT_ID = '555';
const MINUTE_MS = 60000;
const MESSAGE_LINK = 'https://t.me/c/1993415687/55';
const OTHER_MESSAGE_LINK = 'https://t.me/c/1993415687/56';
const AUTHOR_LINK = 'https://t.me/ivan_buyer';
const HINT = { botChatId: BOT_ID, botMessageId: 4821, authorUserId: '777' };
const NOW = Date.UTC(2026, 11, 9, 10);

function buildTask(notificationId = 1, messageLink = MESSAGE_LINK): GbAutoreplyTask {
  return {
    notification_id: notificationId,
    author_link: AUTHOR_LINK,
    message_link: messageLink,
    text: '15 pro 256 - 79.000',
    source_text: 'куплю 15 pro 256',
    author_fingerprint: '',
    attempt: 1,
  };
}

function buildBotMessage(id: number, messageLink = MESSAGE_LINK): ApiMessage {
  return {
    id,
    chatId: BOT_ID,
    isOutgoing: false,
    date: Math.floor(Date.now() / 1000),
    content: { text: { text: 'Иван · ➡️' } },
    inlineButtons: [[
      { text: 'ЛС', action: { type: 'url', url: `${AUTHOR_LINK}?text=%E2%80%8B` } },
      { text: '➡️', action: { type: 'url', url: messageLink } },
    ]],
  };
}

function getStored() {
  const stored = localStorage.getItem(`gb:answered:${USER_ID}`);

  return stored ? JSON.parse(stored).requests as Record<string, unknown>[] : [];
}

function getMarkedIds() {
  return mocks.markAnswered.mock.calls.map(([task]) => task.message_link);
}

function defer<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

async function drain() {
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

// A page that is opened: the list is what the browser has kept
async function load() {
  vi.resetModules();
  const marks = await import('./marks');
  marks.startMarks();
  await drain();

  return marks;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(NOW);
  vi.resetAllMocks();
  localStorage.clear();
  mocks.userId = USER_ID;
  mocks.markAnswered.mockResolvedValue({ status: 'set' });
  mocks.markMessage.mockResolvedValue({ status: 'set' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('An answer that has gone', () => {
  test('Is remembered and marked on the notifications of its request', async () => {
    const { noteAnswered } = await load();

    noteAnswered(buildTask(), HINT, NOW - 2000);
    await drain();

    expect(mocks.markAnswered).toHaveBeenCalledTimes(1);
    expect(mocks.markAnswered).toHaveBeenCalledWith(
      { author_link: AUTHOR_LINK, message_link: MESSAGE_LINK, source_text: '' },
      { botChatId: BOT_ID, botMessageId: 4821 },
      NOW - 2000,
    );
    expect(getStored()).toEqual([{
      notificationId: 1,
      authorLink: AUTHOR_LINK,
      messageLink: MESSAGE_LINK,
      botChatId: BOT_ID,
      botMessageId: 4821,
      claimedAt: NOW - 2000,
      answeredAt: NOW,
      isMarked: true,
    }]);
    expect(mocks.addJournalEntry).not.toHaveBeenCalled();
  });

  test('Keeps the words of a request that has no link of its own: they are all that tells it apart', async () => {
    const { noteAnswered } = await load();

    noteAnswered(buildTask(1, ''), HINT, NOW);
    await drain();

    expect(mocks.markAnswered.mock.calls[0][0]).toEqual({
      author_link: AUTHOR_LINK, message_link: '', source_text: 'куплю 15 pro 256',
    });
    expect(getStored()[0].sourceText).toBe('куплю 15 pro 256');
  });

  test('Is written down before Telegram is asked for anything: a page closed now loses no mark', async () => {
    const { noteAnswered } = await load();
    mocks.markAnswered.mockReturnValue(new Promise(() => {}));

    noteAnswered(buildTask(), HINT, NOW);

    expect(getStored().map((request) => request.notificationId)).toEqual([1]);
    expect(getStored()[0].isMarked).toBeUndefined();
  });

  test('Is written down for the next start when the service has stopped while it was going', async () => {
    const { noteAnswered, stopMarks } = await load();
    stopMarks();

    noteAnswered(buildTask(), HINT, NOW);
    await drain();
    expect(mocks.markAnswered).not.toHaveBeenCalled();
    expect(getStored().map((request) => request.notificationId)).toEqual([1]);

    await load();
    expect(mocks.markAnswered).toHaveBeenCalledTimes(1);
    expect(getStored()[0].isMarked).toBe(true);
  });
});

describe('A mark that was not put', () => {
  test('Is tried again until the notification is there, and the journal is not told', async () => {
    const { noteAnswered, retryMarks } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'noMessage' });

    noteAnswered(buildTask(), HINT, NOW);
    await drain();
    retryMarks();
    await drain();
    expect(mocks.markAnswered).toHaveBeenCalledTimes(2);

    mocks.markAnswered.mockResolvedValue({ status: 'set' });
    retryMarks();
    await drain();
    expect(mocks.markAnswered).toHaveBeenCalledTimes(3);

    // Marked: nothing more to try
    retryMarks();
    await drain();
    expect(mocks.markAnswered).toHaveBeenCalledTimes(3);
    expect(mocks.addJournalEntry).not.toHaveBeenCalled();
  });

  test.each([
    ['a request that never left', 'NOT_SENT'],
    ['a request to wait', 'FLOOD_WAIT_17'],
    ['a lost connection', 'Disconnect'],
  ])('Is tried again after %s', async (_, error) => {
    const { noteAnswered, retryMarks } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'failed', error });

    noteAnswered(buildTask(), HINT, NOW);
    await drain();
    retryMarks();
    await drain();

    expect(mocks.markAnswered).toHaveBeenCalledTimes(2);
    expect(mocks.addJournalEntry).not.toHaveBeenCalled();
  });

  test('Is given up after five minutes, with one line in the journal', async () => {
    const { noteAnswered, retryMarks } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'noMessage' });

    noteAnswered(buildTask(), HINT, NOW);
    await drain();
    for (let i = 0; i < 4; i++) {
      vi.setSystemTime(Date.now() + MINUTE_MS);
      retryMarks();
      await drain();
    }
    expect(mocks.addJournalEntry).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + MINUTE_MS);
    retryMarks();
    await drain();
    expect(mocks.addJournalEntry).toHaveBeenCalledTimes(1);
    expect(mocks.addJournalEntry).toHaveBeenCalledWith(USER_ID, expect.objectContaining({
      type: 'mark', status: 'noMessage', notificationId: 1,
    }));

    vi.setSystemTime(Date.now() + MINUTE_MS);
    retryMarks();
    await drain();
    expect(mocks.markAnswered).toHaveBeenCalledTimes(6);
    expect(mocks.addJournalEntry).toHaveBeenCalledTimes(1);
  });

  test('Is given up at once when Telegram refuses it: the same request would be refused the same', async () => {
    const { noteAnswered, retryMarks } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'failed', error: 'REACTION_INVALID' });

    noteAnswered(buildTask(), HINT, NOW);
    await drain();
    retryMarks();
    await drain();

    expect(mocks.markAnswered).toHaveBeenCalledTimes(1);
    expect(mocks.addJournalEntry).toHaveBeenCalledTimes(1);
    expect(mocks.addJournalEntry).toHaveBeenCalledWith(USER_ID, expect.objectContaining({
      type: 'mark', status: 'failed', notificationId: 1, detail: 'REACTION_INVALID',
    }));
  });

  test('Is given up at once for a request without a link, whose notification cannot be told later', async () => {
    const { noteAnswered, retryMarks } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'noMessage' });

    noteAnswered(buildTask(1, ''), HINT, NOW);
    await drain();
    retryMarks();
    await drain();

    expect(mocks.markAnswered).toHaveBeenCalledTimes(1);
    expect(mocks.addJournalEntry).toHaveBeenCalledTimes(1);
  });

  test('Is tried again after a reload, by the page that is opened next', async () => {
    const { noteAnswered } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'failed', error: 'NOT_SENT' });
    noteAnswered(buildTask(), HINT, NOW - 3000);
    await drain();

    mocks.markAnswered.mockClear();
    mocks.markAnswered.mockResolvedValue({ status: 'set' });
    await load();

    expect(mocks.markAnswered).toHaveBeenCalledTimes(1);
    expect(mocks.markAnswered).toHaveBeenCalledWith(
      { author_link: AUTHOR_LINK, message_link: MESSAGE_LINK, source_text: '' },
      { botChatId: BOT_ID, botMessageId: 4821 },
      NOW - 3000,
    );
    expect(getStored()[0].isMarked).toBe(true);
  });

  test('The marks that wait are tried one after another', async () => {
    const { noteAnswered, retryMarks } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'noMessage' });
    noteAnswered(buildTask(1), HINT, NOW);
    noteAnswered(buildTask(2, OTHER_MESSAGE_LINK), HINT, NOW);
    await drain();

    mocks.markAnswered.mockClear();
    const first = defer<{ status: string }>();
    mocks.markAnswered.mockReturnValueOnce(first.promise);
    retryMarks();
    retryMarks();
    await drain();
    expect(getMarkedIds()).toEqual([MESSAGE_LINK]);

    first.resolve({ status: 'set' });
    await drain();
    expect(getMarkedIds()).toEqual([MESSAGE_LINK, OTHER_MESSAGE_LINK]);
  });
});

describe('A notification that comes after the answer', () => {
  test('Gets the mark as it comes, when it is about a request that has its answer', async () => {
    const { noteAnswered, handleMarkMessage } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'noMessage' });
    noteAnswered(buildTask(), {}, NOW);
    await drain();

    const message = buildBotMessage(4900);
    expect(handleMarkMessage(message)).toBe(true);
    await drain();

    expect(mocks.markMessage).toHaveBeenCalledTimes(1);
    expect(mocks.markMessage).toHaveBeenCalledWith(message);
    expect(getStored()[0].isMarked).toBe(true);
  });

  test('Gets it as well when the request is marked already: one request can have several', async () => {
    const { noteAnswered, handleMarkMessage } = await load();
    noteAnswered(buildTask(), HINT, NOW);
    await drain();

    expect(handleMarkMessage(buildBotMessage(4900))).toBe(true);
    await drain();

    expect(mocks.markMessage).toHaveBeenCalledTimes(1);
  });

  test('Gets none when it is about any other request', async () => {
    const { noteAnswered, handleMarkMessage } = await load();
    expect(handleMarkMessage(buildBotMessage(4899))).toBe(false);

    noteAnswered(buildTask(), HINT, NOW);
    // An answer to a request without a link marks nothing that comes later
    noteAnswered(buildTask(2, ''), HINT, NOW);
    await drain();

    expect(handleMarkMessage(buildBotMessage(4900, OTHER_MESSAGE_LINK))).toBe(false);
    expect(handleMarkMessage(buildBotMessage(4901, ''))).toBe(false);
    expect(mocks.markMessage).not.toHaveBeenCalled();
  });

  test('Gets none before the answer has gone, however long the request has waited', async () => {
    const { handleMarkMessage } = await load();

    expect(handleMarkMessage(buildBotMessage(4900))).toBe(false);
    expect(mocks.markMessage).not.toHaveBeenCalled();
  });

  test('Has its request looked at again when its own mark did not get through', async () => {
    const { noteAnswered, handleMarkMessage, retryMarks } = await load();
    noteAnswered(buildTask(), HINT, NOW);
    await drain();
    mocks.markMessage.mockResolvedValue({ status: 'failed', error: 'FLOOD_WAIT_9' });

    handleMarkMessage(buildBotMessage(4900));
    await drain();
    retryMarks();
    await drain();

    // The first time for the answer, the second for the notification that came later
    expect(mocks.markAnswered).toHaveBeenCalledTimes(2);
    expect(getStored()[0].isMarked).toBe(true);
  });

  test('Is forgotten half an hour after the answer, as is the request', async () => {
    const { noteAnswered, handleMarkMessage, retryMarks } = await load();
    noteAnswered(buildTask(), HINT, NOW);
    await drain();

    vi.setSystemTime(NOW + 30 * MINUTE_MS - 1);
    expect(handleMarkMessage(buildBotMessage(4900))).toBe(true);

    vi.setSystemTime(NOW + 30 * MINUTE_MS + 1);
    retryMarks();
    await drain();
    expect(handleMarkMessage(buildBotMessage(4901))).toBe(false);
    expect(getStored()).toEqual([]);
  });
});

describe('The list of the answered requests', () => {
  // As the answer stood, its mark would be tried for an hour and five minutes
  test('An answer noted before the clock of the device was set back is counted from the new time', async () => {
    const { noteAnswered, handleMarkMessage, retryMarks } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'noMessage' });
    noteAnswered(buildTask(), HINT, NOW);
    await drain();

    const setBack = NOW - 60 * MINUTE_MS;
    vi.setSystemTime(setBack);
    retryMarks();
    await drain();
    expect(getStored()[0].answeredAt).toBe(setBack);
    expect(mocks.addJournalEntry).not.toHaveBeenCalled();

    // Five minutes of tries from the new time, and not sixty-five
    vi.setSystemTime(setBack + 5 * MINUTE_MS);
    retryMarks();
    await drain();
    expect(mocks.addJournalEntry).toHaveBeenCalledTimes(1);
    expect(getStored()[0].isGivenUp).toBe(true);

    // And half an hour in the list
    vi.setSystemTime(setBack + 30 * MINUTE_MS + 1);
    retryMarks();
    await drain();
    expect(handleMarkMessage(buildBotMessage(4901))).toBe(false);
    expect(getStored()).toEqual([]);
  });

  // Two accounts of one browser each have a list of their own
  test('Is not another account\'s: that one marks nothing by it, and leaves it to its own', async () => {
    const { noteAnswered, stopMarks } = await load();
    mocks.markAnswered.mockResolvedValue({ status: 'noMessage' });
    noteAnswered(buildTask(), HINT, NOW);
    await drain();
    stopMarks();
    const kept = getStored();
    expect(kept).toHaveLength(1);

    mocks.markAnswered.mockClear();
    mocks.userId = '2000';
    const { handleMarkMessage } = await load();

    expect(mocks.markAnswered).not.toHaveBeenCalled();
    expect(handleMarkMessage(buildBotMessage(4900))).toBe(false);
    expect(localStorage.getItem('gb:answered:2000')).toBeNull();
    // A tab of the other account used to drop the list of this one
    expect(getStored()).toEqual(kept);
  });

  test('Holds the two hundred latest', async () => {
    const { noteAnswered } = await load();

    for (let id = 1; id <= 205; id++) {
      noteAnswered(buildTask(id, `https://t.me/c/1993415687/${id}`), HINT, NOW);
    }
    await drain();

    const ids = getStored().map((request) => request.notificationId);
    expect(ids.length).toBe(200);
    expect(ids[0]).toBe(6);
    expect(ids[199]).toBe(205);
  });

  test('Has one line for a request, however many times its answer is noted', async () => {
    const { noteAnswered } = await load();

    noteAnswered(buildTask(), HINT, NOW);
    noteAnswered(buildTask(), HINT, NOW);
    await drain();

    expect(getStored().length).toBe(1);
  });

  test('A mark that comes back after the service has stopped changes nothing', async () => {
    const { noteAnswered, stopMarks } = await load();
    const marking = defer<{ status: string }>();
    mocks.markAnswered.mockReturnValueOnce(marking.promise);
    noteAnswered(buildTask(), HINT, NOW);
    await drain();

    stopMarks();
    marking.resolve({ status: 'noMessage' });
    await drain();

    expect(mocks.addJournalEntry).not.toHaveBeenCalled();
    expect(getStored()[0].isMarked).toBeUndefined();
  });
});
