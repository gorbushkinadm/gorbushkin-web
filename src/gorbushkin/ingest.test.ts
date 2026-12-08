import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { ApiChat, ApiMessage, ApiUser } from '../api/types';
import type { GbIngestMessage } from './types';

const mocks = vi.hoisted(() => ({
  callApi: vi.fn(),
  fetchApprovedIngestChats: vi.fn(),
  getIsOnline: vi.fn(),
  getJwt: vi.fn(),
  getServerConfig: vi.fn(),
  getServerSettings: vi.fn(),
  refreshServerState: vi.fn(),
  sendIngestMessages: vi.fn(),
  globalCallbacks: [] as ((global: unknown) => void)[],
  serverStateListeners: [] as (() => void)[],
  state: undefined as any,
}));

vi.mock('../lib/teact/teactn', async (importOriginal) => ({
  ...await importOriginal<object>(),
  addCallback: (cb: (global: unknown) => void) => {
    mocks.globalCallbacks.push(cb);
  },
}));
vi.mock('../global', async (importOriginal) => ({
  ...await importOriginal<object>(),
  getGlobal: () => mocks.state,
}));
vi.mock('../api/gramjs', () => ({ callApi: mocks.callApi }));
vi.mock('./backend', async (importOriginal) => ({
  ...await importOriginal<object>(),
  fetchApprovedIngestChats: mocks.fetchApprovedIngestChats,
  sendIngestMessages: mocks.sendIngestMessages,
}));
vi.mock('./lifecycle', () => ({ getIsOnline: mocks.getIsOnline }));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./serverState', () => ({
  addServerStateListener: (listener: () => void) => {
    mocks.serverStateListeners.push(listener);
  },
  getServerConfig: mocks.getServerConfig,
  getServerSettings: mocks.getServerSettings,
  refreshServerState: mocks.refreshServerState,
}));
vi.mock('./storage', () => ({ getJwt: mocks.getJwt }));

const NOW = Date.parse('2026-11-27T12:00:00Z');
const INTERVAL_MS = 3000;
const RESYNC_MS = 300000;

const GROUP_A = buildChat('-1001993415687', 'chatTypeSuperGroup');
const GROUP_B = buildChat('-1001629054363', 'chatTypeSuperGroup');
const CHANNEL = buildChat('-1001000000001', 'chatTypeChannel');
const BASIC_GROUP = buildChat('-4000000002', 'chatTypeBasicGroup');
const UNLISTED_GROUP = buildChat('-1001000000003', 'chatTypeSuperGroup');
const SENDER: ApiUser = {
  id: '777', isMin: false, type: 'userTypeRegular', phoneNumber: '', firstName: 'Иван',
};

function buildChat(id: string, type: ApiChat['type']): ApiChat {
  return { id, type, title: id };
}

function buildMessage(id: number, chat = GROUP_A): ApiMessage {
  return {
    id,
    chatId: chat.id,
    senderId: SENDER.id,
    isOutgoing: false,
    date: Math.floor(Date.now() / 1000),
    content: { text: { text: `куплю ${id}` } },
  };
}

function setState(listedChats: ApiChat[], archivedChats: ApiChat[] = []) {
  const chats = [...listedChats, ...archivedChats, UNLISTED_GROUP];
  mocks.state = {
    currentUserId: '1000',
    users: { byId: { [SENDER.id]: SENDER } },
    chats: {
      byId: Object.fromEntries(chats.map((chat) => [chat.id, chat])),
      listIds: { active: listedChats.map(({ id }) => id), archived: archivedChats.map(({ id }) => id) },
    },
  };
}

function getSentIds() {
  return mocks.sendIngestMessages.mock.calls.map(([messages]) => (
    (messages as GbIngestMessage[]).map(({ message_id: messageId }) => messageId)
  ));
}

type ApiErrorClass = new (status: number, message: string, retryAfterSeconds?: number) => Error;

