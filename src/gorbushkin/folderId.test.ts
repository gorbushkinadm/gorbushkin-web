import { describe, expect, test } from 'vitest';

import { getIsKnownById, pickFolderId } from './folderId';

describe('Number of the folder of the answers', () => {
  test.each([
    ['an account with no folders', [], 100],
    ['folders the apps have numbered from 2', [2, 3, 4], 100],
    // iPhone picks a number by lot
    ['a folder that has the number already', [2, 100, 37], 101],
    ['several of them in a row', [100, 101, 102, 104], 103],
  ])('Is the first free one from 100 up: %s', (_, usedIds, id) => {
    expect(pickFolderId(usedIds)).toBe(id);
  });

  test.each([
    [2, false], [23, false], [99, false], [100, true], [120, true],
  ])('%i tells the folder by itself: %s', (id, isKnown) => {
    expect(getIsKnownById(id)).toBe(isKnown);
  });

  test('A number the client has picked always tells the folder', () => {
    expect(getIsKnownById(pickFolderId([]))).toBe(true);
  });
});
