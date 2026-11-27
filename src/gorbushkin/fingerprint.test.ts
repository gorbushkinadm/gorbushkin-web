import { describe, expect, test } from 'vitest';

import { computeAuthorFingerprint, getFingerprintKey } from './fingerprint';

describe('Author fingerprint', () => {
  test.each([
    ['https://t.me/c/1993415687/55', '777', '0943a59ee200f894b50dd4c249f9bd8a99579587c9f9c0ad587d80725199c60c'],
    ['https://t.me/ivan_buyer', '777', '324c84e5fa813035fcfe324eac8e352bb9a606ebd6721a3f7836c9e4d4be269c'],
    ['https://t.me/gorbushka_chat/55', '123456789', 'a094385f7dad035634beea1c0b1182a2fa3491254774031cd90794202cfd129c'],
  ])('Matches the server for %s and sender %s', async (key, senderId, expected) => {
    expect(await computeAuthorFingerprint(key, senderId)).toBe(expected);
  });

  test('Depends on the sender', async () => {
    const key = 'https://t.me/c/1993415687/55';

    expect(await computeAuthorFingerprint(key, '778')).not.toBe(await computeAuthorFingerprint(key, '777'));
  });

  test('Takes the message link as the key, and the author link when there is none', () => {
    expect(getFingerprintKey({ message_link: 'https://t.me/c/1/2', author_link: 'https://t.me/ivan' })).toBe(
      'https://t.me/c/1/2',
    );
    expect(getFingerprintKey({ message_link: '', author_link: 'https://t.me/ivan' })).toBe('https://t.me/ivan');
  });
});
