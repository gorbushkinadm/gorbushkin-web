import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { ApiChat, ApiMessage, ApiUser } from '../api/types';
import type { GbAutoreplyTask } from './types';

const mocks = vi.hoisted(() => ({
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
vi.mock('./log', () => ({ logGb: () => {} }));

const { findBuyer, findNamedUser, resetBuyerSearch } = await import('./resolve');
const { computeAuthorFingerprint } = await import('./fingerprint');

const BOT_CHAT: ApiChat = {
  id: '555', type: 'chatTypePrivate', title: 'Bot', accessHash: '5',
};
const GROUP: ApiChat = {
  id: '-1001993415687', type: 'chatTypeSuperGroup', title: 'Горбушка PRO', accessHash: '9',
};
const PUBLIC_GROUP: ApiChat = {
  id: '-1001629054363',
  type: 'chatTypeSuperGroup',
  title: 'Gorbushka chat',
  accessHash: '8',
  usernames: [{ username: 'gorbushka_chat', isActive: true }],
};
const USER: ApiUser = {
  id: '777',
  isMin: false,
  type: 'userTypeRegular',
  phoneNumber: '',
  accessHash: '7',
  usernames: [{ username: 'Ivan_Buyer', isActive: true }],
};
const USER_CHAT: ApiChat = {
  id: '777', type: 'chatTypePrivate', title: 'Иван', accessHash: '7',
};
const BUYER = { user: USER, chat: USER_CHAT };
const HINT = { botChatId: BOT_CHAT.id, botMessageId: 4821, authorUserId: USER.id };
const SOURCE_TEXT = 'куплю срочно\n15 pro 256 blue';

function buildTask(overrides: Partial<GbAutoreplyTask> = {}): GbAutoreplyTask {
  return {
    notification_id: 1,
    author_link: '',
    message_link: '',
    text: '15 pro 256 - 79.000',
    source_text: SOURCE_TEXT,
    author_fingerprint: '',
    ...overrides,
  };
}

function setState({
  users = [], chats = [], listedChatIds = [],
}: {
  users?: ApiUser[];
  chats?: ApiChat[];
  listedChatIds?: string[];
}) {
  mocks.state = {
    users: { byId: Object.fromEntries(users.map((user) => [user.id, user])) },
    chats: {
      byId: Object.fromEntries(chats.map((chat) => [chat.id, chat])),
      listIds: { active: listedChatIds },
    },
  };
}

function mockApi(methods: Record<string, (...args: any[]) => unknown>) {
  mocks.callApi.mockImplementation((name: string, ...args: unknown[]) => {
    if (!methods[name]) throw new Error(`Unexpected call of ${name}`);

    return Promise.resolve().then(() => methods[name](...args));
  });
}

function getCalls() {
  return mocks.callApi.mock.calls.map(([name]) => name as string);
}

beforeEach(() => {
  vi.clearAllMocks();
  resetBuyerSearch();
  setState({ chats: [BOT_CHAT] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('By the author id from the message of the bot', () => {
  test('Takes a user the account already knows in full without asking Telegram', async () => {
    setState({ users: [USER], chats: [BOT_CHAT, USER_CHAT] });

    expect(await findBuyer(buildTask(), HINT)).toEqual({ buyer: BUYER });
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('Asks for the full key of a user seen only in the message, and keeps the answer in the state', async () => {
    setState({ users: [{ ...USER, isMin: true }], chats: [BOT_CHAT] });
    mockApi({ fetchGbUserFromMessage: () => BUYER });

    expect(await findBuyer(buildTask(), HINT)).toEqual({ buyer: BUYER });
    expect(mocks.callApi).toHaveBeenCalledWith('fetchGbUserFromMessage', {
      chat: BOT_CHAT, messageId: 4821, userId: USER.id,
    });
    expect(mocks.state.users.byId[USER.id].isMin).toBe(false);
    expect(mocks.state.chats.byId[USER.id]).toEqual(USER_CHAT);
  });

  test('Goes on to the links when the message of the bot names nobody', async () => {
    mockApi({ fetchGbPeerByUsername: () => ({ chat: USER_CHAT, user: USER }) });

    const search = await findBuyer(buildTask({ author_link: 'https://t.me/ivan_buyer' }), {
      botChatId: BOT_CHAT.id, botMessageId: 4821,
    });

    expect(search).toEqual({ buyer: BUYER });
    expect(getCalls()).toEqual(['fetchGbPeerByUsername']);
  });
});

describe('By the username', () => {
  test('Finds a known user by the username of the link, whatever its case and query', async () => {
    setState({ users: [USER], chats: [USER_CHAT] });

    expect(await findBuyer(buildTask({ author_link: 'https://t.me/ivan_buyer?text=%E2%80%8B' }), {}))
      .toEqual({ buyer: BUYER });
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('Asks Telegram about an unknown username', async () => {
    mockApi({ fetchGbPeerByUsername: () => ({ chat: USER_CHAT, user: USER }) });

    expect(await findBuyer(buildTask({ author_link: 'https://t.me/ivan_buyer' }), {})).toEqual({ buyer: BUYER });
    expect(mocks.callApi).toHaveBeenCalledWith('fetchGbPeerByUsername', 'ivan_buyer');
  });

  test('Does not take a group or a channel for the buyer, and asks about its username once', async () => {
    mockApi({ fetchGbPeerByUsername: () => ({ chat: PUBLIC_GROUP, user: undefined }) });
    const task = buildTask({ author_link: 'https://t.me/gorbushka_chat' });

    expect(await findBuyer(task, {})).toBeUndefined();
    expect(await findBuyer(task, {})).toBeUndefined();
    expect(getCalls()).toEqual(['fetchGbPeerByUsername']);
  });
});

describe('By the link to the message', () => {
  const MESSAGE_LINK = 'https://t.me/c/1993415687/55';

  test('Asks who wrote a message of a chat the account is in', async () => {
    setState({ chats: [GROUP], listedChatIds: [GROUP.id] });
    mockApi({ fetchGbMessageSender: () => BUYER });

    expect(await findBuyer(buildTask({ message_link: MESSAGE_LINK }), {})).toEqual({ buyer: BUYER });
    expect(mocks.callApi).toHaveBeenCalledWith('fetchGbMessageSender', { chat: GROUP, messageId: 55 });
  });

  test('Takes the author link when it is the link to the message', async () => {
    setState({ chats: [GROUP], listedChatIds: [GROUP.id] });
    mockApi({ fetchGbMessageSender: () => BUYER });

    expect(await findBuyer(buildTask({ author_link: MESSAGE_LINK }), {})).toEqual({ buyer: BUYER });
  });

  test('Leaves alone a chat without a username that the account is not in', async () => {
    setState({ chats: [GROUP] });

    expect(await findBuyer(buildTask({ message_link: MESSAGE_LINK }), {})).toBeUndefined();
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('Opens a public chat by its username', async () => {
    mockApi({
      fetchGbPeerByUsername: () => ({ chat: PUBLIC_GROUP, user: undefined }),
      fetchGbMessageSender: () => BUYER,
    });

    const task = buildTask({ message_link: 'https://t.me/gorbushka_chat/55' });

    expect(await findBuyer(task, {})).toEqual({ buyer: BUYER });
    expect(mocks.callApi).toHaveBeenLastCalledWith('fetchGbMessageSender', { chat: PUBLIC_GROUP, messageId: 55 });
  });

  test('Asks about the username of a public chat once and keeps the chat for the next tasks', async () => {
    mockApi({
      fetchGbPeerByUsername: () => ({ chat: PUBLIC_GROUP, user: undefined }),
      fetchGbMessageSender: () => BUYER,
    });

    await findBuyer(buildTask({ message_link: 'https://t.me/gorbushka_chat/55' }), {});
    expect(mocks.state.chats.byId[PUBLIC_GROUP.id]).toEqual(PUBLIC_GROUP);

    await findBuyer(buildTask({ message_link: 'https://t.me/Gorbushka_Chat/56' }), {});

    expect(getCalls()).toEqual(['fetchGbPeerByUsername', 'fetchGbMessageSender', 'fetchGbMessageSender']);
    expect(mocks.callApi).toHaveBeenLastCalledWith('fetchGbMessageSender', { chat: PUBLIC_GROUP, messageId: 56 });
  });

  test('Does not look for the message in the private chat of a user with that username', async () => {
    setState({ chats: [{ ...USER_CHAT, usernames: USER.usernames }] });

    expect(await findBuyer(buildTask({ message_link: 'https://t.me/ivan_buyer/55' }), {})).toBeUndefined();
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('Remembers that the username of a link has turned out to be a user\'s', async () => {
    mockApi({ fetchGbPeerByUsername: () => ({ chat: { ...USER_CHAT, usernames: USER.usernames }, user: USER }) });
    const task = buildTask({ message_link: 'https://t.me/ivan_buyer/55' });

    expect(await findBuyer(task, {})).toBeUndefined();
    expect(await findBuyer(task, {})).toBeUndefined();
    expect(getCalls()).toEqual(['fetchGbPeerByUsername']);
  });

  test('Finds nobody behind a post without a user', async () => {
    setState({ chats: [GROUP], listedChatIds: [GROUP.id] });
    mockApi({ fetchGbMessageSender: () => undefined });

    expect(await findBuyer(buildTask({ message_link: MESSAGE_LINK }), {})).toBeUndefined();
  });
});

describe('By the text', () => {
  const MESSAGE_LINK = 'https://t.me/c/1111111111/5';

  function buildFoundMessage(id: number, senderId: string, text = 'куплю срочно 15  pro 256 blue '): ApiMessage {
    return {
      id, chatId: GROUP.id, senderId, isOutgoing: false, date: 1764260000, content: { text: { text } },
    };
  }

  async function buildSearchTask(senderId = USER.id) {
    return buildTask({
      message_link: MESSAGE_LINK,
      author_fingerprint: await computeAuthorFingerprint(MESSAGE_LINK, senderId),
    });
  }

  test('Takes the sender of the same text when the fingerprint is theirs', async () => {
    mockApi({
      searchGbMessages: () => ({
        messages: [
          buildFoundMessage(10, '888'),
          buildFoundMessage(11, USER.id, 'куплю 15 pro 256 blue'),
          buildFoundMessage(12, GROUP.id),
          buildFoundMessage(13, USER.id),
        ],
        users: [],
        chats: [GROUP],
      }),
      fetchGbUserFromMessage: () => BUYER,
    });

    expect(await findBuyer(await buildSearchTask(), {})).toEqual({ buyer: BUYER });
    expect(mocks.callApi).toHaveBeenCalledWith('searchGbMessages', { query: '15 pro 256 blue', limit: 20 });
    expect(mocks.callApi).toHaveBeenLastCalledWith('fetchGbUserFromMessage', {
      chat: GROUP, messageId: 13, userId: USER.id,
    });
  });

  test('Finds nobody when the same text is only somebody else\'s', async () => {
    mockApi({
      searchGbMessages: () => ({ messages: [buildFoundMessage(10, '888')], users: [], chats: [GROUP] }),
    });

    expect(await findBuyer(await buildSearchTask(), {})).toBeUndefined();
    expect(getCalls()).toEqual(['searchGbMessages']);
  });

  test('Does not search without a fingerprint or without a text', async () => {
    expect(await findBuyer(buildTask({ message_link: MESSAGE_LINK }), {})).toBeUndefined();
    expect(await findBuyer({ ...await buildSearchTask(), source_text: '' }, {})).toBeUndefined();
    expect(mocks.callApi).not.toHaveBeenCalled();
  });
});

describe('Author fingerprint', () => {
  const MESSAGE_LINK = 'https://t.me/c/1993415687/55';
  const STRANGER: ApiUser = { ...USER, id: '888', usernames: [{ username: 'stranger', isActive: true }] };
  const STRANGER_CHAT: ApiChat = { ...USER_CHAT, id: '888', title: 'Чужой' };
  const STRANGER_HINT = { ...HINT, authorUserId: STRANGER.id };

  async function buildSignedTask(overrides: Partial<GbAutoreplyTask> = {}) {
    return buildTask({
      message_link: MESSAGE_LINK,
      author_fingerprint: await computeAuthorFingerprint(MESSAGE_LINK, USER.id),
      ...overrides,
    });
  }

  test('Takes a buyer whose fingerprint is the author\'s', async () => {
    setState({ users: [USER], chats: [BOT_CHAT, USER_CHAT] });

    expect(await findBuyer(await buildSignedTask(), HINT)).toEqual({ buyer: BUYER });
  });

  test('Counts the fingerprint by the author link when the task has no message link', async () => {
    const authorLink = 'https://t.me/ivan_buyer';
    setState({ users: [USER, STRANGER], chats: [BOT_CHAT, USER_CHAT, STRANGER_CHAT] });

    const task = buildTask({
      author_link: authorLink,
      author_fingerprint: await computeAuthorFingerprint(authorLink, USER.id),
    });

    expect(await findBuyer(task, {})).toEqual({ buyer: BUYER });
    expect(await findBuyer(task, STRANGER_HINT)).toEqual({ buyer: BUYER });
  });

  test('Gives up a way that brings somebody else and goes on to the next one', async () => {
    setState({ users: [STRANGER], chats: [BOT_CHAT, STRANGER_CHAT, GROUP], listedChatIds: [GROUP.id] });
    mockApi({ fetchGbMessageSender: () => BUYER });

    expect(await findBuyer(await buildSignedTask(), STRANGER_HINT)).toEqual({ buyer: BUYER });
    expect(getCalls()).toEqual(['fetchGbMessageSender']);
  });

  test('Writes to nobody when every way brings somebody else', async () => {
    setState({ users: [STRANGER], chats: [BOT_CHAT, STRANGER_CHAT, GROUP], listedChatIds: [GROUP.id] });
    mockApi({
      fetchGbMessageSender: () => ({ user: STRANGER, chat: STRANGER_CHAT }),
      searchGbMessages: () => ({ messages: [], users: [], chats: [] }),
    });

    const task = await buildSignedTask({ author_link: 'https://t.me/stranger' });

    expect(await findBuyer(task, STRANGER_HINT)).toEqual({ status: 'buyer_not_found', detail: 'fingerprint_mismatch' });
    expect(getCalls()).toEqual(['fetchGbMessageSender', 'searchGbMessages']);
  });

  test('Compares nothing when the task comes without a fingerprint', async () => {
    setState({ users: [STRANGER], chats: [BOT_CHAT, STRANGER_CHAT] });

    expect(await findBuyer(buildTask({ message_link: MESSAGE_LINK }), STRANGER_HINT)).toEqual({
      buyer: { user: STRANGER, chat: STRANGER_CHAT },
    });
  });
});

describe('Order and failures', () => {
  const TASK = buildTask({
    author_link: 'https://t.me/ivan_buyer',
    message_link: 'https://t.me/c/1993415687/55',
  });

  test('Asks about the username only when the id and the message in a known chat bring nobody', async () => {
    setState({
      users: [{ ...USER, isMin: true, usernames: undefined }],
      chats: [BOT_CHAT, GROUP],
      listedChatIds: [GROUP.id],
    });
    mockApi({
      fetchGbUserFromMessage: () => undefined,
      fetchGbMessageSender: () => undefined,
      fetchGbPeerByUsername: () => ({ chat: USER_CHAT, user: USER }),
    });

    expect(await findBuyer(TASK, HINT)).toEqual({ buyer: BUYER });
    expect(getCalls()).toEqual(['fetchGbUserFromMessage', 'fetchGbMessageSender', 'fetchGbPeerByUsername']);
  });

  test('Stops before any question about a username when the message in a known chat brings the buyer', async () => {
    setState({ chats: [BOT_CHAT, GROUP], listedChatIds: [GROUP.id] });
    mockApi({ fetchGbMessageSender: () => BUYER });

    expect(await findBuyer(TASK, {})).toEqual({ buyer: BUYER });
    expect(getCalls()).toEqual(['fetchGbMessageSender']);
  });

  test('Looks for a public chat by its username after the username of the author', async () => {
    mockApi({
      fetchGbUserFromMessage: () => undefined,
      fetchGbPeerByUsername: (username: string) => (
        username === 'gorbushka_chat' ? { chat: PUBLIC_GROUP, user: undefined } : undefined
      ),
      fetchGbMessageSender: () => BUYER,
    });

    const task = buildTask({
      author_link: 'https://t.me/ivan_buyer',
      message_link: 'https://t.me/gorbushka_chat/55',
    });

    expect(await findBuyer(task, HINT)).toEqual({ buyer: BUYER });
    expect(mocks.callApi.mock.calls.slice(1)).toEqual([
      ['fetchGbPeerByUsername', 'ivan_buyer'],
      ['fetchGbPeerByUsername', 'gorbushka_chat'],
      ['fetchGbMessageSender', { chat: PUBLIC_GROUP, messageId: 55 }],
    ]);
  });

  test('Goes on after an error that is not a request to wait', async () => {
    mockApi({
      fetchGbUserFromMessage: () => Promise.reject({ message: 'MESSAGE_ID_INVALID' }),
      fetchGbPeerByUsername: () => ({ chat: USER_CHAT, user: USER }),
    });

    expect(await findBuyer(TASK, HINT)).toEqual({ buyer: BUYER });
  });

  test('Stops at a request to wait instead of calling the buyer not found', async () => {
    mockApi({ fetchGbUserFromMessage: () => Promise.reject({ message: 'FLOOD_WAIT_73' }) });

    expect(await findBuyer(TASK, HINT)).toEqual({ status: 'flood_wait', detail: 'FLOOD_WAIT_73', waitSeconds: 73 });
    expect(getCalls()).toEqual(['fetchGbUserFromMessage']);
  });

  test('Finds nobody when every way fails', async () => {
    mockApi({
      fetchGbUserFromMessage: () => undefined,
      fetchGbPeerByUsername: () => undefined,
    });

    expect(await findBuyer(TASK, HINT)).toBeUndefined();
  });
});

describe('User the server names by the id and by a username', () => {
  test('Takes one the account knows in full by the id, whatever the username is, without asking Telegram', async () => {
    setState({ users: [USER], chats: [USER_CHAT] });

    expect(await findNamedUser(USER.id, 'an_old_username')).toEqual(BUYER);
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('Asks Telegram whose the username is, and keeps whoever was found for the chat to open', async () => {
    setState({ users: [{ ...USER, isMin: true }] });
    mockApi({ fetchGbPeerByUsername: () => ({ chat: USER_CHAT, user: USER }) });

    expect(await findNamedUser(USER.id, 'ivan_buyer')).toEqual(BUYER);
    expect(mocks.callApi).toHaveBeenCalledWith('fetchGbPeerByUsername', 'ivan_buyer');
    expect(mocks.state.chats.byId[USER.id]).toEqual(USER_CHAT);
  });

  test.each([
    ['somebody else', { chat: { ...USER_CHAT, id: '888' }, user: { ...USER, id: '888' } }],
    ['a group', { chat: PUBLIC_GROUP, user: undefined }],
    ['nobody', undefined],
  ])('Finds nobody when the username leads to %s', async (_, answer) => {
    mockApi({ fetchGbPeerByUsername: () => answer });

    expect(await findNamedUser(USER.id, 'ivan_buyer')).toBeUndefined();
  });

  // The questions of the answers and those of the list are counted by Telegram together
  test('Does not ask while Telegram wants no questions about usernames, and says so', async () => {
    mockApi({
      fetchGbPeerByUsername: () => {
        throw Object.assign(new Error(), { message: 'FLOOD_WAIT_600' });
      },
    });

    await expect(findNamedUser(USER.id, 'ivan_buyer')).rejects.toThrow('FLOOD_WAIT_600');
    await expect(findNamedUser('888', 'someone_else')).rejects.toThrow('FLOOD_WAIT_600');
    expect(await findBuyer(buildTask({ author_link: 'https://t.me/someone_else' }), {}))
      .toEqual({ status: 'flood_wait', detail: 'FLOOD_WAIT_600' });
    expect(getCalls()).toEqual(['fetchGbPeerByUsername']);
  });
});

describe('Limit on questions about usernames', () => {
  const NOW = Date.parse('2026-11-27T12:00:00Z');
  const FLOOD = { status: 'flood_wait', detail: 'FLOOD_WAIT_600' };
  const TASK = buildTask({ author_link: 'https://t.me/ivan_buyer' });
  const OTHER_TASK = buildTask({ author_link: 'https://t.me/someone_else' });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    vi.setSystemTime(NOW);
  });

  function mockFloodOnce() {
    const fetchGbPeerByUsername = vi.fn()
      .mockRejectedValueOnce({ message: 'FLOOD_WAIT_600' })
      .mockResolvedValue({ chat: USER_CHAT, user: USER });

    mockApi({ fetchGbPeerByUsername, fetchGbMessageSender: () => BUYER });
  }

  test('Reports the wait without a time to hold the queue, and asks about no username until it is up', async () => {
    mockFloodOnce();

    expect(await findBuyer(TASK, {})).toEqual(FLOOD);

    vi.advanceTimersByTime(599 * 1000);
    expect(await findBuyer(OTHER_TASK, {})).toEqual(FLOOD);
    expect(await findBuyer(buildTask({ message_link: 'https://t.me/gorbushka_chat/55' }), {})).toEqual(FLOOD);
    expect(getCalls()).toEqual(['fetchGbPeerByUsername']);

    vi.advanceTimersByTime(1000);
    expect(await findBuyer(TASK, {})).toEqual({ buyer: BUYER });
    expect(getCalls()).toEqual(['fetchGbPeerByUsername', 'fetchGbPeerByUsername']);
  });

  // By the clock of the device the wait would last an hour longer
  test('A device clock moved back does not make the wait longer', async () => {
    mockFloodOnce();
    expect(await findBuyer(TASK, {})).toEqual(FLOOD);

    vi.setSystemTime(NOW - 60 * 60 * 1000);
    vi.advanceTimersByTime(600 * 1000);

    expect(await findBuyer(TASK, {})).toEqual({ buyer: BUYER });
  });

  test('Goes on with the ways that need no question about a username', async () => {
    setState({ users: [USER], chats: [BOT_CHAT, USER_CHAT, GROUP], listedChatIds: [GROUP.id] });
    mockFloodOnce();
    await findBuyer(OTHER_TASK, {});

    expect(await findBuyer(OTHER_TASK, HINT)).toEqual({ buyer: BUYER });
    expect(await findBuyer({ ...OTHER_TASK, message_link: 'https://t.me/c/1993415687/55' }, {}))
      .toEqual({ buyer: BUYER });
    expect(await findBuyer(TASK, {})).toEqual({ buyer: BUYER });
    expect(getCalls()).toEqual(['fetchGbPeerByUsername', 'fetchGbMessageSender']);
  });

  test('Tells about the wait rather than about somebody else found on the way', async () => {
    const stranger: ApiUser = { ...USER, id: '888', usernames: undefined };
    setState({ users: [stranger], chats: [BOT_CHAT, { ...USER_CHAT, id: '888' }] });
    mockFloodOnce();

    const task = {
      ...TASK, author_fingerprint: await computeAuthorFingerprint(TASK.author_link, USER.id),
    };

    expect(await findBuyer(task, { ...HINT, authorUserId: stranger.id })).toEqual(FLOOD);
  });

  test('Forgets the wait with the account it was learned for', async () => {
    mockFloodOnce();
    await findBuyer(TASK, {});

    resetBuyerSearch();

    expect(await findBuyer(TASK, {})).toEqual({ buyer: BUYER });
  });
});
