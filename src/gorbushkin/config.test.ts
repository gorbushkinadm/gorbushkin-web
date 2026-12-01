import { describe, expect, test } from 'vitest';

import { parseBotUsernames, parseSiteUrl } from './config';

describe('Bot usernames setting', () => {
  test('Splits, trims and normalizes the list', () => {
    expect(parseBotUsernames(' @GorbushkinBot, second_bot ,,@Third_Bot')).toEqual([
      'gorbushkinbot', 'second_bot', 'third_bot',
    ]);
  });

  test('Drops duplicates', () => {
    expect(parseBotUsernames('gorbushkinbot,@GorbushkinBot')).toEqual(['gorbushkinbot']);
  });

  test.each([undefined, '', ' , '])('Returns an empty list for %j', (value) => {
    expect(parseBotUsernames(value)).toEqual([]);
  });
});

describe('Main site setting', () => {
  test.each([
    ['https://gorbushkinbot.ru', 'https://gorbushkinbot.ru'],
    [' https://gorbushkinbot.ru/ ', 'https://gorbushkinbot.ru/'],
    ['http://localhost:8080/feed', 'http://localhost:8080/feed'],
  ])('Takes the web address %j', (value, expected) => {
    expect(parseSiteUrl(value)).toBe(expected);
  });

  test.each([
    undefined, '', '   ', 'gorbushkinbot.ru', '/feed',
    'javascript:alert(1)', 'tg://resolve?domain=bot', 'ftp://host/file',
  ])('Takes %j for no address', (value) => {
    expect(parseSiteUrl(value)).toBe('');
  });
});
