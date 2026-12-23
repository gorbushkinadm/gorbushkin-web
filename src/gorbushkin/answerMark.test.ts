import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbAutoreplyTask } from './types';
import {
  type ApiChat, type ApiMessage, ApiMessageEntityTypes, type ApiReaction,
} from '../api/types';

const mocks = vi.hoisted(() => ({
  BOT_ID: '555',
  SECOND_BOT_ID: '556',
  callApi: vi.fn(),
  state: undefined as any,
}));

vi.mock('../global', async (importOriginal) => ({
  ...await importOriginal<object>(),
  getGlobal: () => mocks.state,
  setGlobal: (global: unknown) => {
    mocks.state = global;
  },
}));
vi.mock('../api/gramjs', () => ({ callApi: mocks.callApi }));
vi.mock('./bots', () => ({
  selectIsGbBot: (_: unknown, userId: string) => userId === mocks.BOT_ID || userId === mocks.SECOND_BOT_ID,
}));

const {
  getIsTaskOfMessage, getLinkKey, getMessageLinkKey, markAnswered, markMessage, resetAnswerMarks,
} = await import('./answerMark');
const { getUserReactions } = await import('../global/helpers');

const SELLER_ID = '1000';
const BOT_CHAT: ApiChat = {
  id: mocks.BOT_ID, type: 'chatTypePrivate', title: 'Bot', accessHash: '5',
};
const SECOND_BOT_CHAT: ApiChat = {
  id: mocks.SECOND_BOT_ID, type: 'chatTypePrivate', title: 'Second bot', accessHash: '6',
};
const BUYER_CHAT: ApiChat = {
  id: '777', type: 'chatTypePrivate', title: 'Иван', accessHash: '7',
};

const WRITING_HAND = String.fromCodePoint(0x270D);
const VARIATION_SELECTOR = String.fromCodePoint(0xFE0F);
const MARK: ApiReaction = { type: 'emoji', emoticon: WRITING_HAND };
const LIKE: ApiReaction = { type: 'emoji', emoticon: String.fromCodePoint(0x1F44D) };
const FIRE: ApiReaction = { type: 'emoji', emoticon: String.fromCodePoint(0x1F525) };
const HEART: ApiReaction = { type: 'emoji', emoticon: String.fromCodePoint(0x2764) };

const AUTHOR_LINK = 'https://t.me/ivan_buyer';
const MESSAGE_LINK = 'https://t.me/c/1993415687/55';
const OTHER_MESSAGE_LINK = 'https://t.me/c/1993415687/56';
const SOURCE_TEXT = 'куплю срочно\n15 pro 256 blue';
const CLAIM_MESSAGE_ID = 4821;
const HINT = { botChatId: BOT_CHAT.id, botMessageId: CLAIM_MESSAGE_ID, authorUserId: '777' };
const CLAIMED_AT = 1764260000000;

function buildTask(overrides: Partial<GbAutoreplyTask> = {}): GbAutoreplyTask {
  return {
    notification_id: 1,
    author_link: AUTHOR_LINK,
    message_link: MESSAGE_LINK,
    text: '15 pro 256 - 79.000',
    source_text: SOURCE_TEXT,
    author_fingerprint: '',
    ...overrides,
  };
}

// A notification as the bot sends it: the request, the author and a link to the request in the text,
// the dialog links with a draft in the buttons
function buildNotification(id: number, {
  messageLink = MESSAGE_LINK, text = SOURCE_TEXT, authorLink = AUTHOR_LINK, ...overrides
}: Partial<ApiMessage> & { messageLink?: string; text?: string; authorLink?: string } = {}): ApiMessage {
  const fullText = `${text}\nИван · ➡️`;

  return {
    id,
    chatId: BOT_CHAT.id,
    isOutgoing: false,
    date: 1764260000,
    content: {
      text: {
        text: fullText,
        entities: messageLink ? [{
          type: ApiMessageEntityTypes.TextUrl, offset: fullText.length - 2, length: 2, url: messageLink,
        }] : [],
      },
    },
    inlineButtons: [[
      { text: 'ЧС', action: { type: 'callback', data: 'black_list:abc' } },
      { text: 'ЛС', action: { type: 'url', url: `${authorLink}?text=%E2%80%8B` } },
      { text: 'Копи в ЛС', action: { type: 'url', url: `${authorLink}?text=15%20pro%20256%20-%2079.000` } },
    ]],
    ...overrides,
  };
}

