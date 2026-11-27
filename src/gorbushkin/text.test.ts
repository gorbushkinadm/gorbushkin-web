import { describe, expect, test } from 'vitest';

import {
  buildSearchQuery, MESSAGE_TEXT_LIMIT, normalizeText, splitText,
} from './text';

describe('Text splitting', () => {
  test('Keeps a short text whole', () => {
    expect(splitText('15 pro 256 - 79.000\n16 pro 256 - 95.000')).toEqual(['15 pro 256 - 79.000\n16 pro 256 - 95.000']);
  });

  test('Cuts at line breaks and keeps every line', () => {
    const lines = Array.from({ length: 300 }, (_, i) => `${i} iPhone 17 Pro Max 256 Natural - 129.000`);
    const parts = splitText(lines.join('\n'));

    expect(parts.length).toBe(4);
    expect(parts.every((part) => part.length <= MESSAGE_TEXT_LIMIT)).toBe(true);
    expect(parts.join('\n')).toBe(lines.join('\n'));
  });

  test('Fills a part up to the limit exactly', () => {
    expect(splitText('aaaa\nbbbb\ncc', 9)).toEqual(['aaaa\nbbbb', 'cc']);
    expect(splitText('aaaa\nbbbbb\ncc', 9)).toEqual(['aaaa', 'bbbbb\ncc']);
  });

  test('Cuts a line that is longer than the limit', () => {
    expect(splitText('abcdefghij\nkl', 5)).toEqual(['abcde', 'fghij', 'kl']);
    expect(splitText('abcdefg\nk', 5)).toEqual(['abcde', 'fg\nk']);
  });

  test('Never cuts a surrogate pair', () => {
    const parts = splitText('ab😀cd', 3);

    expect(parts).toEqual(['ab', '😀c', 'd']);
  });

  test('Drops parts without text', () => {
    expect(splitText('')).toEqual([]);
    expect(splitText('\n\n  \n')).toEqual([]);
    expect(splitText('abcd\n\n\nefgh', 4)).toEqual(['abcd', 'efgh']);
  });
});

describe('Text comparison', () => {
  test('Ignores differences in spaces and line breaks', () => {
    expect(normalizeText('  куплю   срочно\n15 pro\t256 \n')).toBe('куплю срочно 15 pro 256');
    expect(normalizeText('куплю срочно 15 pro 256')).toBe(normalizeText('куплю срочно\n\n15 pro 256'));
  });
});

describe('Search query', () => {
  test('Takes the words of the longest line', () => {
    expect(buildSearchQuery('куплю срочно\n15 pro 256 blue, можно б/у!')).toBe('15 pro 256 blue можно б у');
  });

  test('Limits the number of words and the length', () => {
    expect(buildSearchQuery('one two three four five six seven eight nine ten')).toBe(
      'one two three four five six seven eight',
    );
    expect(buildSearchQuery(`${'a'.repeat(40)} ${'b'.repeat(40)}`)).toBe('a'.repeat(40));
  });

  test('Returns nothing for a text without words', () => {
    expect(buildSearchQuery('🔥🔥🔥\n!!!')).toBe('');
  });
});
