import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

type TestTab = { id: number; activeChatFolder: number };
type TestGlobal = { byTabId: Record<number, TestTab>; chatFolders: { byId: Record<number, object> } };

const mocks = vi.hoisted(() => ({
  global: undefined as unknown as TestGlobal,
  apiUpdate: vi.fn(),
  setGlobal: vi.fn(),
}));

vi.mock('../global', () => ({
  getGlobal: () => mocks.global,
  setGlobal: mocks.setGlobal,
  getActions: () => ({ apiUpdate: mocks.apiUpdate }),
}));
vi.mock('../util/establishMultitabRole', () => ({ getCurrentTabId: () => 1 }));

const FOLDER_ID = 7;
const FOLDER = { id: FOLDER_ID, title: { text: 'Re' } };

function buildGlobal(tabs: TestTab[]): TestGlobal {
  return {
    byTabId: Object.fromEntries(tabs.map((tab) => [tab.id, tab])),
    chatFolders: { byId: {} },
  };
}

// What the app does on the news of a folder that a tab has open
function moveTabToAllChats(tabId: number) {
  mocks.global = {
    ...mocks.global,
    chatFolders: { byId: { [FOLDER_ID]: FOLDER } },
    byTabId: { ...mocks.global.byTabId, [tabId]: { id: tabId, activeChatFolder: 0 } },
  };
}

async function show() {
  const { showFolderChange } = await import('./folderShow');
  showFolderChange(FOLDER_ID, FOLDER as never);
}

beforeEach(() => {
  mocks.apiUpdate.mockReset();
  mocks.apiUpdate.mockResolvedValue(undefined);
  mocks.setGlobal.mockReset();
  mocks.setGlobal.mockImplementation((global: TestGlobal) => {
    mocks.global = global;
  });
});

describe('A folder this client has changed', () => {
  test('The app is told at once, the way Telegram tells the other apps of the account', async () => {
    mocks.global = buildGlobal([{ id: 1, activeChatFolder: 0 }]);

    await show();

    expect(mocks.apiUpdate).toHaveBeenCalledWith(
      { '@type': 'updateChatFolder', id: FOLDER_ID, folder: FOLDER }, { forceSyncOnIOs: true },
    );
    // Nothing was moved, so nothing is put back
    expect(mocks.setGlobal).not.toHaveBeenCalled();
  });

  test('A tab the app has brought back to all the chats stays in the folder it had open', async () => {
    mocks.global = buildGlobal([
      { id: 1, activeChatFolder: 1 }, { id: 2, activeChatFolder: 3 }, { id: 3, activeChatFolder: 0 },
    ]);
    mocks.apiUpdate.mockImplementation(() => {
      moveTabToAllChats(1);
      return Promise.resolve();
    });

    const shown = show();
    await shown;

    expect(mocks.global.byTabId[1].activeChatFolder).toBe(1);
    expect(mocks.global.byTabId[2].activeChatFolder).toBe(3);
    expect(mocks.global.byTabId[3].activeChatFolder).toBe(0);
    // What the app has learned about the folder is kept
    expect(mocks.global.chatFolders.byId[FOLDER_ID]).toBe(FOLDER);
    expect(mocks.setGlobal).toHaveBeenCalledTimes(1);
  });

  test('The same when the app puts the news off until the action it is busy with ends', async () => {
    mocks.global = buildGlobal([{ id: 1, activeChatFolder: 2 }]);
    let finish!: () => void;
    mocks.apiUpdate.mockReturnValue(new Promise<void>((resolve) => {
      finish = resolve;
    }));

    await show();
    expect(mocks.setGlobal).not.toHaveBeenCalled();

    moveTabToAllChats(1);
    finish();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.global.byTabId[1].activeChatFolder).toBe(2);
  });

  test('A folder the seller has opened meanwhile is left open', async () => {
    mocks.global = buildGlobal([{ id: 1, activeChatFolder: 1 }]);
    mocks.apiUpdate.mockImplementation(() => {
      mocks.global = { ...mocks.global, byTabId: { 1: { id: 1, activeChatFolder: 4 } } };
      return Promise.resolve();
    });

    await show();
    await Promise.resolve();

    expect(mocks.global.byTabId[1].activeChatFolder).toBe(4);
    expect(mocks.setGlobal).not.toHaveBeenCalled();
  });

  test('A tab that was closed meanwhile is not brought back', async () => {
    mocks.global = buildGlobal([{ id: 1, activeChatFolder: 1 }, { id: 2, activeChatFolder: 1 }]);
    mocks.apiUpdate.mockImplementation(() => {
      mocks.global = { ...mocks.global, byTabId: { 1: { id: 1, activeChatFolder: 0 } } };
      return Promise.resolve();
    });

    await show();

    expect(mocks.global.byTabId).toEqual({ 1: { id: 1, activeChatFolder: 1 } });
  });
});
