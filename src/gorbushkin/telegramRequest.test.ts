import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';
import { Api as GramJs } from '../lib/gramjs';
import { RPCError } from '../lib/gramjs/errors';

import type { ApiChat, ApiUpdate } from '../api/types';

import { handleSendUpdate, sendText } from './telegram';

// An answer is written with two calls of the app's own code, and the request to Telegram is made there. That
// code is the real one here, with only the wire to Telegram cut: what the module hands it has to come out as
// the request it means, and what Telegram answers has to come back as the outcome the module waits for.
// A merge of upstream that changed either way fails here, and not in front of a buyer.

const mocks = vi.hoisted(() => ({ invokeRequest: vi.fn() }));

type Method = (params: unknown) => unknown;

vi.mock('../global', () => ({
  // What comes from the app goes to the module, as `index.ts` wires it
  getActions: () => ({ apiUpdate: tell }),
  getGlobal: () => ({}),
}));
vi.mock('../global/selectors', () => ({ selectChatLastMessageId: () => 41 }));
vi.mock('../api/gramjs', () => ({
  // The page calls these two in the worker by their names
  callApi: async (name: 'sendMessageLocal' | 'sendMessage', params: unknown) => {
    const methods = await import('../api/gramjs/methods/messages') as unknown as Record<string, Method>;

    return methods[name](params);
  },
}));
vi.mock('../api/gramjs/methods/client', () => ({
  invokeRequest: mocks.invokeRequest,
  handleGramJsUpdate: () => {},
  dispatchErrorUpdate: () => {},
  invokeRequestBeacon: () => {},
  repairFileReference: () => Promise.resolve(false),
}));
vi.mock('../api/gramjs/updates/apiUpdateEmitter', () => ({
  sendApiUpdate: (update: ApiUpdate) => tell(update),
  sendImmediateApiUpdate: (update: ApiUpdate) => tell(update),
}));

const BUYER = { id: '701', type: 'chatTypePrivate', accessHash: '900' } as ApiChat;
const SENT_ID = 4242;
const SENT_AT = 1800000000;

// What the app has told the page about, by the names of the updates
let told: string[];

function tell(update: ApiUpdate) {
  told.push(update['@type']);

  if (update['@type'] === 'updateMessageSendSucceeded' || update['@type'] === 'updateMessageSendFailed') {
    handleSendUpdate(update);
  }
}

function getRequests() {
  return mocks.invokeRequest.mock.calls.map(([request]) => request as GramJs.messages.SendMessage);
}

beforeEach(() => {
  vi.resetAllMocks();
  told = [];
  // Telegram takes the message and says what it has become
  mocks.invokeRequest.mockImplementation(() => Promise.resolve(new GramJs.UpdateShortSentMessage({
    out: true, id: SENT_ID, pts: 1, ptsCount: 1, date: SENT_AT,
  })));
});

describe('An answer on its way through the code of the app', () => {
  test('Is one request to Telegram: this text to this buyer', async () => {
    await sendText(BUYER, 'iPhone 17 256 — 100');

    const requests = getRequests();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toBeInstanceOf(GramJs.messages.SendMessage);
    expect(requests[0].message).toBe('iPhone 17 256 — 100');
    expect(requests[0].peer).toBeInstanceOf(GramJs.InputPeerUser);
    expect(String((requests[0].peer as GramJs.InputPeerUser).userId)).toBe(BUYER.id);
    expect(String((requests[0].peer as GramJs.InputPeerUser).accessHash)).toBe(BUYER.accessHash);
  });

  test('Is a plain message: no reply, no schedule, no silence, nothing in the name of somebody else', async () => {
    await sendText(BUYER, 'Hello');

    const [request] = getRequests();
    expect(request.replyTo).toBeUndefined();
    expect(request.scheduleDate).toBeUndefined();
    expect(request.silent).toBeUndefined();
    expect(request.sendAs).toBeUndefined();
    expect(request.entities).toBeUndefined();
  });

  // Up to 13.0.5 of upstream the app said so with every message. The owner has left the answers as they were.
  test('Tells Telegram to drop the draft of the chat, as every message did before 13.0.9 of upstream', async () => {
    await sendText(BUYER, 'Hello');

    expect(getRequests()[0].clearDraft).toBe(true);
  });

  // A chat that asks for stars is refused by Telegram then, and nothing is paid behind the seller's back
  test('Offers no stars for a message', async () => {
    await sendText(BUYER, 'Hello');

    expect(getRequests()[0].allowPaidStars).toBeUndefined();
  });

  test('Has gone when Telegram has taken it, and comes back as the message it has become', async () => {
    const result = await sendText(BUYER, 'Hello');

    expect(result.status).toBe('sent');
    expect(result).toMatchObject({ message: { id: SENT_ID, chatId: BUYER.id, date: SENT_AT } });
    expect((result as { message: { content: { text?: { text: string } } } }).message.content.text?.text).toBe('Hello');
    // The message shows in the chat while it goes, and is replaced by what Telegram has made of it
    expect(told).toEqual(['newMessage', 'updateMessageSendSucceeded']);
  });

  test.each([
    'PEER_FLOOD', 'USER_IS_BLOCKED', 'PRIVACY_PREMIUM_REQUIRED', 'ALLOW_PAYMENT_REQUIRED_1',
  ])('Has failed with the words of Telegram when it is refused: %s', async (error) => {
    mocks.invokeRequest.mockImplementation((request: GramJs.AnyRequest) => (
      Promise.reject(new RPCError(error, request, 400))
    ));

    expect(await sendText(BUYER, 'Hello')).toEqual({ status: 'failed', error });
    expect(told).toContain('updateMessageSendFailed');
  });

  test('Has failed with what went wrong when the request never reached Telegram', async () => {
    mocks.invokeRequest.mockImplementation(() => Promise.reject(new Error('Disconnect')));

    expect(await sendText(BUYER, 'Hello')).toEqual({ status: 'failed', error: 'Disconnect' });
  });

  test('Is asked of Telegram so that a refusal comes back, and not as a window over the page', async () => {
    await sendText(BUYER, 'Hello');

    expect(mocks.invokeRequest.mock.calls[0][1]).toMatchObject({ shouldThrow: true });
  });
});
