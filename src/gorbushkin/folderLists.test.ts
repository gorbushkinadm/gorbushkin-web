import { describe, expect, test } from 'vitest';

import { changeFolderLists, type FolderLists, type FolderListsChange } from './folderLists';

// A peer as Telegram names the chat in the folder, which is not the one a tab would build for it
const named = (id: string) => ({ id, peer: `telegram:${id}` });
const built = (id: string) => ({ id, peer: `tab:${id}` });

function change(lists: Partial<Record<keyof FolderLists<string>, string[]>>, update: FolderListsChange<string>) {
  return changeFolderLists({
    pinned: (lists.pinned || []).map(named),
    included: (lists.included || []).map(named),
    excluded: (lists.excluded || []).map(named),
  }, update);
}

const ids = (entries: { id: string }[]) => entries.map(({ id }) => id);

describe('Chat put into a folder', () => {
  test('Is named last among the included ones, by the peer it came with', () => {
    const { pinned, included } = change({ pinned: ['bot'], included: ['a'] }, { add: [built('b')] });

    expect(pinned).toEqual([named('bot')]);
    expect(included).toEqual([named('a'), built('b')]);
  });

  test('Is not named twice when the folder has it, pinned or not', () => {
    const { pinned, included } = change({ pinned: ['bot'], included: ['a'] }, { add: [built('a'), built('bot')] });

    expect(pinned).toEqual([named('bot')]);
    expect(included).toEqual([named('a')]);
  });

  test('Is left out when there is no peer to name it by', () => {
    expect(change({ included: ['a'] }, { add: [{ id: 'b' }] }).included).toEqual([named('a')]);
  });

  test('Is not kept out by an exclusion made before', () => {
    const { included, excluded } = change({ included: ['a'], excluded: ['b', 'c'] }, { add: [built('b')] });

    expect(ids(included)).toEqual(['a', 'b']);
    expect(ids(excluded)).toEqual(['c']);
  });

  test('Comes in the same change that makes room for it', () => {
    const { included } = change({ included: ['a', 'b', 'c'] }, { add: [built('d')], evictIds: ['a'] });

    expect(ids(included)).toEqual(['b', 'c', 'd']);
  });
});

describe('Chat moved out to make room', () => {
  test('Leaves the included ones', () => {
    expect(ids(change({ included: ['a', 'b'] }, { evictIds: ['a'] }).included)).toEqual(['b']);
  });

  test('Stays when the seller has pinned it meanwhile', () => {
    const { pinned, included } = change({ pinned: ['a'], included: ['b'] }, { evictIds: ['a'] });

    expect(ids(pinned)).toEqual(['a']);
    expect(ids(included)).toEqual(['b']);
  });
});

describe('Chat taken out of a folder', () => {
  test('Leaves it whether it was pinned or not', () => {
    const { pinned, included } = change({ pinned: ['bot', 'a'], included: ['b', 'c'] }, { removeIds: ['a', 'b'] });

    expect(ids(pinned)).toEqual(['bot']);
    expect(ids(included)).toEqual(['c']);
  });

  test('Leaves it when some app has named it in both lists', () => {
    const { pinned, included } = change({ pinned: ['a'], included: ['a', 'b'] }, { removeIds: ['a'] });

    expect(ids(pinned)).toEqual([]);
    expect(ids(included)).toEqual(['b']);
  });

  test('Is not brought back by the same change', () => {
    const { pinned, included } = change({ included: ['a'] }, {
      removeIds: ['a', 'b'], add: [built('b')], pin: [built('a')],
    });

    expect(pinned).toEqual([]);
    expect(included).toEqual([]);
  });
});

describe('Pinned chat', () => {
  test('Goes first among the pinned ones and leaves the included ones, with the peer of Telegram', () => {
    const { pinned, included } = change({ pinned: ['bot'], included: ['a', 'b'] }, { pin: [built('b')] });

    expect(pinned).toEqual([named('b'), named('bot')]);
    expect(included).toEqual([named('a')]);
  });

  test('Is pinned without a peer of its own when the folder names it already', () => {
    expect(change({ included: ['a'] }, { pin: [{ id: 'a' }] }).pinned).toEqual([named('a')]);
  });

  test('Gets into the folder by its own peer when the folder did not name it', () => {
    const { pinned, included } = change({ pinned: ['bot'], included: ['a'] }, { pin: [built('b')] });

    expect(pinned).toEqual([built('b'), named('bot')]);
    expect(included).toEqual([named('a')]);
  });

  test('Is left out when the folder does not name it and there is no peer', () => {
    expect(change({ pinned: ['bot'] }, { pin: [{ id: 'b' }] }).pinned).toEqual([named('bot')]);
  });

  test('Keeps its place when it is pinned already', () => {
    expect(ids(change({ pinned: ['bot', 'a'] }, { pin: [built('a')] }).pinned)).toEqual(['bot', 'a']);
  });

  test('Is not kept out by an exclusion made before', () => {
    expect(change({ excluded: ['a'] }, { pin: [built('a')] }).excluded).toEqual([]);
  });
});

describe('Unpinned chat', () => {
  test('Goes first among the included ones, with the peer of Telegram', () => {
    const { pinned, included } = change({ pinned: ['bot', 'a'], included: ['b'] }, { unpinIds: ['a'] });

    expect(pinned).toEqual([named('bot')]);
    expect(included).toEqual([named('a'), named('b')]);
  });

  test('Is named once when some app had it in both lists', () => {
    const { pinned, included } = change({ pinned: ['a'], included: ['b', 'a'] }, { unpinIds: ['a'] });

    expect(ids(pinned)).toEqual([]);
    expect(ids(included)).toEqual(['a', 'b']);
  });

  test('Changes nothing when the chat is not pinned', () => {
    const { pinned, included } = change({ pinned: ['bot'], included: ['a'] }, { unpinIds: ['a', 'x'] });

    expect(ids(pinned)).toEqual(['bot']);
    expect(ids(included)).toEqual(['a']);
  });
});

describe('Lists as Telegram keeps them', () => {
  test('Come back with every chat by the peer of Telegram when nothing is asked for', () => {
    const lists = change({ pinned: ['bot'], included: ['a', 'b'], excluded: ['c'] }, {});

    expect(lists).toEqual({
      pinned: [named('bot')], included: [named('a'), named('b')], excluded: [named('c')],
    });
  });

  test('Name a chat once: a pinned one is not among the included ones', () => {
    const { pinned, included } = change({ pinned: ['a'], included: ['b', 'a', 'b'] }, {});

    expect(ids(pinned)).toEqual(['a']);
    expect(ids(included)).toEqual(['b']);
  });

  test('Drop an exclusion of a chat the folder names', () => {
    expect(ids(change({ included: ['a'], excluded: ['a', 'b'] }, {}).excluded)).toEqual(['b']);
  });
});
