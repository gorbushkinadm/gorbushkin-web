import { describe, expect, test } from 'vitest';

import { buildFolderView, type FolderPlanInput, planFolderChange } from './folderPlan';

const BOT = 'bot';

function plan(input: Partial<FolderPlanInput>) {
  return planFolderChange({
    pinnedIds: [BOT],
    includedIds: [],
    excludedIds: [],
    ownIds: [],
    newIds: [],
    limit: 5,
    ...input,
  });
}

describe('Folder with room', () => {
  test('Takes every new dialog and gives nothing up', () => {
    expect(plan({ includedIds: ['a'], ownIds: ['a'], newIds: ['b', 'c'] })).toEqual({
      addIds: ['b', 'c'], evictIds: [], presentIds: [], overflowIds: [],
    });
  });

  test('Fills the last place without taking anything out', () => {
    expect(plan({ includedIds: ['a', 'b', 'c'], ownIds: ['a', 'b', 'c'], newIds: ['d'] })).toEqual({
      addIds: ['d'], evictIds: [], presentIds: [], overflowIds: [],
    });
  });

  test('Has nothing to do for a dialog that is there already, pinned or not', () => {
    expect(plan({ includedIds: ['a'], ownIds: ['a'], newIds: ['a', BOT] })).toEqual({
      addIds: [], evictIds: [], presentIds: ['a', BOT], overflowIds: [],
    });
  });

  test('Counts a dialog answered in twice once', () => {
    expect(plan({ newIds: ['a', 'b', 'a'] }).addIds).toEqual(['a', 'b']);
  });

  test('Leaves out a chat the seller has excluded from the folder', () => {
    expect(plan({ excludedIds: ['x'], newIds: ['x', 'a'] })).toEqual({
      addIds: ['a'], evictIds: [], presentIds: [], overflowIds: ['x'],
    });
  });
});

describe('Full folder', () => {
  const FULL = { includedIds: ['a', 'b', 'c', 'd'], ownIds: ['a', 'b', 'c', 'd'] };

  test('Gives up the oldest dialog of the client for a new one', () => {
    expect(plan({ ...FULL, newIds: ['e'] })).toEqual({
      addIds: ['e'], evictIds: ['a'], presentIds: [], overflowIds: [],
    });
  });

  test('Gives up as many as come', () => {
    expect(plan({ ...FULL, newIds: ['e', 'f'] })).toEqual({
      addIds: ['e', 'f'], evictIds: ['a', 'b'], presentIds: [], overflowIds: [],
    });
  });

  test('Keeps a dialog that was answered in again, however old', () => {
    expect(plan({ ...FULL, newIds: ['a', 'e'] })).toEqual({
      addIds: ['e'], evictIds: ['b'], presentIds: ['a'], overflowIds: [],
    });
  });

  test('Never takes out a chat the seller added themselves', () => {
    // `m1` and `m2` stand first in the folder, and only `a` and `b` came from the client
    expect(plan({ includedIds: ['m1', 'm2', 'a', 'b'], ownIds: ['a', 'b'], newIds: ['e'] })).toEqual({
      addIds: ['e'], evictIds: ['a'], presentIds: [], overflowIds: [],
    });
  });

  test('Never takes out a pinned chat, the client’s own included', () => {
    expect(plan({
      pinnedIds: [BOT, 'a'], includedIds: ['b', 'c', 'd'], ownIds: ['a', 'b', 'c', 'd'], newIds: ['e'],
    })).toEqual({
      addIds: ['e'], evictIds: ['b'], presentIds: [], overflowIds: [],
    });
  });

  test('Never takes out a pinned chat that Telegram names as included too', () => {
    expect(plan({
      pinnedIds: [BOT, 'a'], includedIds: ['a', 'b', 'c', 'd'], ownIds: ['a', 'b', 'c', 'd'], newIds: ['e'],
    })).toEqual({
      addIds: ['e'], evictIds: ['b'], presentIds: [], overflowIds: [],
    });
  });

  test('Does not count twice a chat that Telegram names both as pinned and as included', () => {
    expect(plan({
      pinnedIds: [BOT], includedIds: [BOT, 'a', 'b', 'c'], ownIds: ['a', 'b', 'c'], newIds: ['e'],
    })).toEqual({
      addIds: ['e'], evictIds: [], presentIds: [], overflowIds: [],
    });
  });

  test('Ignores a dialog the server remembers and the folder does not name', () => {
    expect(plan({ ...FULL, ownIds: ['gone', 'a', 'b', 'c', 'd'], newIds: ['e'] }).evictIds).toEqual(['a']);
  });

  test('Is left as it is when all of it is the seller’s own', () => {
    expect(plan({ includedIds: ['m1', 'm2', 'm3', 'm4'], newIds: ['e', 'f'] })).toEqual({
      addIds: [], evictIds: [], presentIds: [], overflowIds: ['e', 'f'],
    });
  });

  test('Takes the latest dialogs when more come than it can hold', () => {
    expect(plan({
      includedIds: ['a', 'b'], ownIds: ['a', 'b'], newIds: ['c', 'd', 'e', 'f', 'g', 'h'], limit: 4,
    })).toEqual({
      addIds: ['f', 'g', 'h'], evictIds: ['a', 'b'], presentIds: [], overflowIds: ['c', 'd', 'e'],
    });
  });
});

// Premium has ended, and the folder is larger than Telegram lets it be now
describe('Folder over the limit', () => {
  test('Comes down to the limit with the first new dialog', () => {
    expect(plan({
      includedIds: ['a', 'b', 'c', 'd'], ownIds: ['a', 'b', 'c', 'd'], newIds: ['e'], limit: 3,
    })).toEqual({
      addIds: ['e'], evictIds: ['a', 'b', 'c'], presentIds: [], overflowIds: [],
    });
  });

  test('Is not touched while there is nothing to add', () => {
    expect(plan({
      includedIds: ['a', 'b', 'c', 'd'], ownIds: ['a', 'b', 'c', 'd'], newIds: ['a'], limit: 3,
    })).toEqual({
      addIds: [], evictIds: [], presentIds: ['a'], overflowIds: [],
    });
  });

  test('Is not touched when the dialogs of the client are too few to make room', () => {
    expect(plan({
      includedIds: ['m1', 'm2', 'm3', 'a'], ownIds: ['a'], newIds: ['e'], limit: 3,
    })).toEqual({
      addIds: [], evictIds: [], presentIds: [], overflowIds: ['e'],
    });
  });
});

describe('Folder as a tab shows it', () => {
  test('Has the dialogs the folder of Telegram does not name, in the order the server keeps them', () => {
    expect(buildFolderView({
      folder_id: 5,
      chats: [
        { chat_id: 703, added_at: 10, in_telegram: false },
        { chat_id: 701, added_at: 20, in_telegram: true },
        { chat_id: 702, added_at: 30, in_telegram: false },
      ],
    })).toEqual({ folderId: 5, extraChatIds: ['703', '702'] });
  });

  test('Has nothing to add while the server keeps no folder', () => {
    expect(buildFolderView()).toEqual({ folderId: undefined, extraChatIds: [] });
    expect(buildFolderView({ chats: [] })).toEqual({ folderId: undefined, extraChatIds: [] });
  });
});