function withOwnReactions(message: ApiMessage, ...reactions: ApiReaction[]): ApiMessage {
  return {
    ...message,
    reactions: { results: reactions.map((reaction, i) => ({ reaction, count: 1, chosenOrder: i })) },
  };
}

function setState({
  messages = [], isPremium = false, availableReactions,
}: {
  messages?: ApiMessage[];
  isPremium?: boolean;
  availableReactions?: { reaction: ApiReaction; title: string }[];
} = {}) {
  const byChatId: Record<string, { byId: Record<number, ApiMessage> }> = {};
  messages.forEach((message) => {
    byChatId[message.chatId] ||= { byId: {} };
    byChatId[message.chatId].byId[message.id] = message;
  });

  mocks.state = {
    currentUserId: SELLER_ID,
    appConfig: { limits: {} },
    users: { byId: { [SELLER_ID]: { id: SELLER_ID, isPremium } } },
    chats: {
      byId: { [BOT_CHAT.id]: BOT_CHAT, [SECOND_BOT_CHAT.id]: SECOND_BOT_CHAT, [BUYER_CHAT.id]: BUYER_CHAT },
      fullInfoById: {},
    },
    messages: { byChatId },
    reactions: { availableReactions },
  };
}

function mockApi(methods: Record<string, (...args: any[]) => unknown> = {}) {
  mocks.callApi.mockImplementation((name: string, ...args: unknown[]) => {
    const method = methods[name] || (name === 'sendReaction' ? () => true : undefined);
    if (!method) throw new Error(`Unexpected call of ${name}`);

    return Promise.resolve().then(() => method(...args));
  });
}

function getCalls(name: string) {
  return mocks.callApi.mock.calls.filter(([method]) => method === name).map(([, args]) => args);
}

function selectOwnReactions(chatId: string, messageId: number) {
  return getUserReactions(mocks.state.messages.byChatId[chatId].byId[messageId]);
}

beforeEach(() => {
  vi.clearAllMocks();
  resetAnswerMarks();
  setState();
  mockApi();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Key of a link', () => {
  // The cases of `TestTelegramLinkKey` of the server: the two sides have to agree
  test.each([
    ['https://t.me/Seller', 't.me/seller'],
    ['https://t.me/seller?text=%E2%80%8B', 't.me/seller'],
    ['t.me/seller', 't.me/seller'],
    ['http://telegram.me/seller/', 't.me/seller'],
    ['https://t.me/c/1993415687/55', 't.me/1993415687/55'],
    ['https://t.me/1993415687/55', 't.me/1993415687/55'],
    ['https://t.me/gorbushka_chat/55', 't.me/gorbushka_chat/55'],
    ['https://tg.example.org/c/1993415687/55?x=1', 'tg.example.org/1993415687/55'],
    ['tg://user?id=777', ''],
    ['', ''],
    ['https://t.me/', ''],
    ['https://example.com/seller', 'example.com/seller'],
    ['  https://www.t.me/Gorbushka_Chat/55/  ', 't.me/gorbushka_chat/55'],
    ['https://telegram.dog/c/1993415687/55', 't.me/1993415687/55'],
  ])('%s', (link, key) => {
    expect(getLinkKey(link)).toBe(key);
  });

  test('Only a link to a message is a message key', () => {
    expect(getMessageLinkKey('https://t.me/seller')).toBe('');
    expect(getMessageLinkKey('https://t.me/c/1993415687/55')).toBe('t.me/1993415687/55');
    expect(getMessageLinkKey('https://t.me/gorbushka_chat/55')).toBe('t.me/gorbushka_chat/55');
  });
});

