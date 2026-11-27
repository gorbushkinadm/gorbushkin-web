import { describe, expect, test } from 'vitest';

import { parseBotUsernames } from './config';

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
