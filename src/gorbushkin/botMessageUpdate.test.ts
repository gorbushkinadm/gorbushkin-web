import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';
import { Api as GramJs } from '../lib/gramjs';

import type {
  ApiChat, ApiMessage, ApiUpdate, ApiUser,
} from '../api/types';

import { parseBotMessage } from './botMessage';
import { buildIngestMessage } from './ingestMessage';

// A notification of the bot comes to the module as an update of the app, which the app builds from what
// Telegram sends. The code that builds it is the real one here, with only the wire to the page cut: what
// Telegram sends has to come out as the message the module reads its links and the buyer from. A merge of
// upstream that built it another way fails here, and not as requests nobody answers.

const mocks = vi.hoisted(() => ({ sendApiUpdate: vi.fn() }));

vi.mock('../api/gramjs/updates/apiUpdateEmitter', () => ({
  sendApiUpdate: mocks.sendApiUpdate,
  sendImmediateApiUpdate: mocks.sendApiUpdate,
}));

const { updater } = await import('../api/gramjs/updates/mtpUpdateHandler');

const BOT_ID = '5000000001';
const BUYER_ID = '7000000042';
const CHANNEL_ID = '1993415687';
const MESSAGE_ID = 4821;
const SENT_AT = 1800000000;

const DIALOG_LINK = 'https://t.me/ivan_buyer?text=%E2%80%8B';
const PROFILE_LINK = 'https://t.me/ivan_buyer';
const MESSAGE_LINK = 'https://t.me/c/1993415687/55';

type NewMessage = Extract<ApiUpdate, { '@type': 'updateMessage' }> & { message: ApiMessage };

const botPeer = () => new GramJs.PeerUser({ userId: BigInt(BOT_ID) });

function buildNotification(fields: Partial<ConstructorParameters<typeof GramJs.Message>[0]>) {
  return new GramJs.UpdateNewMessage({
    message: new GramJs.Message({
      id: MESSAGE_ID,
      peerId: botPeer(),
      date: SENT_AT,
      message: 'Иван · ➡️\nкуплю 15 pro 256',
      ...fields,
    }),
    pts: 10,
    ptsCount: 1,
  });
}

function buildButtons(...buttons: [string, GramJs.TypeInlineButtonType][]) {
  return new GramJs.ReplyInlineMarkup({
    rows: [new GramJs.KeyboardInlineButtonRow({
      buttons: buttons.map(([text, type]) => new GramJs.KeyboardInlineButton({ text, type })),
    })],
  });
}

// What the page is told about a message that has come, as the module asks of an update before it reads it
// (`index.ts`)
function takeNewMessage() {
  const updates = mocks.sendApiUpdate.mock.calls.map(([update]) => update as ApiUpdate);
  const news = updates.filter((update): update is NewMessage => (
    update['@type'] === 'updateMessage' && Boolean(update.isFromNew && update.isFull)
  ));
  expect(news, 'the app has not told of the message as of a new and whole one').toHaveLength(1);

  return news[0];
}