describe('Whether a notification is the one of the task', () => {
  test.each([
    'https://t.me/c/1993415687/55',
    'http://t.me/c/1993415687/55/',
    'https://telegram.me/c/1993415687/55?single',
    'https://t.me/1993415687/55',
  ])('Yes when it links to the request of the task, spelled as %s', (messageLink) => {
    expect(getIsTaskOfMessage(buildTask(), buildNotification(1, { messageLink }))).toBe(true);
  });

  test('No when it links to another request, even of the same author with the same text', () => {
    expect(getIsTaskOfMessage(buildTask(), buildNotification(1, { messageLink: OTHER_MESSAGE_LINK }))).toBe(false);
  });

  test('No when it has no link to a request at all', () => {
    expect(getIsTaskOfMessage(buildTask(), buildNotification(1, { messageLink: '' }))).toBe(false);
  });

  test('Takes a link to the request from a button as well', () => {
    const message = buildNotification(1, {
      messageLink: '',
      inlineButtons: [[{ text: '➡️', action: { type: 'url', url: MESSAGE_LINK } }]],
    });

    expect(getIsTaskOfMessage(buildTask(), message)).toBe(true);
  });

  describe('A request without a link of its own', () => {
    const task = buildTask({ message_link: '' });

    test('Yes when the notification names the author and shows the text of the request', () => {
      expect(getIsTaskOfMessage(task, buildNotification(1, { messageLink: '' }))).toBe(true);
    });

    test('Compares the text whatever its line breaks and spaces are', () => {
      const message = buildNotification(1, { messageLink: '', text: 'куплю срочно \r\n 15 pro  256 blue  ' });

      expect(getIsTaskOfMessage(task, message)).toBe(true);
    });

    test('No for another request of the same author', () => {
      const message = buildNotification(1, { messageLink: '', text: 'куплю 16 pro max 512' });

      expect(getIsTaskOfMessage(task, message)).toBe(false);
    });

    test('No for the same text of another author', () => {
      const message = buildNotification(1, { messageLink: '', authorLink: 'https://t.me/petr_buyer' });

      expect(getIsTaskOfMessage(task, message)).toBe(false);
    });

    test('No when the task carries no text to compare', () => {
      const message = buildNotification(1, { messageLink: '' });

      expect(getIsTaskOfMessage(buildTask({ message_link: '', source_text: ' ' }), message)).toBe(false);
    });

    test('No when the task names no author either', () => {
      const message = buildNotification(1, { messageLink: '' });

      expect(getIsTaskOfMessage(buildTask({ message_link: '', author_link: '' }), message)).toBe(false);
    });
  });
});

