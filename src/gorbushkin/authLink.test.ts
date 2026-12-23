import { describe, expect, test } from 'vitest';

import { type ApiKeyboardButton, type ApiMessage, ApiMessageEntityTypes } from '../api/types';

import { findAuthToken, getIsAuthLink } from './authLink';

type MessagePart = Pick<ApiMessage, 'content' | 'inlineButtons'>;

const TOKEN = '1W1Y5uFfi7UPXc-Mli_k2w';
const AUTH_URL = `https://gorbushkinbot.ru/auth/${TOKEN}`;

function buildTextMessage(text: string, url?: string): MessagePart {
  return {
    content: {
      text: {
        text,
        entities: url ? [{
          type: ApiMessageEntityTypes.TextUrl, offset: 0, length: text.length, url,
        }] : undefined,
      },
    },
  };
}

function buildUrlButton(url: string): ApiKeyboardButton {
  return { text: 'Войти', action: { type: 'url', url } };
}

describe('Auth link search', () => {
  test('Finds the token in plain text', () => {
    const message = buildTextMessage(`Ссылка действует 10 минут:\n\n${AUTH_URL}\n\nСкопируйте её в браузер`);

    expect(findAuthToken(message)).toBe(TOKEN);
  });

  test('Finds the token in a text link entity', () => {
    expect(findAuthToken(buildTextMessage('gorbushkinbot.ru', AUTH_URL))).toBe(TOKEN);
  });

  test('Finds the token in URL buttons and drops the query', () => {
    const message: MessagePart = {
      content: { text: { text: 'Ссылка действует 10 минут:' } },
      inlineButtons: [
        [buildUrlButton(`${AUTH_URL}?mobile=1`)],
        [buildUrlButton(`${AUTH_URL}?mobile=0`)],
      ],
    };

    expect(findAuthToken(message)).toBe(TOKEN);
  });

  test('Prefers the text over entities and buttons', () => {
    const message: MessagePart = {
      ...buildTextMessage(`${AUTH_URL} `, 'https://gorbushkinbot.ru/auth/fromEntity'),
      inlineButtons: [[buildUrlButton('https://gorbushkinbot.ru/auth/fromButton')]],
    };

    expect(findAuthToken(message)).toBe(TOKEN);
  });

  test('Ignores buttons that do not open a URL', () => {
    const message: MessagePart = {
      content: { text: { text: 'Выберите действие' } },
      inlineButtons: [[
        { text: 'Скопировать', action: { type: 'copy', copyText: AUTH_URL } },
        { text: 'Обновить', action: { type: 'callback', data: `/auth/${TOKEN}` } },
      ]],
    };

    expect(findAuthToken(message)).toBeUndefined();
  });

  test.each([
    'Новая заявка: https://t.me/somechat/123',
    'https://gorbushkinbot.ru/auth/',
    'https://gorbushkinbot.ru/?auth=abc',
    '',
  ])('Finds nothing in "%s"', (text) => {
    expect(findAuthToken(buildTextMessage(text))).toBeUndefined();
  });

  test('Finds nothing in a message without text', () => {
    expect(findAuthToken({ content: {} })).toBeUndefined();
  });
});

describe('Login link among the links of a message', () => {
  test.each([
    AUTH_URL,
    `${AUTH_URL}?mobile=1`,
    'http://localhost:8080/auth/abc',
  ])('Is told by its shape: %s', (link) => {
    expect(getIsAuthLink(link)).toBe(true);
  });

  // The server finds a request by the link to its message, and a chat may be named "auth"
  test.each([
    'https://t.me/c/1993415687/55',
    'https://t.me/auth/55',
    'https://telegram.me/auth/19119129',
    'https://www.t.me/auth/55',
    'https://gorbushkinbot.ru/authors',
    'https://gorbushkinbot.ru/',
  ])('Is not a link to a message or to anything else: %s', (link) => {
    expect(getIsAuthLink(link)).toBe(false);
  });
});