beforeEach(() => {
  vi.resetAllMocks();
  // The app takes a message dated ahead of the clock for one that waits to be sent
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date((SENT_AT + 5) * 1000));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('A notification of the bot, from Telegram to the module', () => {
  test('Comes as a new and whole message of the chat with the bot', () => {
    updater(buildNotification({}));

    const update = takeNewMessage();
    expect(update.chatId).toBe(BOT_ID);
    expect(update.message).toMatchObject({
      id: MESSAGE_ID, chatId: BOT_ID, date: SENT_AT,
    });
    expect(Boolean(update.message.isOutgoing)).toBe(false);
    expect(Boolean(update.message.isScheduled)).toBe(false);
    expect(update.message.content.text?.text).toBe('Иван · ➡️\nкуплю 15 pro 256');
  });

  test('Keeps the links of its text and of its buttons, by which the server finds the request', () => {
    updater(buildNotification({
      entities: [
        new GramJs.MessageEntityTextUrl({ offset: 0, length: 4, url: PROFILE_LINK }),
        new GramJs.MessageEntityTextUrl({ offset: 7, length: 2, url: MESSAGE_LINK }),
      ],
      replyMarkup: buildButtons(
        ['ЧС', new GramJs.InlineButtonTypeCallback({ data: Buffer.from('black_list:abc') })],
        ['ЛС', new GramJs.InlineButtonTypeUrl({ url: DIALOG_LINK })],
      ),
    }));

    expect(parseBotMessage(takeNewMessage().message)).toEqual({
      botMessageId: MESSAGE_ID,
      links: [DIALOG_LINK, PROFILE_LINK, MESSAGE_LINK],
      authorUserId: undefined,
    });
  });

  // The bot links to a buyer without a username by the id, and Telegram attaches the user to the message
  test('Names a buyer without a username by the button that leads to them', () => {
    updater(buildNotification({
      entities: [new GramJs.MessageEntityTextUrl({ offset: 7, length: 2, url: MESSAGE_LINK })],
      replyMarkup: buildButtons(
        ['ЛС', new GramJs.InlineButtonTypeUserProfile({ userId: BigInt(BUYER_ID) })],
      ),
    }));

    expect(parseBotMessage(takeNewMessage().message)).toEqual({
      botMessageId: MESSAGE_ID,
      links: [MESSAGE_LINK],
      authorUserId: BUYER_ID,
    });
  });

  test('Names a buyer without a username by the name the bot has linked to them', () => {
    updater(buildNotification({
      entities: [
        new GramJs.MessageEntityMentionName({ offset: 0, length: 4, userId: BigInt(BUYER_ID) }),
        new GramJs.MessageEntityTextUrl({ offset: 7, length: 2, url: MESSAGE_LINK }),
      ],
    }));

    expect(parseBotMessage(takeNewMessage().message)).toEqual({
      botMessageId: MESSAGE_ID,
      links: [MESSAGE_LINK],
      authorUserId: BUYER_ID,
    });
  });

  // Telegram sends a message without buttons in a short form of its own
  test('Comes the same way in the short form Telegram has for a plain message', () => {
    updater(new GramJs.UpdateShortMessage({
      id: MESSAGE_ID,
      userId: BigInt(BOT_ID),
      message: 'Иван · ➡️',
      pts: 10,
      ptsCount: 1,
      date: SENT_AT,
      entities: [new GramJs.MessageEntityTextUrl({ offset: 7, length: 2, url: MESSAGE_LINK })],
    }));

    const update = takeNewMessage();
    expect(update.message).toMatchObject({ id: MESSAGE_ID, chatId: BOT_ID, date: SENT_AT });
    expect(Boolean(update.message.isOutgoing)).toBe(false);
    expect(parseBotMessage(update.message).links).toEqual([MESSAGE_LINK]);
  });

  test('Is none of the answers when the seller has written it: the app says whose it is', () => {
    updater(buildNotification({ out: true }));

    expect(takeNewMessage().message.isOutgoing).toBe(true);
  });
});

describe('A message of a chat the server reads requests in, from Telegram to the module', () => {
  test('Comes with its chat, its number and who has written it', () => {
    updater(new GramJs.UpdateNewChannelMessage({
      message: new GramJs.Message({
        id: 55,
        peerId: new GramJs.PeerChannel({ channelId: BigInt(CHANNEL_ID) }),
        fromId: new GramJs.PeerUser({ userId: BigInt(BUYER_ID) }),
        date: SENT_AT,
        message: 'куплю 15 pro 256',
      }),
      pts: 10,
      ptsCount: 1,
    }));

    const { message } = takeNewMessage();
    const chat = { id: message.chatId, type: 'chatTypeSuperGroup' } as ApiChat;
    const sender = { id: BUYER_ID, type: 'userTypeRegular', firstName: 'Иван' } as ApiUser;

    expect(message.senderId).toBe(BUYER_ID);
    expect(buildIngestMessage({
      message, chat, sender, serverTime: SENT_AT + 5,
    })).toEqual({
      chat_id: Number(CHANNEL_ID),
      chat_username: '',
      message_id: 55,
      sender_id: Number(BUYER_ID),
      sender_username: '',
      first_name: 'Иван',
      last_name: '',
      text: 'куплю 15 pro 256',
      date: SENT_AT,
    });
  });
});