// `arrange` gets the error class of the same module instance the forwarding will check errors against
async function start(arrange?: (GbApiError: ApiErrorClass) => void) {
  vi.resetModules();
  mocks.globalCallbacks.length = 0;
  mocks.serverStateListeners.length = 0;

  const ingest = await import('./ingest');
  const { GbApiError } = await import('./backend');
  arrange?.(GbApiError);
  ingest.startIngest();
  await vi.advanceTimersByTimeAsync(0);

  return { ...ingest, GbApiError };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
  vi.setSystemTime(NOW);
  vi.clearAllMocks();

  setState([GROUP_A, GROUP_B]);
  mocks.getIsOnline.mockReturnValue(true);
  mocks.getJwt.mockReturnValue('jwt');
  mocks.getServerConfig.mockReturnValue({
    ingest: {
      allowed: true, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
    },
  });
  mocks.getServerSettings.mockReturnValue({ ingest_enabled: true });
  mocks.fetchApprovedIngestChats.mockResolvedValue([1993415687]);
  mocks.sendIngestMessages.mockResolvedValue({ accepted: 0, duplicates: 0, filtered: 0 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Approved chats', () => {
  test('Asks about the supergroups of the chat list by their bare ids', async () => {
    setState([GROUP_A, CHANNEL, BASIC_GROUP], [GROUP_B]);

    const { getIngestState } = await start();

    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(1);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledWith([1993415687, 1629054363]);
    expect(getIngestState()).toMatchObject({
      isEnabled: true, approvedChatCount: 1, approvedChatIds: [GROUP_A.id],
    });
  });

  test.each([
    ['the server does not allow it', () => mocks.getServerConfig.mockReturnValue({ ingest: { allowed: false } })],
    ['the server has not answered yet', () => mocks.getServerConfig.mockReturnValue(undefined)],
    ['the account is not bound', () => mocks.getJwt.mockReturnValue(undefined)],
  ])('Stays off while %s', async (_, arrange) => {
    arrange();

    const { getIngestState, handleIngestMessage } = await start();
    handleIngestMessage(buildMessage(1));
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);

    expect(getIngestState().isEnabled).toBe(false);
    expect(mocks.fetchApprovedIngestChats).not.toHaveBeenCalled();
    expect(mocks.sendIngestMessages).not.toHaveBeenCalled();
  });

  test('Needs no switch of the seller: the server alone says who forwards', async () => {
    mocks.getServerSettings.mockReturnValue({ ingest_enabled: false });

    const { getIngestState } = await start();

    expect(getIngestState().isEnabled).toBe(true);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(1);
  });

  test('Asks again some time after the chat list has changed, and every ten minutes', async () => {
    await start();

    mocks.globalCallbacks.forEach((cb) => cb(mocks.state));
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(1);

    setState([GROUP_A]);
    mocks.globalCallbacks.forEach((cb) => cb(mocks.state));
    await vi.advanceTimersByTimeAsync(4999);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenLastCalledWith([1993415687]);

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(3);
  });

  test('Asks again in a minute after a request that failed', async () => {
    const { getIngestState } = await start((GbApiError) => {
      mocks.fetchApprovedIngestChats.mockRejectedValueOnce(new GbApiError(502, 'Bad gateway'));
    });
    expect(getIngestState()).toMatchObject({ isEnabled: true, approvedChatCount: 0 });

    await vi.advanceTimersByTimeAsync(59999);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(2);
    expect(getIngestState().approvedChatCount).toBe(1);
  });

  test('Turns off after a refusal and asks again once the server has been asked what is allowed', async () => {
    const { getIngestState } = await start((GbApiError) => {
      mocks.fetchApprovedIngestChats.mockRejectedValueOnce(new GbApiError(403, 'Forbidden'));
    });
    expect(getIngestState().isEnabled).toBe(false);

    await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(1);

    mocks.serverStateListeners.forEach((listener) => listener());
    await vi.advanceTimersByTimeAsync(0);

    expect(getIngestState().isEnabled).toBe(true);
    expect(mocks.fetchApprovedIngestChats).toHaveBeenCalledTimes(2);
  });
});