describe('Mark on the message of the claim', () => {
  test('Puts the writing hand on that very message and shows it at once', async () => {
    setState({ messages: [buildNotification(CLAIM_MESSAGE_ID), buildNotification(4820, { messageLink: '' })] });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'set' });

    expect(mocks.callApi).toHaveBeenCalledTimes(1);
    expect(mocks.callApi).toHaveBeenCalledWith('sendReaction', {
      chat: BOT_CHAT, messageId: CLAIM_MESSAGE_ID, reactions: [MARK],
    });
    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([MARK]);
    expect(selectOwnReactions(BOT_CHAT.id, 4820)).toEqual([]);
  });

  test('Spells the reaction the way the list of Telegram does', async () => {
    const spelled: ApiReaction = { type: 'emoji', emoticon: WRITING_HAND + VARIATION_SELECTOR };
    setState({
      messages: [buildNotification(CLAIM_MESSAGE_ID)],
      availableReactions: [{ reaction: LIKE, title: 'Like' }, { reaction: spelled, title: 'Writing hand' }],
    });

    await markAnswered(buildTask(), HINT, CLAIMED_AT);

    expect(getCalls('sendReaction')).toEqual([{ chat: BOT_CHAT, messageId: CLAIM_MESSAGE_ID, reactions: [spelled] }]);
  });

  test('Leaves the mark that is already there and asks Telegram for nothing', async () => {
    setState({ messages: [withOwnReactions(buildNotification(CLAIM_MESSAGE_ID), MARK)] });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'kept' });
    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([MARK]);
  });

  test('Does not draw the mark a second time over the answer of Telegram', async () => {
    const message = buildNotification(CLAIM_MESSAGE_ID);
    setState({ messages: [message] });
    mockApi({
      sendReaction: () => {
        // The answer of Telegram has reached the state before the request returned
        mocks.state.messages.byChatId[BOT_CHAT.id].byId[CLAIM_MESSAGE_ID] = withOwnReactions(message, MARK);
        return true;
      },
    });
    const stateAfterAnswer = mocks.state;

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'set' });
    expect(mocks.state).toBe(stateAfterAnswer);
  });

  test('Replaces the reaction the seller has put when the account may keep one', async () => {
    setState({ messages: [withOwnReactions(buildNotification(CLAIM_MESSAGE_ID), LIKE)] });

    await markAnswered(buildTask(), HINT, CLAIMED_AT);

    expect(getCalls('sendReaction')[0].reactions).toEqual([MARK]);
    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([MARK]);
  });

  test('Keeps the reactions of the seller next to the mark as far as Premium lets', async () => {
    setState({ isPremium: true, messages: [withOwnReactions(buildNotification(CLAIM_MESSAGE_ID), LIKE)] });

    await markAnswered(buildTask(), HINT, CLAIMED_AT);

    expect(getCalls('sendReaction')[0].reactions).toEqual([LIKE, MARK]);
    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([LIKE, MARK]);
  });

  test('Pushes out the oldest reaction of the seller when Premium has no room left', async () => {
    setState({
      isPremium: true,
      messages: [withOwnReactions(buildNotification(CLAIM_MESSAGE_ID), LIKE, FIRE, HEART)],
    });

    await markAnswered(buildTask(), HINT, CLAIMED_AT);

    expect(getCalls('sendReaction')[0].reactions).toEqual([FIRE, HEART, MARK]);
  });

  test('Tells what Telegram has answered when it refuses, and draws nothing', async () => {
    setState({ messages: [buildNotification(CLAIM_MESSAGE_ID)] });
    mockApi({
      sendReaction: () => {
        throw new Error('REACTION_INVALID');
      },
    });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'failed', error: 'REACTION_INVALID' });
    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([]);
  });

  test('Counts a request that never left as a mark that was not put', async () => {
    setState({ messages: [buildNotification(CLAIM_MESSAGE_ID)] });
    mockApi({ sendReaction: () => undefined });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'failed', error: 'NOT_SENT' });
    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([]);
  });

  test('Marks a request without a link of its own by the author and the text', async () => {
    setState({ messages: [buildNotification(CLAIM_MESSAGE_ID, { messageLink: '' })] });

    expect(await markAnswered(buildTask({ message_link: '' }), HINT, CLAIMED_AT)).toEqual({ status: 'set' });
    expect(getCalls('sendReaction')).toEqual([{ chat: BOT_CHAT, messageId: CLAIM_MESSAGE_ID, reactions: [MARK] }]);
  });

  test('Takes the word of Telegram that the message bears these reactions already', async () => {
    setState({ messages: [buildNotification(CLAIM_MESSAGE_ID)] });
    mockApi({
      sendReaction: () => {
        throw new Error('MESSAGE_NOT_MODIFIED');
      },
    });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'kept' });
  });
});

