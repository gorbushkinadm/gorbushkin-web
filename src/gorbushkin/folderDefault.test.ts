import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

type TestGlobal = {
  byTabId?: Record<number, { activeChatFolder: number }>;
  currentUserId?: string;
  auth: { state?: string };
  chatFolders: { orderedIds?: number[]; byId: Record<number, object> };
};

const mocks = vi.hoisted(() => ({
  globalCallbacks: [] as ((global: unknown) => void)[],
  storageListeners: [] as ((userId?: string) => void)[],
  state: undefined as unknown as TestGlobal,
  settings: undefined as { folder_enabled?: boolean | 'unasked' } | undefined,
  folderId: undefined as number | undefined,
  limit: 10,
  setActiveChatFolder: vi.fn(),
  getCachedSettings: vi.fn(),
}));

vi.mock('../lib/teact/teactn', () => ({
  addCallback: (cb: (global: unknown) => void) => {
    mocks.globalCallbacks.push(cb);
  },
  removeCallback: (cb: (global: unknown) => void) => {
    mocks.globalCallbacks.splice(mocks.globalCallbacks.indexOf(cb), 1);
  },
}));
vi.mock('../global', () => ({
  getGlobal: () => mocks.state,
  getActions: () => ({ setActiveChatFolder: mocks.setActiveChatFolder }),
}));
vi.mock('../global/selectors', () => ({
  selectTabState: (global: TestGlobal, tabId: number) => global.byTabId![tabId],
}));
vi.mock('../global/selectors/limits', () => ({ selectCurrentLimit: () => mocks.limit }));
vi.mock('../util/establishMultitabRole', () => ({ getCurrentTabId: () => 1 }));
vi.mock('./folderView', () => ({ getGbFolderId: () => mocks.folderId }));
vi.mock('./storage', () => ({
  addFolderViewStorageListener: (listener: (userId?: string) => void) => {
    mocks.storageListeners.push(listener);
  },
  getCachedSettings: mocks.getCachedSettings,
}));

const USER_ID = '1000';
const FOLDER_ID = 7;
const FOLLOW_MS = 20000;
// "All chats", the folder of the answers and two folders of the seller's own
const ORDERED_IDS = [0, FOLDER_ID, 3, 4];

function buildState(overrides: Partial<TestGlobal> = {}, activeChatFolder = 0): TestGlobal {
  return {
    byTabId: { 1: { activeChatFolder } },
    currentUserId: USER_ID,
    auth: { state: 'authorizationStateReady' },
    chatFolders: { orderedIds: ORDERED_IDS, byId: { [FOLDER_ID]: {}, 3: {}, 4: {} } },
    ...overrides,
  };
}

// The app takes the action at once, as the real one does
function setState(state: TestGlobal) {
  mocks.state = state;
  [...mocks.globalCallbacks].forEach((cb) => cb(mocks.state));
}

// A write of the account of the tab, unless another one is named
function writeStorage(userId = USER_ID) {
  mocks.storageListeners.forEach((listener) => listener(userId));
}

