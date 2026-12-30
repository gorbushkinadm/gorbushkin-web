import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { ApiChat, ApiMessage } from '../api/types';

import { handleSendUpdate, sendText } from './telegram';

const mocks = vi.hoisted(() => ({ apiUpdate: vi.fn(), callApi: vi.fn() }));

vi.mock('../global', () => ({
  getActions: () => ({ apiUpdate: mocks.apiUpdate }),
  getGlobal: () => ({}),
}));
vi.mock('../global/selectors', () => ({ selectChatLastMessageId: () => 41 }));
vi.mock('../api/gramjs', () => ({ callApi: mocks.callApi }));

const CHAT = { id: '701', type: 'chatTypePrivate', accessHash: '1' } as ApiChat;
const LOCAL_ID = 41.5;
const SENT = { id: 42, chatId: CHAT.id } as ApiMessage;
const SEND_TIMEOUT_MS = 90000;

// What the request to Telegram ends with, when it is a rejection of the call itself
let sendError: unknown;

function write() {
  return sendText(CHAT, 'Hello');
}

function tell(update: object) {
  handleSendUpdate({ chatId: CHAT.id, localId: LOCAL_ID, ...update } as Parameters<typeof handleSendUpdate>[0]);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  sendError = undefined;
  mocks.callApi.mockImplementation((method: string) => {
    if (method === 'sendMessageLocal') return Promise.resolve({ id: LOCAL_ID, chatId: CHAT.id });

    return sendError === undefined ? Promise.resolve(undefined) : Promise.reject(sendError);
  });
  // The app passes what it is told on to the module, as `index.ts` wires it
  mocks.apiUpdate.mockImplementation((update: Parameters<typeof handleSendUpdate>[0]) => handleSendUpdate(update));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('A message written behind the screen', () => {
  test('Has gone when Telegram says so, and comes with what it has become', async () => {
    const promise = write();
    await vi.advanceTimersByTimeAsync(0);
    tell({ '@type': 'updateMessageSendSucceeded', message: SENT });

    expect(await promise).toEqual({ status: 'sent', message: SENT });
    expect(mocks.callApi).toHaveBeenCalledWith('sendMessageLocal', expect.objectContaining({
      chat: CHAT, text: 'Hello', lastMessageId: 41,
    }));
    expect(mocks.callApi).toHaveBeenCalledWith('sendMessage', expect.objectContaining({ chat: CHAT, text: 'Hello' }));
  });

  // What the request to Telegram comes to is held by `telegramRequest.test.ts`
  test('Is sent with the word to drop the draft of the chat, which the app no longer adds by itself', async () => {
    const promise = write();
    await vi.advanceTimersByTimeAsync(0);
    tell({ '@type': 'updateMessageSendSucceeded', message: SENT });
    await promise;

    expect(mocks.callApi).toHaveBeenCalledWith('sendMessage', expect.objectContaining({ shouldClearDraft: true }));
  });

  // The app pays for a message to a chat that asks for stars only when it is told the price
  test('Is sent without a price, so Telegram refuses a chat that asks for stars instead of charging', async () => {
    const promise = write();
    await vi.advanceTimersByTimeAsync(0);
    tell({ '@type': 'updateMessageSendSucceeded', message: SENT });
    await promise;

    const [, params] = mocks.callApi.mock.calls.find(([method]) => method === 'sendMessage')!;
    expect(params).not.toHaveProperty('messagePriceInStars');
  });

  test('Has failed with the words of Telegram when it is refused', async () => {
    const promise = write();
    await vi.advanceTimersByTimeAsync(0);
    tell({ '@type': 'updateMessageSendFailed', error: 'PEER_FLOOD' });

    expect(await promise).toEqual({ status: 'failed', error: 'PEER_FLOOD' });
  });

  // The app sends a request again when the connection breaks before the answer, and Telegram refuses the
  // second copy by this name. Told as a failure, the answer would be written to the buyer once more.
  test('Has gone when Telegram refuses it as a copy of a request it has had: the first one went', async () => {
    const promise = write();
    await vi.advanceTimersByTimeAsync(0);
    tell({ '@type': 'updateMessageSendFailed', error: 'RANDOM_ID_DUPLICATE' });

    expect(await promise).toEqual({ status: 'sent' });
  });

  test('Is neither when Telegram stays silent: it may still go, and is not to be written again', async () => {
    const promise = write();

    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 1);
    let result: unknown;
    void promise.then((value) => {
      result = value;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    expect(await promise).toEqual({ status: 'unknown' });

    // What comes after that is nobody's any more
    tell({ '@type': 'updateMessageSendSucceeded', message: SENT });
  });

  test('Has failed when the request never left, and the app is told so that its copy does not hang', async () => {
    sendError = { message: 'CONNECTION_NOT_INITED' };

    expect(await write()).toEqual({ status: 'failed', error: 'CONNECTION_NOT_INITED' });
    expect(mocks.apiUpdate).toHaveBeenCalledWith({
      '@type': 'updateMessageSendFailed', chatId: CHAT.id, localId: LOCAL_ID, error: 'CONNECTION_NOT_INITED',
    });
  });

  test('Is not written to a chat the request cannot be built for', async () => {
    const result = await sendText({ ...CHAT, accessHash: undefined }, 'Hello');

    expect(result).toEqual({ status: 'failed', error: 'NO_ACCESS_HASH' });
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('What the app tells of a message of the seller’s own is none of the module’s', async () => {
    const promise = write();
    await vi.advanceTimersByTimeAsync(0);

    handleSendUpdate({
      '@type': 'updateMessageSendFailed', chatId: CHAT.id, localId: 7.5, error: 'PEER_FLOOD',
    });
    tell({ '@type': 'updateMessageSendSucceeded', message: SENT });

    expect(await promise).toEqual({ status: 'sent', message: SENT });
  });
});
