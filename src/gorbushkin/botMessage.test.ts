import { describe, expect, test } from 'vitest';

import {
  type ApiKeyboardButton, type ApiMessage, type ApiMessageEntity, ApiMessageEntityTypes,
} from '../api/types';

import { parseBotMessage } from './botMessage';

const DIALOG_LINK = 'https://t.me/ivan_buyer?text=%E2%80%8B';
const COPY_LINK = 'https://t.me/ivan_buyer?text=15%20pro%20256%20-%2079.000';
const PROFILE_LINK = 'https://t.me/ivan_buyer';
const MESSAGE_LINK = 'https://t.me/c/1993415687/55';

const BAN_BUTTON: ApiKeyboardButton = { text: 'ЧС', action: { type: 'callback', data: 'black_list:abc' } };

function buildUrlButton(text: string, url: string): ApiKeyboardButton {
  return { text, action: { type: 'url', url } };
}

function buildProfileButton(userId: string): ApiKeyboardButton {
  return { text: 'ЛС', action: { type: 'userProfile', userId } };
}

function buildTextUrl(offset: number, length: number, url: string): ApiMessageEntity {
  return {
    type: ApiMessageEntityTypes.TextUrl, offset, length, url,
  };
}

function buildMentionName(offset: number, length: number, userId: string): ApiMessageEntity {
  return {
    type: ApiMessageEntityTypes.MentionName, offset, length, userId,
  };
}

function buildMessage(
  text: string, entities: ApiMessageEntity[], buttons: ApiKeyboardButton[],
): Pick<ApiMessage, 'id' | 'content' | 'inlineButtons'> {
  return {
    id: 4821,
    content: { text: { text, entities } },
    inlineButtons: [buttons],
  };
}

describe('Bot notification parsing', () => {
  test('Author with a username, links by username', () => {
    const message = buildMessage('Иван @ivan_buyer · ➡️\nкуплю 15 pro 256', [
      buildTextUrl(0, 4, PROFILE_LINK),
      { type: 'MessageEntityMention', offset: 5, length: 11 },
      buildTextUrl(19, 2, MESSAGE_LINK),
    ], [BAN_BUTTON, buildUrlButton('ЛС', DIALOG_LINK), buildUrlButton('Копи в ЛС', COPY_LINK)]);

    expect(parseBotMessage(message)).toEqual({
      botMessageId: 4821,
      links: [DIALOG_LINK, COPY_LINK, PROFILE_LINK, MESSAGE_LINK],
      authorUserId: undefined,
    });
  });

  test('Author with a username, links by id', () => {
    const message = buildMessage('Иван @ivan_buyer · ➡️\nкуплю 15 pro 256', [
      buildTextUrl(0, 4, DIALOG_LINK),
      buildMentionName(5, 11, '777'),
      buildTextUrl(19, 2, MESSAGE_LINK),
    ], [BAN_BUTTON, buildProfileButton('777'), buildUrlButton('Копи в ЛС', COPY_LINK)]);

    expect(parseBotMessage(message)).toEqual({
      botMessageId: 4821,
      links: [COPY_LINK, DIALOG_LINK, MESSAGE_LINK],
      authorUserId: '777',
    });
  });

  test('Author without a username, no link by id', () => {
    const message = buildMessage('➡️ К сообщению Пётр \nкуплю 15 pro 256', [
      buildTextUrl(0, 19, MESSAGE_LINK),
    ], [BAN_BUTTON, buildUrlButton('➡️ К сообщению', MESSAGE_LINK)]);

    expect(parseBotMessage(message)).toEqual({
      botMessageId: 4821,
      links: [MESSAGE_LINK],
      authorUserId: undefined,
    });
  });

  test('Author without a username, links by id', () => {
    const message = buildMessage('Пётр · 🔴 PRO чат\nкуплю 15 pro 256', [
      buildMentionName(0, 4, '888'),
      buildTextUrl(7, 10, MESSAGE_LINK),
    ], [BAN_BUTTON, buildProfileButton('888')]);

    expect(parseBotMessage(message)).toEqual({
      botMessageId: 4821,
      links: [MESSAGE_LINK],
      authorUserId: '888',
    });
  });

  test('Takes the author from the text when the profile button is gone', () => {
    const message = buildMessage('Пётр · 🔴 PRO чат\nкуплю 15 pro 256', [
      buildMentionName(0, 4, '888'),
      buildTextUrl(7, 10, MESSAGE_LINK),
    ], [{ text: 'Разбан', action: { type: 'callback', data: 'black_list:abc' } }]);

    expect(parseBotMessage(message).authorUserId).toBe('888');
  });

  test('Prefers the profile button to a mention in the text', () => {
    const message = buildMessage('Иван и Пётр', [
      buildMentionName(7, 4, '888'),
    ], [buildProfileButton('777')]);

    expect(parseBotMessage(message).authorUserId).toBe('777');
  });

  test('Leaves out links that are not http(s)', () => {
    const message = buildMessage('Иван', [
      buildTextUrl(0, 4, 'tg://resolve?domain=ivan_buyer'),
    ], [buildUrlButton('ЛС', 'tg://user?id=777'), buildUrlButton('Сайт', 'HTTPS://gorbushkinbot.ru/')]);

    expect(parseBotMessage(message).links).toEqual(['HTTPS://gorbushkinbot.ru/']);
  });

  test('Finds nothing in a plain message', () => {
    expect(parseBotMessage({ id: 5, content: { text: { text: 'Подписка продлена' } } })).toEqual({
      botMessageId: 5,
      links: [],
      authorUserId: undefined,
    });
    expect(parseBotMessage({ id: 6, content: {} }).links).toEqual([]);
  });

  // What the bot tells the seller about his answers (a pause, a client that is not heard from) names the
  // address of the client written out, in bold under a title. Telegram marks such an address as a link of its
  // own kind, which is not a link under other words: the message is no request, and nothing is asked about it.
  test('Finds nothing in a message of the bot about the answers themselves', () => {
    const text = 'Автоответы не работают: клиент не на связи\n\nоткройте вкладку: https://regorbushkinbot.ru';
    const message = buildMessage(text, [
      { type: ApiMessageEntityTypes.Bold, offset: 0, length: 41 },
      { type: ApiMessageEntityTypes.Url, offset: text.indexOf('https'), length: 25 },
    ], []);

    expect(parseBotMessage(message).links).toEqual([]);
  });
});
