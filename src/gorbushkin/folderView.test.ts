import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientSettings } from './types';

type TestGlobal = {
  currentUserId?: string;
  chatFolders: { byId: Record<number, { id: number; includedChatIds: string[] }> };
};

const mocks = vi.hoisted(() => ({
  global: {},
  setGlobal: vi.fn(),
}));

vi.mock('../global', () => ({
  getGlobal: () => mocks.global,
  setGlobal: (global: unknown) => {
    mocks.global = global;
    mocks.setGlobal(global);
  },
}));

const USER_ID = '1000';
const OTHER_USER_ID = '2000';
const FOLDER_ID = 2;
const FOLDER_KEY = `gb:folder:${USER_ID}`;
const OTHER_FOLDER_KEY = `gb:folder:${OTHER_USER_ID}`;
const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
  ingest_enabled: false,
  folder_enabled: true,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'week',
    week: { from: '09:00', to: '22:00' },
    days: {
      mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY,
    },
  },
};

// Every case loads the storage anew, and each copy of it listens to the window. The copies of the cases
// that have ended are taken off, or they would answer to the writes of the next ones.
const windowListeners: [string, EventListenerOrEventListenerObject][] = [];

function getGlobal() {
  return mocks.global as TestGlobal;
}

// The storage and the view are loaded together: the view listens to that very copy of the storage
async function load() {
  vi.resetModules();

  const storage = await import('./storage');
  const folderView = await import('./folderView');

  return { ...storage, ...folderView };
}

// What another tab of the browser does when it writes the view of its account
function writeFromAnotherTab(userId: string, folderId: number, extraChatIds: string[]) {
  const key = `gb:folder:${userId}`;
  localStorage.setItem(key, JSON.stringify({ userId, folderId, extraChatIds }));
  window.dispatchEvent(new StorageEvent('storage', { key }));
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();

  const addEventListener = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((
    type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions,
  ) => {
    windowListeners.push([type, listener]);
    addEventListener(type, listener, options);
  });

  mocks.global = {
    currentUserId: USER_ID,
    chatFolders: {
      byId: {
        [FOLDER_ID]: { id: FOLDER_ID, includedChatIds: ['701'] },
        3: { id: 3, includedChatIds: ['900'] },
      },
    },
  } satisfies TestGlobal;
});

afterEach(() => {
  vi.restoreAllMocks();
  windowListeners.forEach(([type, listener]) => window.removeEventListener(type, listener));
  windowListeners.length = 0;
});

describe('Chats of a folder', () => {
  test('Are the ones Telegram names, with the dialogs of the folder of the answers that it does not', async () => {
    const { addGbFolderChats, setGbFolderView } = await load();
    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['702', '703'] });

    expect(addGbFolderChats(FOLDER_ID, ['701'])).toEqual(['701', '702', '703']);
  });

  test('Are left as they are for any other folder, and for the folder of the answers with nothing to add', async () => {
    const { addGbFolderChats, setGbFolderView } = await load();
    const includedChatIds = ['900'];

    expect(addGbFolderChats(FOLDER_ID, includedChatIds)).toBe(includedChatIds);

    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['702'] });
    expect(addGbFolderChats(3, includedChatIds)).toBe(includedChatIds);

    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: [] });
    expect(addGbFolderChats(FOLDER_ID, includedChatIds)).toBe(includedChatIds);
  });

  test('Are read from what the browser has kept since the last time', async () => {
    localStorage.setItem(FOLDER_KEY, JSON.stringify({ userId: USER_ID, folderId: FOLDER_ID, extraChatIds: ['702'] }));
    const { addGbFolderChats } = await load();

    expect(addGbFolderChats(FOLDER_ID, ['701'])).toEqual(['701', '702']);
  });

  test('Never come from what was kept for another account, which keeps it', async () => {
    const stored = JSON.stringify({ userId: OTHER_USER_ID, folderId: FOLDER_ID, extraChatIds: ['702'] });
    localStorage.setItem(OTHER_FOLDER_KEY, stored);
    const { addGbFolderChats } = await load();

    expect(addGbFolderChats(FOLDER_ID, ['701'])).toEqual(['701']);
    // A tab of this account used to drop what the other one had kept
    expect(localStorage.getItem(OTHER_FOLDER_KEY)).toBe(stored);
  });

  test('Are none before the login', async () => {
    getGlobal().currentUserId = undefined;
    localStorage.setItem(FOLDER_KEY, JSON.stringify({ userId: USER_ID, folderId: FOLDER_ID, extraChatIds: ['702'] }));
    const { addGbFolderChats, getGbFolderId } = await load();

    expect(addGbFolderChats(FOLDER_ID, ['701'])).toEqual(['701']);
    expect(getGbFolderId()).toBeUndefined();
  });
});

