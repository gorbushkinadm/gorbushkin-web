import { describe, expect, test } from 'vitest';

import type { ApiChat, ApiMessage, ApiUser } from '../api/types';

import { buildIngestMessage, INGEST_MAX_AGE_SECONDS } from './ingestMessage';

const SERVER_TIME = 1764260100;

const CHAT: ApiChat = {
  id: '-1001993415687',
  type: 'chatTypeSuperGroup',
  title: 'Горбушка PRO',
  usernames: [{ username: 'old_name', isEditable: true }, { username: 'gorbushka_pro', isActive: true }],
};

const SENDER: ApiUser = {
  id: '777',
  isMin: false,
  type: 'userTypeRegular',
  phoneNumber: '',
  firstName: 'Иван',
  usernames: [{ username: 'ivan_buyer', isActive: true, isEditable: true }],
};

const MESSAGE: ApiMessage = {
  id: 55,
  chatId: CHAT.id,
  senderId: SENDER.id,
  isOutgoing: false,
  date: SERVER_TIME - 5,
  content: { text: { text: 'куплю 15 pro 256 blue' } },
};

function build(message: Partial<ApiMessage> = {}, chat = CHAT) {
  return buildWithSender(SENDER, message, chat);
}

function buildWithSender(sender: ApiUser | undefined, message: Partial<ApiMessage> = {}, chat = CHAT) {
  return buildIngestMessage({
    message: { ...MESSAGE, ...message }, chat, sender, serverTime: SERVER_TIME,
  });
}

describe('Message selection for the server', () => {
  test('Builds the contract fields from a message of a person', () => {
    expect(build()).toEqual({
      chat_id: 1993415687,
      chat_username: 'gorbushka_pro',
      message_id: 55,
      sender_id: 777,
      sender_username: 'ivan_buyer',
      first_name: 'Иван',
      last_name: '',
      text: 'куплю 15 pro 256 blue',
      date: SERVER_TIME - 5,
    });
  });

  test('Sends empty strings for a chat and a sender without usernames', () => {
    const sender = { ...SENDER, usernames: undefined, lastName: 'Петров' };
    const message = buildWithSender(sender, {}, { ...CHAT, usernames: undefined });

    expect(message?.chat_username).toBe('');
    expect(message?.sender_username).toBe('');
    expect(message?.last_name).toBe('Петров');
  });

  test('Takes the caption of a media message as its text', () => {
    expect(build({ content: { text: { text: 'продам 16 pro' }, photo: {} as ApiMessage['content']['photo'] } })?.text)
      .toBe('продам 16 pro');
  });

  test('Accepts a message at the age limit and drops an older one', () => {
    expect(build({ date: SERVER_TIME - INGEST_MAX_AGE_SECONDS })).toBeDefined();
    expect(build({ date: SERVER_TIME - INGEST_MAX_AGE_SECONDS - 1 })).toBeUndefined();
  });

  test.each([
    ['an outgoing message', { isOutgoing: true }],
    ['a scheduled message', { isScheduled: true }],
    ['a service message', { content: { action: { type: 'chatJoinedByLink' } as ApiMessage['content']['action'] } }],
    ['a message without text', { content: {} }],
    ['a blank text', { content: { text: { text: ' \n ' } } }],
    ['a message that is still being sent', { id: 55.001 }],
    ['a post of an anonymous admin', { senderId: CHAT.id }],
  ] satisfies [string, Partial<ApiMessage>][])('Drops %s', (_, message) => {
    expect(build(message)).toBeUndefined();
  });

  test.each([
    ['an unknown sender', undefined],
    ['a bot', { ...SENDER, type: 'userTypeBot' }],
    ['a deleted account', { ...SENDER, type: 'userTypeDeleted' }],
    ['the account itself', { ...SENDER, isSelf: true }],
    ['a sender that is not the one of the message', { ...SENDER, id: '778' }],
  ] satisfies [string, ApiUser | undefined][])('Drops a message of %s', (_, sender) => {
    expect(buildWithSender(sender)).toBeUndefined();
  });
});