describe('Several notifications of one request', () => {
  // Two searches of the seller have found the same message of a buyer, and each has sent its notification
  test('Marks them all, the one of the claim first, in the chats of every bot', async () => {
    setState({
      messages: [
        buildNotification(4817, { chatId: SECOND_BOT_CHAT.id }),
        buildNotification(4819),
        buildNotification(CLAIM_MESSAGE_ID),
        buildNotification(4822, { messageLink: OTHER_MESSAGE_LINK }),
      ],
    });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'set' });

    expect(getCalls('sendReaction').map(({ chat, messageId }) => [chat.id, messageId])).toEqual([
      [BOT_CHAT.id, CLAIM_MESSAGE_ID], [BOT_CHAT.id, 4819], [SECOND_BOT_CHAT.id, 4817],
    ]);
    // A notification of another request of the same author stays as it is
    expect(selectOwnReactions(BOT_CHAT.id, 4822)).toEqual([]);
  });

  test('Marks only the message of the claim for a request without a link of its own', async () => {
    setState({
      messages: [
        buildNotification(4819, { messageLink: '' }),
        buildNotification(CLAIM_MESSAGE_ID, { messageLink: '' }),
      ],
    });

    expect(await markAnswered(buildTask({ message_link: '' }), HINT, CLAIMED_AT)).toEqual({ status: 'set' });

    // The other one may be about another request that reads the same
    expect(getCalls('sendReaction').map(({ messageId }) => messageId)).toEqual([CLAIM_MESSAGE_ID]);
  });

  test('Puts the mark where it is missing and leaves the one that is there', async () => {
    setState({
      messages: [withOwnReactions(buildNotification(4819), MARK), buildNotification(CLAIM_MESSAGE_ID)],
    });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'set' });
    expect(getCalls('sendReaction').map(({ messageId }) => messageId)).toEqual([CLAIM_MESSAGE_ID]);

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'kept' });
    expect(getCalls('sendReaction').length).toBe(1);
  });

  test('Tells of the mark that could not be put, and puts the rest all the same', async () => {
    setState({ messages: [buildNotification(4819), buildNotification(CLAIM_MESSAGE_ID)] });
    mockApi({
      sendReaction: ({ messageId }: { messageId: number }) => {
        if (messageId === CLAIM_MESSAGE_ID) throw new Error('FLOOD_WAIT_7');

        return true;
      },
    });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'failed', error: 'FLOOD_WAIT_7' });

    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([]);
    expect(selectOwnReactions(BOT_CHAT.id, 4819)).toEqual([MARK]);
  });
});

describe('A notification that is known to be about an answered request', () => {
  test('Gets the mark', async () => {
    const message = buildNotification(4900);
    setState({ messages: [message] });

    expect(await markMessage(message)).toEqual({ status: 'set' });

    expect(getCalls('sendReaction')).toEqual([{ chat: BOT_CHAT, messageId: 4900, reactions: [MARK] }]);
    expect(selectOwnReactions(BOT_CHAT.id, 4900)).toEqual([MARK]);
  });

  test('Is looked at as the app has it now, with the reactions put since it came', async () => {
    const message = buildNotification(4900);
    setState({ messages: [withOwnReactions(message, MARK)] });

    expect(await markMessage(message)).toEqual({ status: 'kept' });
    expect(getCalls('sendReaction')).toEqual([]);
  });

  test('Gets none in a chat the app does not know', async () => {
    expect(await markMessage(buildNotification(4900, { chatId: '999' }))).toEqual({ status: 'noMessage' });
    expect(getCalls('sendReaction')).toEqual([]);
  });

  test('Never throws', async () => {
    const message = buildNotification(4900);
    setState({ messages: [message] });
    mockApi({
      sendReaction: () => {
        throw new Error('REACTION_INVALID');
      },
    });

    expect(await markMessage(message)).toEqual({ status: 'failed', error: 'REACTION_INVALID' });
  });
});