describe('New list of the dialogs', () => {
  test('Makes the app build the folder anew, and only that folder', async () => {
    const { setGbFolderView } = await load();
    const before = getGlobal().chatFolders.byId;

    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['702'] });

    expect(mocks.setGlobal).toHaveBeenCalledTimes(1);
    const after = getGlobal().chatFolders.byId;
    // Another object with the same contents: the other tabs are sent what differs, and nothing does
    expect(after[FOLDER_ID]).not.toBe(before[FOLDER_ID]);
    expect(after[FOLDER_ID]).toEqual(before[FOLDER_ID]);
    expect(after[3]).toBe(before[3]);
  });

  test('Is no news when it is the same list', async () => {
    const { setGbFolderView } = await load();
    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['702'] });

    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['702'] });

    expect(mocks.setGlobal).toHaveBeenCalledTimes(1);
  });

  test('Builds both folders anew when the folder of the answers is another one now', async () => {
    const { setGbFolderView, addGbFolderChats } = await load();
    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['702'] });
    const before = getGlobal().chatFolders.byId;

    setGbFolderView(USER_ID, { folderId: 3, extraChatIds: ['702'] });

    const after = getGlobal().chatFolders.byId;
    expect(after[FOLDER_ID]).not.toBe(before[FOLDER_ID]);
    expect(after[3]).not.toBe(before[3]);
    expect(addGbFolderChats(FOLDER_ID, ['701'])).toEqual(['701']);
    expect(addGbFolderChats(3, ['900'])).toEqual(['900', '702']);
  });

  test('Touches nothing in the app when Telegram has no such folder', async () => {
    const { setGbFolderView } = await load();

    setGbFolderView(USER_ID, { folderId: 9, extraChatIds: ['702'] });

    expect(mocks.setGlobal).not.toHaveBeenCalled();
  });

  test('Reaches a tab that did not write it', async () => {
    const { addGbFolderChats } = await load();
    // The tab looks at the folder for the first time, and from then on listens to the storage
    expect(addGbFolderChats(FOLDER_ID, ['701'])).toEqual(['701']);

    writeFromAnotherTab(USER_ID, FOLDER_ID, ['702']);

    expect(addGbFolderChats(FOLDER_ID, ['701'])).toEqual(['701', '702']);
    expect(mocks.setGlobal).toHaveBeenCalledTimes(1);
  });

  test('Is none of this tab\'s when a tab of another account has written its own', async () => {
    const { addGbFolderChats, setGbFolderView } = await load();
    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['702'] });
    mocks.setGlobal.mockClear();

    writeFromAnotherTab(OTHER_USER_ID, FOLDER_ID, ['801']);

    expect(addGbFolderChats(FOLDER_ID, ['701'])).toEqual(['701', '702']);
    expect(mocks.setGlobal).not.toHaveBeenCalled();
  });
});

describe('Folder the seller changes by hand', () => {
  test('Is the folder of the answers whether it is switched on or not', async () => {
    const { getGbFolderId, setGbFolderView, setCachedSettings } = await load();
    expect(getGbFolderId()).toBeUndefined();

    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: [] });
    expect(getGbFolderId()).toBe(FOLDER_ID);

    setCachedSettings(USER_ID, SETTINGS);
    expect(getGbFolderId()).toBe(FOLDER_ID);

    // Switched off, the folder stays in Telegram with everything this client shows in it
    setCachedSettings(USER_ID, { ...SETTINGS, folder_enabled: false });
    expect(getGbFolderId()).toBe(FOLDER_ID);
  });

  test('Is none for another account of the browser', async () => {
    const { getGbFolderId, getIsGbFolderExtraChat, setGbFolderView } = await load();
    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['801'] });

    getGlobal().currentUserId = OTHER_USER_ID;

    expect(getGbFolderId()).toBeUndefined();
    expect(getIsGbFolderExtraChat('801')).toBe(false);
  });

  test('Tells the dialogs it is only shown with from the ones Telegram names', async () => {
    const { getIsGbFolderExtraChat, setGbFolderView } = await load();
    expect(getIsGbFolderExtraChat('801')).toBe(false);

    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: ['801'] });

    expect(getIsGbFolderExtraChat('801')).toBe(true);
    expect(getIsGbFolderExtraChat('701')).toBe(false);

    setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: [] });
    expect(getIsGbFolderExtraChat('801')).toBe(false);
  });
});