describe('Sending', () => {
  test('Sends messages of approved chats in batches, one request per interval', async () => {
    const { handleIngestMessage } = await start();

    for (let id = 1; id <= 250; id++) {
      handleIngestMessage(buildMessage(id));
    }
    handleIngestMessage(buildMessage(1000, GROUP_B));
    handleIngestMessage(buildMessage(7));
    await vi.advanceTimersByTimeAsync(0);
    expect(getSentIds().map((ids) => ids.length)).toEqual([100]);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS - 1);
    expect(mocks.sendIngestMessages).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.sendIngestMessages).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
    expect(getSentIds().flat()).toEqual(Array.from({ length: 250 }, (_, i) => i + 1));
    expect(mocks.sendIngestMessages).toHaveBeenCalledTimes(3);
  });

  test('Fills the contract fields', async () => {
    const { handleIngestMessage } = await start();

    handleIngestMessage(buildMessage(55));
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.sendIngestMessages).toHaveBeenCalledWith([{
      chat_id: 1993415687,
      chat_username: '',
      message_id: 55,
      sender_id: 777,
      sender_username: '',
      first_name: 'Иван',
      last_name: '',
      text: 'куплю 55',
      date: NOW / 1000,
    }]);
  });

  test('Keeps the batch after 429 and waits as long as the server says', async () => {
    const { handleIngestMessage, GbApiError } = await start();
    mocks.sendIngestMessages.mockRejectedValueOnce(new GbApiError(429, 'Too often', 4.2));

    handleIngestMessage(buildMessage(1));
    await vi.advanceTimersByTimeAsync(0);
    handleIngestMessage(buildMessage(2));
    await vi.advanceTimersByTimeAsync(4199);
    expect(mocks.sendIngestMessages).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(getSentIds()).toEqual([[1], [1, 2]]);
  });

  test.each([502, 0])('Sends the same batch on the next interval after %s', async (status) => {
    const { handleIngestMessage, GbApiError } = await start();
    mocks.sendIngestMessages.mockRejectedValueOnce(new GbApiError(status, 'No luck'));

    handleIngestMessage(buildMessage(1));
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);

    expect(getSentIds()).toEqual([[1], [1]]);
  });

  test('Drops messages that became too old while they waited', async () => {
    const { handleIngestMessage, GbApiError } = await start();
    mocks.sendIngestMessages.mockRejectedValue(new GbApiError(0, 'Network error'));

    handleIngestMessage(buildMessage(1));
    await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
    const attemptCount = mocks.sendIngestMessages.mock.calls.length;
    expect(attemptCount).toBeGreaterThan(100);

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(mocks.sendIngestMessages.mock.calls.length).toBeLessThan(attemptCount + 25);
    const lastCallCount = mocks.sendIngestMessages.mock.calls.length;

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(mocks.sendIngestMessages).toHaveBeenCalledTimes(lastCallCount);
  });

  test('Stops after a refusal and forgets what it was holding', async () => {
    const { handleIngestMessage, getIngestState, GbApiError } = await start();
    mocks.sendIngestMessages.mockRejectedValueOnce(new GbApiError(403, 'Forbidden'));

    handleIngestMessage(buildMessage(1));
    await vi.advanceTimersByTimeAsync(0);
    handleIngestMessage(buildMessage(2));
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 10);

    expect(mocks.sendIngestMessages).toHaveBeenCalledTimes(1);
    expect(getIngestState()).toMatchObject({ isEnabled: false, bufferLength: 0, approvedChatCount: 0 });
  });

  test('Asks for the limits again after the server could not take a batch', async () => {
    const { handleIngestMessage, GbApiError } = await start();
    mocks.sendIngestMessages.mockRejectedValueOnce(new GbApiError(400, 'Too many messages'));

    handleIngestMessage(buildMessage(1));
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);

    expect(mocks.refreshServerState).toHaveBeenCalledTimes(1);
    expect(mocks.sendIngestMessages).toHaveBeenCalledTimes(1);
  });

  test('Counts what the server answered', async () => {
    const { handleIngestMessage, getIngestState } = await start();
    mocks.sendIngestMessages.mockResolvedValueOnce({ accepted: 2, duplicates: 1, filtered: 0 });
    mocks.sendIngestMessages.mockResolvedValueOnce({ accepted: 0, duplicates: 0, filtered: 1 });

    [1, 2, 3].forEach((id) => handleIngestMessage(buildMessage(id)));
    await vi.advanceTimersByTimeAsync(0);
    handleIngestMessage(buildMessage(4));
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);

    expect(getIngestState()).toMatchObject({
      acceptedCount: 2, duplicateCount: 1, filteredCount: 1, bufferLength: 0, lastSentAt: NOW + INTERVAL_MS,
    });
  });

  test('Sends nothing after a stop', async () => {
    const { handleIngestMessage, stopIngest, getIngestState } = await start();
    mocks.sendIngestMessages.mockResolvedValue({ accepted: 1, duplicates: 0, filtered: 0 });

    handleIngestMessage(buildMessage(1));
    await vi.advanceTimersByTimeAsync(0);
    handleIngestMessage(buildMessage(2));
    stopIngest();
    handleIngestMessage(buildMessage(3));
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 10);

    expect(getSentIds()).toEqual([[1]]);
    expect(getIngestState().isEnabled).toBe(false);
  });
});