async function init(state = buildState()) {
  vi.resetModules();
  mocks.globalCallbacks.length = 0;
  mocks.storageListeners.length = 0;
  mocks.state = state;

  const { initFolderDefault } = await import('./folderDefault');
  initFolderDefault();
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.settings = { folder_enabled: true };
  mocks.folderId = FOLDER_ID;
  mocks.limit = 10;
  mocks.setActiveChatFolder.mockReset();
  mocks.setActiveChatFolder.mockImplementation(({ activeChatFolder }: { activeChatFolder: number }) => {
    mocks.state = { ...mocks.state, byTabId: { 1: { activeChatFolder } } };
  });
  mocks.getCachedSettings.mockReset();
  mocks.getCachedSettings.mockImplementation(() => mocks.settings);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('The folder a tab opens with', () => {
  test('The folder of the answers, where it stands among the folders', async () => {
    await init();

    expect(mocks.setActiveChatFolder).toHaveBeenCalledTimes(1);
    expect(mocks.setActiveChatFolder).toHaveBeenCalledWith({ activeChatFolder: 1 });
  });

  test('Wherever the seller has moved it', async () => {
    await init(buildState({
      chatFolders: { orderedIds: [3, 0, 4, FOLDER_ID], byId: { [FOLDER_ID]: {}, 3: {}, 4: {} } },
    }));

    expect(mocks.setActiveChatFolder).toHaveBeenCalledWith({ activeChatFolder: 3 });
  });

  test('Once: a tab that already shows it is left alone', async () => {
    await init();
    setState({ ...mocks.state });
    setState({ ...mocks.state });

    expect(mocks.setActiveChatFolder).toHaveBeenCalledTimes(1);
  });

  test('Waits for the account and for its folders', async () => {
    await init(buildState({ chatFolders: { byId: {} } }));
    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();

    // The state is empty until the app has loaded it
    setState({ auth: {}, chatFolders: { byId: {} } });
    setState(buildState({ auth: { state: 'authorizationStateWaitPassword' } }));
    setState(buildState({ currentUserId: undefined }));
    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();

    setState(buildState());
    expect(mocks.setActiveChatFolder).toHaveBeenCalledWith({ activeChatFolder: 1 });
  });

  test.each([
    ['switched off', false],
    ['never agreed to', 'unasked' as const],
    ['unknown to the server', undefined],
  ])('Not when the folder is %s', async (name, isFolderEnabled) => {
    mocks.settings = { folder_enabled: isFolderEnabled };
    await init();
    vi.advanceTimersByTime(FOLLOW_MS);

    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();
  });

  test('Not when the browser keeps no settings of the account', async () => {
    mocks.settings = undefined;
    await init();

    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();
  });

  test('Not when nobody has made the folder', async () => {
    mocks.folderId = undefined;
    await init();

    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();
  });

  test('Not when the folder was removed in Telegram', async () => {
    await init(buildState({ chatFolders: { orderedIds: [0, 3, 4], byId: { 3: {}, 4: {} } } }));

    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();
  });

  test('Not when the folder is over the limit of the account', async () => {
    mocks.limit = 1;
    await init();

    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();
  });

  test('The settings are read once, not on every change of the state', async () => {
    await init();
    for (let i = 0; i < 20; i++) setState({ ...mocks.state });

    expect(mocks.getCachedSettings).toHaveBeenCalledTimes(1);
  });

  test('What a tab of another account writes is not this account\'s: nothing is read again', async () => {
    await init();

    writeStorage('2000');
    expect(mocks.getCachedSettings).toHaveBeenCalledTimes(1);

    writeStorage();
    expect(mocks.getCachedSettings).toHaveBeenCalledTimes(2);
  });
});

describe('A copy that was out of date', () => {
  test('The folder is opened when the service learns that the seller keeps one', async () => {
    mocks.settings = undefined;
    mocks.folderId = undefined;
    await init();

    mocks.settings = { folder_enabled: true };
    writeStorage();
    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();

    mocks.folderId = FOLDER_ID;
    writeStorage();
    expect(mocks.setActiveChatFolder).toHaveBeenCalledWith({ activeChatFolder: 1 });
  });

  test('The list of folders the app kept had a folder Telegram no longer has', async () => {
    await init();
    expect(mocks.setActiveChatFolder).toHaveBeenLastCalledWith({ activeChatFolder: 1 });

    // Another folder now stands where the removed one was
    setState({ ...mocks.state, chatFolders: { orderedIds: [0, 3, 4], byId: { 3: {}, 4: {} } } });

    expect(mocks.setActiveChatFolder).toHaveBeenLastCalledWith({ activeChatFolder: 0 });
  });

  test('The folder was made anew and stands elsewhere', async () => {
    await init();

    mocks.folderId = 9;
    setState({ ...mocks.state, chatFolders: { orderedIds: [0, 3, 4, 9], byId: { 3: {}, 4: {}, 9: {} } } });
    writeStorage();

    expect(mocks.setActiveChatFolder).toHaveBeenLastCalledWith({ activeChatFolder: 3 });
  });

  test('The seller has switched the folder off in another browser', async () => {
    await init();

    mocks.settings = { folder_enabled: false };
    writeStorage();

    expect(mocks.setActiveChatFolder).toHaveBeenLastCalledWith({ activeChatFolder: 0 });
  });

  test('The id of the folder belongs to another folder now', async () => {
    await init();

    // The service has found that the folder under the kept id is not the one of the answers
    mocks.folderId = undefined;
    writeStorage();

    expect(mocks.setActiveChatFolder).toHaveBeenLastCalledWith({ activeChatFolder: 0 });
  });
});

describe('The choice is the seller\'s', () => {
  test('A folder the seller has opened is not closed', async () => {
    await init();

    setState({ ...mocks.state, byTabId: { 1: { activeChatFolder: 2 } } });
    mocks.settings = { folder_enabled: false };
    writeStorage();
    setState({ ...mocks.state });

    expect(mocks.setActiveChatFolder).toHaveBeenCalledTimes(1);
    expect(mocks.globalCallbacks).toHaveLength(0);
  });

  test('A seller who went to another folder before anything was known stays there', async () => {
    mocks.folderId = undefined;
    await init(buildState({}, 2));

    mocks.folderId = FOLDER_ID;
    writeStorage();

    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();
  });

  test('A seller who has gone back to all the chats is not brought to the folder again', async () => {
    await init();

    setState({ ...mocks.state, byTabId: { 1: { activeChatFolder: 0 } } });
    setState({ ...mocks.state });
    writeStorage();

    expect(mocks.setActiveChatFolder).toHaveBeenCalledTimes(1);
  });

  test('Nothing is opened or closed after the first seconds of the tab', async () => {
    mocks.folderId = undefined;
    await init();

    vi.advanceTimersByTime(FOLLOW_MS);
    mocks.folderId = FOLDER_ID;
    writeStorage();
    setState({ ...mocks.state });

    expect(mocks.setActiveChatFolder).not.toHaveBeenCalled();
    expect(mocks.globalCallbacks).toHaveLength(0);
  });

  test('The seconds are counted from the moment the folders are known', async () => {
    mocks.folderId = undefined;
    await init(buildState({ chatFolders: { byId: {} } }));

    vi.advanceTimersByTime(FOLLOW_MS * 2);
    setState(buildState());
    vi.advanceTimersByTime(FOLLOW_MS - 1);
    mocks.folderId = FOLDER_ID;
    writeStorage();

    expect(mocks.setActiveChatFolder).toHaveBeenCalledWith({ activeChatFolder: 1 });
  });
});
