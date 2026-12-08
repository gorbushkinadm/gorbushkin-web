import { describe, expect, test } from 'vitest';

import {
  buildFolderView, type FolderPlanInput, orderChatsByListDate, planFolderChange,
} from './folderPlan';

const BOT = 'bot';

function plan(input: Partial<FolderPlanInput>) {
  return planFolderChange({
    pinnedIds: [BOT],
    includedIds: [],
    excludedIds: [],
    keptIds: [],
    newIds: [],
    limit: 5,
    ...input,
  });
}

describe('Folder with room', () => {
  test('Takes every new dialog and gives nothing up', () => {
    expect(plan({ includedIds: ['a'], keptIds: ['a'], newIds: ['b', 'c'] })).toEqual({
      addIds: ['b', 'c'], evictIds: [], presentIds: [], overflowIds: [],
    });
  });

  test('Fills the last place without taking anything out', () => {
    expect(plan({ includedIds: ['a', 'b', 'c'], keptIds: ['a', 'b', 'c'], newIds: ['d'] })).toEqual({
      addIds: ['d'], evictIds: [], presentIds: [], overflowIds: [],
    });
  });

  test('Has nothing to do for a dialog that is there already, pinned or not', () => {
    expect(plan({ includedIds: ['a'], keptIds: ['a'], newIds: ['a', BOT] })).toEqual({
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
  const FULL = { includedIds: ['a', 'b', 'c', 'd'], keptIds: ['a', 'b', 'c', 'd'] };

  test('Gives up its oldest chat for a new one', () => {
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

  test('Gives up a chat the seller has put in when that one is the oldest', () => {
    // The folder of Telegram names them in another order than they got there
    expect(plan({ includedIds: ['a', 'b', 'm', 'c'], keptIds: ['m', 'a', 'b', 'c'], newIds: ['e'] })).toEqual({
      addIds: ['e'], evictIds: ['m'], presentIds: [], overflowIds: [],
    });
  });

  test('Takes a chat the server has not heard of for newer than the ones it keeps', () => {
    // `m1` and `m2` stand first in the folder, and the seller has put them in a moment ago, in another app
    expect(plan({ includedIds: ['m1', 'm2', 'a', 'b'], keptIds: ['a', 'b'], newIds: ['e'] })).toEqual({
      addIds: ['e'], evictIds: ['a'], presentIds: [], overflowIds: [],
    });
  });

  test('Gives up the chats the server has not heard of in the order the folder names them', () => {
    expect(plan({ includedIds: ['m1', 'a', 'm2', 'm3'], keptIds: ['a'], newIds: ['e', 'f', 'g'] })).toEqual({
      addIds: ['e', 'f', 'g'], evictIds: ['a', 'm1', 'm2'], presentIds: [], overflowIds: [],
    });
  });

  test('Never takes out a pinned chat, however old', () => {
    expect(plan({
      pinnedIds: [BOT, 'a'], includedIds: ['b', 'c', 'd'], keptIds: ['a', 'b', 'c', 'd'], newIds: ['e'],
    })).toEqual({
      addIds: ['e'], evictIds: ['b'], presentIds: [], overflowIds: [],
    });
  });

  test('Never takes out a pinned chat that Telegram names as included too', () => {
    expect(plan({
      pinnedIds: [BOT, 'a'], includedIds: ['a', 'b', 'c', 'd'], keptIds: ['a', 'b', 'c', 'd'], newIds: ['e'],
    })).toEqual({
      addIds: ['e'], evictIds: ['b'], presentIds: [], overflowIds: [],
    });
  });

  test('Does not count twice a chat that Telegram names both as pinned and as included', () => {
    expect(plan({
      pinnedIds: [BOT], includedIds: [BOT, 'a', 'b', 'c'], keptIds: ['a', 'b', 'c'], newIds: ['e'],
    })).toEqual({
      addIds: ['e'], evictIds: [], presentIds: [], overflowIds: [],
    });
  });

  test('Ignores a dialog the server remembers and the folder does not name', () => {
    expect(plan({ ...FULL, keptIds: ['gone', 'a', 'b', 'c', 'd'], newIds: ['e'] }).evictIds).toEqual(['a']);
  });

  test('Is left as it is when all of it is pinned', () => {
    expect(plan({ pinnedIds: [BOT, 'p1', 'p2', 'p3', 'p4'], keptIds: ['p1', 'p2'], newIds: ['e', 'f'] })).toEqual({
      addIds: [], evictIds: [], presentIds: [], overflowIds: ['e', 'f'],
    });
  });

  test('Takes the latest dialogs when more come than it can hold', () => {
    expect(plan({
      includedIds: ['a', 'b'], keptIds: ['a', 'b'], newIds: ['c', 'd', 'e', 'f', 'g', 'h'], limit: 4,
    })).toEqual({
      addIds: ['f', 'g', 'h'], evictIds: ['a', 'b'], presentIds: [], overflowIds: ['c', 'd', 'e'],
    });
  });
});

// Premium has ended, and the folder is larger than Telegram lets it be now
describe('Folder over the limit', () => {
  test('Comes down to the limit with the first new dialog', () => {
    expect(plan({
      includedIds: ['a', 'b', 'c', 'd'], keptIds: ['a', 'b', 'c', 'd'], newIds: ['e'], limit: 3,
    })).toEqual({
      addIds: ['e'], evictIds: ['a', 'b', 'c'], presentIds: [], overflowIds: [],
    });
  });

  test('Is not touched while there is nothing to add', () => {
    expect(plan({
      includedIds: ['a', 'b', 'c', 'd'], keptIds: ['a', 'b', 'c', 'd'], newIds: ['a'], limit: 3,
    })).toEqual({
      addIds: [], evictIds: [], presentIds: ['a'], overflowIds: [],
    });
  });

  test('Is not touched when the chats that are not pinned are too few to make room', () => {
    expect(plan({
      pinnedIds: [BOT, 'p1', 'p2'], includedIds: ['a'], keptIds: ['a'], newIds: ['e'], limit: 3,
    })).toEqual({
      addIds: [], evictIds: [], presentIds: [], overflowIds: ['e'],
    });
  });
});

describe('Chats in the order they make way', () => {
  const CHATS = [
    { chat_id: 1, added_at: 100, in_telegram: true },
    { chat_id: 2, added_at: 200, in_telegram: true },
    { chat_id: -3, added_at: 300, in_telegram: false },
  ];

  test('Stand in the order of the server while the app has not loaded them', () => {
    expect(orderChatsByListDate(CHATS, () => 0)).toEqual(['1', '2', '-3']);
  });

  test('A chat the list has moved up since the server heard of it is as new as the list takes it', () => {
    expect(orderChatsByListDate(CHATS, (id) => (id === '1' ? 250 : 0))).toEqual(['2', '1', '-3']);
    expect(orderChatsByListDate(CHATS, (id) => (id === '1' ? 999 : 0))).toEqual(['2', '-3', '1']);
  });

  test('A chat put into the folder later than anything was written there is as new as that', () => {
    expect(orderChatsByListDate(CHATS, (id) => (id === '-3' ? 50 : 10))).toEqual(['1', '2', '-3']);
  });

  test('Chats of one second stay in the order of the server', () => {
    const chats = [
      { chat_id: 5, added_at: 100, in_telegram: true },
      { chat_id: 4, added_at: 100, in_telegram: true },
    ];

    expect(orderChatsByListDate(chats, () => 0)).toEqual(['5', '4']);
    expect(orderChatsByListDate(chats, () => 100)).toEqual(['5', '4']);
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