describe('The claim came from a notification of another request', () => {
  test('Marks the notification of the task instead, when the state has it', async () => {
    setState({
      messages: [
        buildNotification(4819, { messageLink: 'https://t.me/c/1993415687/54' }),
        buildNotification(4820),
        buildNotification(CLAIM_MESSAGE_ID, { messageLink: OTHER_MESSAGE_LINK }),
      ],
    });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'set' });

    expect(getCalls('sendReaction')).toEqual([{ chat: BOT_CHAT, messageId: 4820, reactions: [MARK] }]);
    expect(getCalls('fetchMessages')).toEqual([]);
    expect(selectOwnReactions(BOT_CHAT.id, 4820)).toEqual([MARK]);
    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([]);
  });

  test('Marks every notification about the same request, the latest first', async () => {
    setState({
      messages: [
        buildNotification(4818),
        buildNotification(4820),
        buildNotification(CLAIM_MESSAGE_ID, { messageLink: OTHER_MESSAGE_LINK }),
      ],
    });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'set' });

    expect(getCalls('sendReaction').map(({ messageId }) => messageId)).toEqual([4820, 4818]);
    expect(selectOwnReactions(BOT_CHAT.id, CLAIM_MESSAGE_ID)).toEqual([]);
  });

  test('Never takes a message the seller has written to the bot', async () => {
    setState({
      messages: [
        buildNotification(4820, { isOutgoing: true }),
        buildNotification(CLAIM_MESSAGE_ID, { messageLink: OTHER_MESSAGE_LINK }),
      ],
    });
    mockApi({ fetchMessages: () => ({ messages: [buildNotification(4820, { isOutgoing: true })] }) });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'noMessage' });
    expect(getCalls('sendReaction')).toEqual([]);
  });

  test('Looks through the latest messages of the bot in Telegram when the state has none', async () => {
    setState({ messages: [buildNotification(CLAIM_MESSAGE_ID, { messageLink: OTHER_MESSAGE_LINK })] });
    mockApi({
      fetchMessages: ({ chat }: { chat: ApiChat }) => ({
        messages: chat.id === BOT_CHAT.id ? [
          buildNotification(CLAIM_MESSAGE_ID, { messageLink: OTHER_MESSAGE_LINK }),
          buildNotification(4700),
        ] : [],
      }),
    });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'set' });

    expect(getCalls('fetchMessages')).toEqual([{ chat: BOT_CHAT, threadId: -1, limit: 100 }]);
    expect(getCalls('sendReaction')).toEqual([{ chat: BOT_CHAT, messageId: 4700, reactions: [MARK] }]);
  });

  test('Puts no mark when the notification of the task is nowhere', async () => {
    setState({ messages: [buildNotification(CLAIM_MESSAGE_ID, { messageLink: OTHER_MESSAGE_LINK })] });
    mockApi({ fetchMessages: () => ({ messages: [] }) });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'noMessage' });
    expect(getCalls('sendReaction')).toEqual([]);
  });

  test('Puts no mark when Telegram does not give the messages of the bot', async () => {
    setState({ messages: [buildNotification(CLAIM_MESSAGE_ID, { messageLink: OTHER_MESSAGE_LINK })] });
    mockApi({ fetchMessages: () => undefined });

    expect(await markAnswered(buildTask(), HINT, CLAIMED_AT)).toEqual({ status: 'noMessage' });
    expect(getCalls('sendReaction')).toEqual([]);
  });

  test('Looks nowhere else for a request without a link of its own', async () => {
    setState({
      messages: [
        // The same author with the same text: nothing tells which of the two the task is about
        buildNotification(4820, { messageLink: '' }),
        buildNotification(CLAIM_MESSAGE_ID, { messageLink: '', text: 'куплю 16 pro max 512' }),
      ],
    });

    expect(await markAnswered(buildTask({ message_link: '' }), HINT, CLAIMED_AT)).toEqual({ status: 'noMessage' });
    expect(mocks.callApi).not.toHaveBeenCalled();
  });
});