describe('Catching up', () => {
  test('Asks Telegram for what the quiet approved chats missed, one chat a second', async () => {
    mocks.fetchApprovedIngestChats.mockResolvedValue([1993415687, 1629054363]);
    const { handleIngestMessage } = await start();

    await vi.advanceTimersByTimeAsync(RESYNC_MS - 1000);
    handleIngestMessage(buildMessage(1, GROUP_B));
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.callApi.mock.calls).toEqual([['requestChannelDifference', GROUP_A.id]]);

    await vi.advanceTimersByTimeAsync(RESYNC_MS);
    expect(mocks.callApi.mock.calls.slice(1)).toEqual([
      ['requestChannelDifference', GROUP_A.id],
    ]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.callApi.mock.calls.slice(1)).toEqual([
      ['requestChannelDifference', GROUP_A.id],
      ['requestChannelDifference', GROUP_B.id],
    ]);
  });

  test('Asks Telegram nothing while it is out of reach', async () => {
    mocks.fetchApprovedIngestChats.mockResolvedValue([1993415687, 1629054363]);
    await start();

    mocks.getIsOnline.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(RESYNC_MS * 3);
    expect(mocks.callApi).not.toHaveBeenCalled();

    mocks.getIsOnline.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(RESYNC_MS);
    expect(mocks.callApi).toHaveBeenCalledTimes(1);

    mocks.getIsOnline.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(RESYNC_MS - 1);
    expect(mocks.callApi).toHaveBeenCalledTimes(1);
  });

  test('Does not start a round while the previous one is still going', async () => {
    mocks.getServerConfig.mockReturnValue({
      ingest: {
        allowed: true, interval_seconds: 3, max_batch: 100, resync_seconds: 1.5,
      },
    });
    mocks.fetchApprovedIngestChats.mockResolvedValue([1993415687, 1629054363]);
    await start();

    // A round of two chats takes two seconds, so every second tick of the interval finds it unfinished
    await vi.advanceTimersByTimeAsync(6400);

    expect(mocks.callApi.mock.calls.map(([, chatId]) => chatId)).toEqual([
      GROUP_A.id, GROUP_B.id, GROUP_A.id, GROUP_B.id,
    ]);
  });
});