describe('Answer of a manual check, which no message has claimed', () => {
  test('Finds the notification among the messages of the bots in the state', async () => {
    setState({ messages: [buildNotification(4820, { chatId: SECOND_BOT_CHAT.id }), buildNotification(4700, {
      chatId: BUYER_CHAT.id,
    })] });

    expect(await markAnswered(buildTask(), {}, CLAIMED_AT)).toEqual({ status: 'set' });
    expect(getCalls('sendReaction')).toEqual([{ chat: SECOND_BOT_CHAT, messageId: 4820, reactions: [MARK] }]);
  });

  test('Never marks a message of a chat that is not a bot of the service', async () => {
    setState({ messages: [buildNotification(4700, { chatId: BUYER_CHAT.id })] });
    mockApi({ fetchMessages: () => ({ messages: [] }) });

    expect(await markAnswered(buildTask(), {}, CLAIMED_AT)).toEqual({ status: 'noMessage' });
    expect(getCalls('fetchMessages').map(({ chat }) => chat.id)).toEqual([BOT_CHAT.id, SECOND_BOT_CHAT.id]);
    expect(getCalls('sendReaction')).toEqual([]);
  });

  test('Reads the messages of a bot once for all the tasks of one check', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(CLAIMED_AT + 1000);
    mockApi({
      fetchMessages: ({ chat }: { chat: ApiChat }) => ({
        messages: chat.id === BOT_CHAT.id ? [buildNotification(4701, { messageLink: OTHER_MESSAGE_LINK }),
          buildNotification(4700)] : [],
      }),
    });

    expect(await markAnswered(buildTask(), {}, CLAIMED_AT)).toEqual({ status: 'set' });
    vi.setSystemTime(CLAIMED_AT + 60000);
    expect(await markAnswered(buildTask({ notification_id: 2, message_link: OTHER_MESSAGE_LINK }), {}, CLAIMED_AT))
      .toEqual({ status: 'set' });

    expect(getCalls('fetchMessages').length).toBe(1);
    expect(getCalls('sendReaction').map(({ messageId }) => messageId)).toEqual([4700, 4701]);

    // A task claimed long after that reading may be about a newer notification
    vi.setSystemTime(CLAIMED_AT + 180000);
    await markAnswered(buildTask({ notification_id: 3 }), {}, CLAIMED_AT + 120000);
    expect(getCalls('fetchMessages').length).toBe(2);
  });

  test('Reads them once for the answers that go one after another', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(CLAIMED_AT + 1000);
    mockApi({
      fetchMessages: ({ chat }: { chat: ApiChat }) => ({
        messages: chat.id === BOT_CHAT.id ? [buildNotification(4701, { messageLink: OTHER_MESSAGE_LINK }),
          buildNotification(4700)] : [],
      }),
    });

    expect(await markAnswered(buildTask(), {}, CLAIMED_AT)).toEqual({ status: 'set' });
    // The next answer is taken seconds later, and its notification is as old as the first one
    vi.setSystemTime(CLAIMED_AT + 6000);
    expect(await markAnswered(
      buildTask({ notification_id: 2, message_link: OTHER_MESSAGE_LINK }), {}, CLAIMED_AT + 5000,
    )).toEqual({ status: 'set' });

    expect(getCalls('fetchMessages').length).toBe(1);
  });

  // The reading would look newer than every claim made in the hours the clock was moved by, and the
  // notifications that came in them would be looked for in it in vain
  test('Reads them again when the clock of the device has been set back since the reading', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(CLAIMED_AT + 1000);
    const messages = [buildNotification(4700)];
    mockApi({
      fetchMessages: ({ chat }: { chat: ApiChat }) => ({ messages: chat.id === BOT_CHAT.id ? messages : [] }),
    });
    expect(await markAnswered(buildTask(), {}, CLAIMED_AT)).toEqual({ status: 'set' });

    const hourBefore = CLAIMED_AT - 60 * 60 * 1000;
    vi.setSystemTime(hourBefore + 2000);
    messages.unshift(buildNotification(4701, { messageLink: OTHER_MESSAGE_LINK }));

    expect(await markAnswered(
      buildTask({ notification_id: 2, message_link: OTHER_MESSAGE_LINK }), {}, hourBefore + 1000,
    )).toEqual({ status: 'set' });
    expect(getCalls('fetchMessages').length).toBe(2);
  });

  test('Draws nothing for a message the state does not hold, the reaction is in Telegram all the same', async () => {
    mockApi({ fetchMessages: () => ({ messages: [buildNotification(4700)] }) });
    const stateBefore = mocks.state;

    expect(await markAnswered(buildTask(), {}, CLAIMED_AT)).toEqual({ status: 'set' });
    expect(mocks.state).toBe(stateBefore);
  });
});
