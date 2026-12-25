import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type {
  GbClientSettings, GbFolder, GbFolderChat, GbFolderUpdate,
} from './types';

import { pickFolderId } from './folderId';

type TestFolder = {
  id: number;
  title: { text: string };
  pinnedChatIds?: string[];
  includedChatIds: string[];
  excludedChatIds: string[];
  isChatList?: true;
};

type TestPeer = {
  id: string;
  accessHash?: string;
};

const mocks = vi.hoisted(() => ({
  BOT: { id: '555', accessHash: '55' },
  addJournalEntry: vi.fn(),
  apiUpdate: vi.fn(),
  callApi: vi.fn(),
  // The groups and channels the app knows
  chats: {},
  fetchChatByUsername: vi.fn(),
  fetchFolder: vi.fn(),
  getIsOnline: vi.fn(),
  getJwt: vi.fn(),
  getServerSettings: vi.fn(),
  global: { currentUserId: '1000', chatFolders: { byId: {} } },
  // The time the list of chats orders a chat by
  listDates: {},
  limits: {},
  noteSettingsChange: vi.fn(),
  onlineListeners: [] as (() => void)[],
  refreshServerState: vi.fn(),
  remoteViewListeners: [] as ((userId?: string) => void)[],
  serverStateListeners: [] as (() => void)[],
  setGbFolderView: vi.fn(),
  updateFolder: vi.fn(),
  users: {},
}));

vi.mock('../global', () => ({
  getGlobal: () => mocks.global,
  getActions: () => ({ apiUpdate: mocks.apiUpdate }),
}));
vi.mock('./folderShow', () => ({
  // The app is told about the folder, and that is all these tests look at
  showFolderChange: (id: number, folder: unknown) => mocks.apiUpdate({ '@type': 'updateChatFolder', id, folder }),
}));
vi.mock('../global/actions/api/chats', () => ({ fetchChatByUsername: mocks.fetchChatByUsername }));
vi.mock('../global/selectors', () => ({
  selectBot: (_: unknown, id: string) => (id === mocks.BOT.id ? mocks.BOT : undefined),
  selectChat: (_: unknown, id: string) => mocks.chats[id],
  selectUser: (_: unknown, id: string) => mocks.users[id],
}));
vi.mock('./chatDate', () => ({ selectChatListDate: (_: unknown, id: string) => mocks.listDates[id] ?? 0 }));
vi.mock('../global/selectors/limits', () => ({
  selectCurrentLimit: (_: unknown, limit: string) => mocks.limits[limit],
}));
vi.mock('../api/gramjs', () => ({ callApi: mocks.callApi }));
vi.mock('./backend', () => ({ fetchFolder: mocks.fetchFolder, updateFolder: mocks.updateFolder }));
vi.mock('./config', () => ({ GB_BOT_USERNAMES: ['gorbushkin_bot'] }));
vi.mock('./folderView', () => ({ setGbFolderView: mocks.setGbFolderView }));
vi.mock('./journal', () => ({ addJournalEntry: mocks.addJournalEntry }));
vi.mock('./lifecycle', () => ({
  addOnlineListener: (listener: () => void) => {
    mocks.onlineListeners.push(listener);
  },
  getIsOnline: mocks.getIsOnline,
}));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./serverState', () => ({
  addServerStateListener: (listener: () => void) => {
    mocks.serverStateListeners.push(listener);
  },
  getServerSettings: mocks.getServerSettings,
  noteSettingsChange: mocks.noteSettingsChange,
  refreshServerState: mocks.refreshServerState,
}));
vi.mock('./bots', () => ({ selectIsGbBot: (_: unknown, id: string) => id === mocks.BOT.id }));
vi.mock('./storage', () => ({
  addFolderViewRemoteListener: (listener: (userId?: string) => void) => {
    mocks.remoteViewListeners.push(listener);
  },
  getJwt: mocks.getJwt,
}));

const USER_ID = '1000';
// A folder made before the client had numbers of its own (`folderId.ts`), and the number a new one gets
const FOLDER_ID = 2;
const NEW_FOLDER_ID = 100;
const TITLE = '🤖Re';
const EMOTICON = '✅';
const FLUSH_DELAY_MS = 20000;
const RECHECK_DELAY_MS = 30000;
const MINUTE_MS = 60000;
// How long the folder is not asked for again after Telegram has had no room for it
const NO_ROOM_RETRY_MS = 60 * MINUTE_MS;

// The folders Telegram has
let telegram: Record<number, TestFolder>;
// What the server of the module keeps. It follows the rules of the real one (`docs/client-api.md` of the bot).
let server: { folderId?: number; rows: GbFolderChat[]; clock: number };
let settings: Pick<GbClientSettings, 'folder_enabled'>;
// Reports to the server and requests to Telegram, in the order they were made
let log: string[];
let createError: { message: string } | undefined;
let editError: { message: string } | undefined;

function readServer(): GbFolder {
  return {
    folder_id: server.folderId,
    chats: [...server.rows]
      .sort((a, b) => a.added_at - b.added_at || a.chat_id - b.chat_id)
      .map((row) => ({ ...row })),
  };
}

function applyServerUpdate(update: GbFolderUpdate): GbFolder {
  log.push(`server:${JSON.stringify(update)}`);

  if (update.forget) {
    server.folderId = undefined;
    server.rows = [];
    if (update.disable) settings.folder_enabled = false;

    return readServer();
  }

  // The first browser to name a folder wins
  server.folderId ??= update.folder_id;
  if (server.folderId === undefined) return readServer();

  const removed = new Set(update.removed);
  const missing = new Set(update.missing);
  server.rows = server.rows.filter((row) => (
    !removed.has(row.chat_id) && !(missing.has(row.chat_id) && row.in_telegram)
  ));

  (update.chats || []).forEach(({ chat_id: chatId, in_telegram: isInTelegram, fresh: isFresh }) => {
    const row = server.rows.find((item) => item.chat_id === chatId);
    if (!row) {
      server.rows.push({ chat_id: chatId, in_telegram: isInTelegram, added_at: ++server.clock });
      return;
    }

    row.in_telegram = isInTelegram;
    if (isFresh) row.added_at = ++server.clock;
  });

  return readServer();
}

function callTelegram(name: string, payload?: unknown) {
  log.push(`telegram:${name}`);

  switch (name) {
    case 'fetchChatFolders':
      return Promise.resolve({ byId: { ...telegram }, orderedIds: [0, ...Object.keys(telegram).map(Number)] });

    case 'createGbChatFolder': {
      if (createError) return Promise.reject(createError);

      const { title, pinnedPeer } = payload as { title: string; pinnedPeer: TestPeer };
      const id = pickFolderId(Object.keys(telegram).map(Number));
      const folder: TestFolder = {
        id, title: { text: title }, pinnedChatIds: [pinnedPeer.id], includedChatIds: [], excludedChatIds: [],
      };
      telegram[id] = folder;

      return Promise.resolve({ id, folder, orderedIds: [0, id] });
    }

    case 'editGbChatFolder': {
      if (editError) return Promise.reject(editError);

      const { id, addPeers, evictIds } = payload as { id: number; addPeers: TestPeer[]; evictIds: string[] };
      const folder = telegram[id];
      if (!folder) return Promise.resolve(undefined);

      const includedChatIds = folder.includedChatIds.filter((chatId) => !evictIds.includes(chatId));
      addPeers.forEach((peer) => {
        if (peer.accessHash && !includedChatIds.includes(peer.id)) includedChatIds.push(peer.id);
      });
      telegram[id] = { ...folder, includedChatIds };

      return Promise.resolve(telegram[id]);
    }

    case 'deleteChatFolder':
      delete telegram[payload as number];
      return Promise.resolve(true);

    default:
      return Promise.reject(new Error(`Unexpected method ${name}`));
  }
}

// A folder of the answers made earlier, with these dialogs in it
function haveFolder(includedChatIds: string[] = []) {
  telegram[FOLDER_ID] = {
    id: FOLDER_ID, title: { text: TITLE }, pinnedChatIds: [mocks.BOT.id], includedChatIds, excludedChatIds: [],
  };
  mocks.global.chatFolders.byId[FOLDER_ID] = telegram[FOLDER_ID];
  server.folderId = FOLDER_ID;
}

// A dialog the server remembers as answered in, the oldest first
function remember(chatId: number, isInTelegram = true) {
  server.rows.push({ chat_id: chatId, in_telegram: isInTelegram, added_at: ++server.clock });
}

function knowUsers(...ids: string[]) {
  ids.forEach((id) => {
    mocks.users[id] = { id, accessHash: `hash${id}` };
  });
}

function getView() {
  return mocks.setGbFolderView.mock.lastCall?.[1] as { folderId?: number; extraChatIds: string[] } | undefined;
}

function getCallCount(name: string) {
  return log.filter((line) => line === `telegram:${name}`).length;
}

function getJournalStatuses() {
  return mocks.addJournalEntry.mock.calls.map(([, entry]) => (entry as { status: string }).status);
}

async function load() {
  vi.resetModules();
  mocks.serverStateListeners.length = 0;
  mocks.onlineListeners.length = 0;
  mocks.remoteViewListeners.length = 0;

  return import('./folder');
}

async function start() {
  const folder = await load();
  folder.startFolder();
  await flush();

  return folder;
}

const flush = () => vi.advanceTimersByTimeAsync(0);

// The settings were read again, which happens every few minutes and after every save
async function refresh() {
  mocks.serverStateListeners.forEach((listener) => listener());
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();

  telegram = {};
  server = { rows: [], clock: 0 };
  settings = { folder_enabled: true };
  log = [];
  createError = undefined;
  editError = undefined;

  mocks.global = { currentUserId: USER_ID, chatFolders: { byId: {} } };
  mocks.limits = { dialogFilters: 11, dialogFiltersChats: 100 };
  mocks.users = {};
  mocks.chats = {};
  mocks.listDates = {};

  mocks.getIsOnline.mockReturnValue(true);
  mocks.getJwt.mockReturnValue('jwt');
  mocks.getServerSettings.mockImplementation(() => ({ ...settings }));
  mocks.refreshServerState.mockImplementation(() => {
    mocks.serverStateListeners.forEach((listener) => listener());
    return Promise.resolve();
  });
  mocks.fetchChatByUsername.mockResolvedValue({ id: mocks.BOT.id });
  mocks.fetchFolder.mockImplementation(() => Promise.resolve(readServer()));
  mocks.updateFolder.mockImplementation((update: GbFolderUpdate) => Promise.resolve(applyServerUpdate(update)));
  mocks.callApi.mockImplementation(callTelegram);
  // The app keeps the folders it is told about
  mocks.apiUpdate.mockImplementation((update: { '@type': string; id: number; folder: unknown }) => {
    if (update['@type'] === 'updateChatFolder') mocks.global.chatFolders.byId[update.id] = update.folder;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Seller’s switch', () => {
  test.each([
    ['has not been asked yet', 'unasked' as const],
    ['is served by a server that knows no folders', undefined],
  ])('Nothing is asked or made while the seller %s', async (_, isFolderEnabled) => {
    settings.folder_enabled = isFolderEnabled;
    const { getFolderState } = await start();

    expect(mocks.fetchFolder).not.toHaveBeenCalled();
    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(getFolderState()).toEqual({ status: 'off' });
  });

  test('Switched off, leaves the folder as it is and adds nothing to it', async () => {
    settings.folder_enabled = false;
    haveFolder(['701']);
    remember(701);
    remember(702, false);
    knowUsers('703');

    const { getFolderState, noteAnsweredChat } = await start();

    expect(getFolderState()).toEqual({ status: 'off' });
    // The seller still sees in the folder every dialog it had
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['702'] });

    noteAnsweredChat('703');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(mocks.updateFolder).not.toHaveBeenCalled();
    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701']);
  });

  test('Switched off with no folder ever made, does not look into Telegram', async () => {
    settings.folder_enabled = false;
    const { getFolderState } = await start();

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(getFolderState()).toEqual({ status: 'off' });
    expect(getView()).toEqual({ folderId: undefined, extraChatIds: [] });
  });

  test('Is waited for by an account that is not bound or has no connection', async () => {
    mocks.getIsOnline.mockReturnValue(false);
    const { getFolderState } = await start();

    expect(mocks.fetchFolder).not.toHaveBeenCalled();
    expect(getFolderState()).toEqual({ status: 'waiting' });

    mocks.getIsOnline.mockReturnValue(true);
    mocks.getJwt.mockReturnValue(undefined);
    mocks.onlineListeners.forEach((listener) => listener());
    await flush();
    expect(mocks.fetchFolder).not.toHaveBeenCalled();

    mocks.getJwt.mockReturnValue('jwt');
    await refresh();
    expect(getFolderState()).toEqual({ status: 'ready' });
  });
});

describe('Making the folder', () => {
  test('Makes it with the bot pinned, tells the app and the server, and writes it down', async () => {
    const { getFolderState } = await start();

    expect(mocks.callApi).toHaveBeenCalledWith('createGbChatFolder', {
      title: TITLE, emoticon: EMOTICON, pinnedPeer: mocks.BOT,
    });
    expect(telegram[NEW_FOLDER_ID]).toMatchObject({ title: { text: TITLE }, pinnedChatIds: [mocks.BOT.id] });
    expect(server.folderId).toBe(NEW_FOLDER_ID);

    // Telegram tells the other apps of the account, and this one learns from its own request
    expect(mocks.apiUpdate).toHaveBeenCalledWith({
      '@type': 'updateChatFolder', id: NEW_FOLDER_ID, folder: telegram[NEW_FOLDER_ID],
    });
    expect(mocks.apiUpdate).toHaveBeenCalledWith({ '@type': 'updateChatFoldersOrder', orderedIds: [0, NEW_FOLDER_ID] });

    expect(getJournalStatuses()).toEqual(['created']);
    expect(getView()).toEqual({ folderId: NEW_FOLDER_ID, extraChatIds: [] });
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  test('Makes it once', async () => {
    await start();
    await refresh();
    await refresh();

    expect(getCallCount('createGbChatFolder')).toBe(1);
    expect(getJournalStatuses()).toEqual(['created']);
  });

  test('Gives it a number the apps of Telegram do not come to, next to the seller’s own folders', async () => {
    telegram[2] = {
      id: 2, title: { text: 'Работа' }, includedChatIds: [], excludedChatIds: [],
    };
    // An iPhone picks a number by lot
    telegram[100] = {
      id: 100, title: { text: 'Семья' }, includedChatIds: [], excludedChatIds: [],
    };
    await start();

    expect(server.folderId).toBe(101);
    expect(telegram[2].title.text).toBe('Работа');
    expect(telegram[100].title.text).toBe('Семья');
  });

  // The request to Telegram went through, and the one to the server did not
  test('Takes a folder it made before and did not get to tell the server about', async () => {
    telegram[4] = {
      id: 4, title: { text: TITLE }, pinnedChatIds: [mocks.BOT.id], includedChatIds: ['900'], excludedChatIds: [],
    };
    await start();

    expect(getCallCount('createGbChatFolder')).toBe(0);
    expect(server.folderId).toBe(4);
    expect(getJournalStatuses()).toEqual([]);
    expect(telegram[4].includedChatIds).toEqual(['900']);
  });

  test.each([
    ['without the bot pinned', { pinnedChatIds: ['900'] }],
    ['shared by a link', { pinnedChatIds: ['555'], isChatList: true as const }],
  ])('Does not take for its own a folder of the same name %s', async (_, fields) => {
    telegram[4] = {
      id: 4, title: { text: TITLE }, includedChatIds: [], excludedChatIds: [], ...fields,
    };
    await start();

    expect(getCallCount('createGbChatFolder')).toBe(1);
    expect(server.folderId).toBe(NEW_FOLDER_ID);
  });

  test('Says that Telegram has no room for one more folder, once, and tries again later', async () => {
    // Two folders, which is as many as the app itself lets the seller make
    mocks.limits.dialogFilters = 2;
    telegram[2] = {
      id: 2, title: { text: 'Работа' }, includedChatIds: [], excludedChatIds: [],
    };
    telegram[3] = {
      id: 3, title: { text: 'Семья' }, includedChatIds: [], excludedChatIds: [],
    };

    const { getFolderState } = await start();
    await refresh();

    expect(getCallCount('createGbChatFolder')).toBe(0);
    expect(getFolderState()).toEqual({ status: 'noRoom', detail: undefined });
    expect(getJournalStatuses()).toEqual(['noRoom']);
    expect(server.folderId).toBeUndefined();

    // The seller has removed one of their folders
    delete telegram[3];
    await refresh();

    expect(getFolderState()).toEqual({ status: 'ready' });
    expect(server.folderId).toBe(NEW_FOLDER_ID);
    expect(getJournalStatuses()).toEqual(['noRoom', 'created']);
  });

  test.each([
    ['DIALOG_FILTERS_TOO_MUCH', 'noRoom'],
    ['FLOOD_WAIT_30', 'failed'],
  ])('Tells what Telegram answered when it refuses with %s', async (message, status) => {
    createError = { message };
    const { getFolderState } = await start();

    expect(getFolderState()).toEqual({ status, detail: message });
    expect(mocks.addJournalEntry).toHaveBeenCalledWith(USER_ID, expect.objectContaining({
      type: 'folder', status, detail: message,
    }));
    expect(server.folderId).toBeUndefined();

    // Not asked for again by the next look, and made once the time has come
    createError = undefined;
    await refresh();
    expect(getFolderState()).toEqual({ status, detail: message });
    expect(getCallCount('createGbChatFolder')).toBe(1);

    await vi.advanceTimersByTimeAsync(NO_ROOM_RETRY_MS);
    await refresh();
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  // A seller without Premium who has all his ten folders had Telegram asked for the eleventh after every
  // answer and with every look at the settings, all day
  test('After Telegram has had no room, asks it again in an hour, whatever happens meanwhile', async () => {
    createError = { message: 'DIALOG_FILTERS_TOO_MUCH' };
    knowUsers('701');
    const { noteAnsweredChat, getFolderState } = await start();
    expect(getCallCount('createGbChatFolder')).toBe(1);

    await refresh();
    await refresh();
    noteAnsweredChat('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
    await vi.advanceTimersByTimeAsync(NO_ROOM_RETRY_MS - FLUSH_DELAY_MS - 1);
    await refresh();
    expect(getCallCount('createGbChatFolder')).toBe(1);
    // Nor is the bot looked up again for a folder that is not being made
    expect(mocks.fetchChatByUsername).toHaveBeenCalledTimes(1);
    expect(getJournalStatuses()).toEqual(['noRoom']);

    await vi.advanceTimersByTimeAsync(1);
    await refresh();
    expect(getCallCount('createGbChatFolder')).toBe(2);
    expect(getFolderState()).toEqual({ status: 'noRoom', detail: 'DIALOG_FILTERS_TOO_MUCH' });

    // The dialog answered in meanwhile is in the folder as soon as there is one
    createError = undefined;
    await vi.advanceTimersByTimeAsync(NO_ROOM_RETRY_MS);
    await refresh();
    expect(getFolderState()).toEqual({ status: 'ready' });
    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual(['701']);
  });

  test('Asks at once when the seller has removed a folder of his own', async () => {
    createError = { message: 'DIALOG_FILTERS_TOO_MUCH' };
    telegram[5] = {
      id: 5, title: { text: 'Работа' }, includedChatIds: [], excludedChatIds: [],
    };
    const { handleFolderUpdate, getFolderState } = await start();
    expect(getCallCount('createGbChatFolder')).toBe(1);

    // Telegram tells of a folder that is gone, and there is room now
    createError = undefined;
    delete telegram[5];
    handleFolderUpdate(5, false);
    await flush();

    expect(getCallCount('createGbChatFolder')).toBe(2);
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  test('A folder that is gone while there was no refusal starts no look', async () => {
    telegram[5] = {
      id: 5, title: { text: 'Работа' }, includedChatIds: [], excludedChatIds: [],
    };
    const { handleFolderUpdate } = await start();
    const lookCount = getCallCount('fetchChatFolders');

    delete telegram[5];
    handleFolderUpdate(5, false);
    await flush();

    expect(getCallCount('fetchChatFolders')).toBe(lookCount);
  });

  test('Asks at once when the seller switches the folder off and on again', async () => {
    createError = { message: 'DIALOG_FILTERS_TOO_MUCH' };
    const { getFolderState } = await start();
    expect(getCallCount('createGbChatFolder')).toBe(1);

    settings.folder_enabled = false;
    await refresh();
    expect(getFolderState()).toEqual({ status: 'off' });

    createError = undefined;
    settings.folder_enabled = true;
    await refresh();
    expect(getCallCount('createGbChatFolder')).toBe(2);
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  test('After any other failure asks again in five minutes, then fifteen, then every thirty', async () => {
    createError = { message: 'FLOOD_WAIT_30' };
    await start();
    expect(getCallCount('createGbChatFolder')).toBe(1);

    for (const [index, minutes] of [5, 15, 30, 30].entries()) {
      await vi.advanceTimersByTimeAsync(minutes * MINUTE_MS - 1);
      await refresh();
      expect(getCallCount('createGbChatFolder')).toBe(index + 1);

      await vi.advanceTimersByTimeAsync(1);
      await refresh();
      expect(getCallCount('createGbChatFolder')).toBe(index + 2);
    }
    // Written to the journal once
    expect(getJournalStatuses()).toEqual(['failed']);
  });

  test('Makes none when the bot is not found', async () => {
    mocks.fetchChatByUsername.mockResolvedValue(undefined);
    const { getFolderState } = await start();

    expect(getCallCount('createGbChatFolder')).toBe(0);
    expect(getFolderState()).toEqual({ status: 'noBot' });
  });

  test('Removes its new folder when another browser of the seller was first with its own', async () => {
    const otherFolder: TestFolder = {
      id: 9, title: { text: TITLE }, pinnedChatIds: [mocks.BOT.id], includedChatIds: ['701'], excludedChatIds: [],
    };
    mocks.updateFolder.mockImplementationOnce((update: GbFolderUpdate) => {
      // Made and reported while this browser was making its own
      telegram[9] = otherFolder;
      server.folderId = 9;
      return Promise.resolve(applyServerUpdate(update));
    });

    const { getFolderState } = await start();

    expect(mocks.callApi).toHaveBeenCalledWith('deleteChatFolder', NEW_FOLDER_ID);
    expect(telegram[NEW_FOLDER_ID]).toBeUndefined();
    expect(server.folderId).toBe(9);
    expect(getJournalStatuses()).toEqual([]);
    expect(getView()).toEqual({ folderId: 9, extraChatIds: [] });
    expect(getFolderState()).toEqual({ status: 'ready' });
  });
});

describe('Answered dialog', () => {
  test('Is shown in the folder at once and gets into the folder of Telegram a little later', async () => {
    knowUsers('701');
    const { noteAnsweredChat } = await start();

    noteAnsweredChat('701');
    await flush();

    // The server knows, so a tab closed now loses nothing
    expect(server.rows).toEqual([{ chat_id: 701, in_telegram: false, added_at: 1 }]);
    expect(getView()).toEqual({ folderId: NEW_FOLDER_ID, extraChatIds: ['701'] });
    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual([]);

    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(mocks.callApi).toHaveBeenCalledWith('editGbChatFolder', {
      id: NEW_FOLDER_ID, addPeers: [{ id: '701', accessHash: 'hash701' }], evictIds: [],
    });
    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual(['701']);
    expect(mocks.apiUpdate).toHaveBeenLastCalledWith({
      '@type': 'updateChatFolder', id: NEW_FOLDER_ID, folder: telegram[NEW_FOLDER_ID],
    });
    expect(server.rows).toEqual([expect.objectContaining({ chat_id: 701, in_telegram: true })]);
    expect(getView()).toEqual({ folderId: NEW_FOLDER_ID, extraChatIds: [] });
  });

  test('Goes to Telegram in one request with the others answered in at about that time', async () => {
    knowUsers('701', '702', '703');
    const { noteAnsweredChat } = await start();

    noteAnsweredChat('701');
    await vi.advanceTimersByTimeAsync(5000);
    noteAnsweredChat('702');
    await vi.advanceTimersByTimeAsync(5000);
    noteAnsweredChat('703');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(getCallCount('editGbChatFolder')).toBe(1);
    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual(['701', '702', '703']);

    // And is not sent again by the next look, neither to Telegram nor to the server: there every report
    // of an answer makes the dialog the newest one
    const reportCount = mocks.updateFolder.mock.calls.length;
    const order = readServer().chats.map((chat) => chat.added_at);
    await refresh();

    expect(getCallCount('editGbChatFolder')).toBe(1);
    expect(mocks.updateFolder).toHaveBeenCalledTimes(reportCount);
    expect(readServer().chats.map((chat) => chat.added_at)).toEqual(order);
  });

  test('Answered in again, becomes the newest and asks Telegram for nothing', async () => {
    haveFolder(['701', '702']);
    remember(701);
    remember(702);
    const { noteAnsweredChat } = await start();

    noteAnsweredChat('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(mocks.updateFolder).toHaveBeenCalledWith({ chats: [{ chat_id: 701, in_telegram: true, fresh: true }] });
    expect(readServer().chats.map((chat) => chat.chat_id)).toEqual([702, 701]);
  });

  // Telegram takes a chat into a folder only with its key
  test('Stays in the folder of this client alone while the app has no key of the buyer', async () => {
    mocks.users['705'] = { id: '705' };
    const { noteAnsweredChat } = await start();

    noteAnsweredChat('705');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(server.rows).toEqual([expect.objectContaining({ chat_id: 705, in_telegram: false })]);
    expect(getView()).toEqual({ folderId: NEW_FOLDER_ID, extraChatIds: ['705'] });
  });

  test('Answered in before the folder is made, gets into it when it is', async () => {
    knowUsers('701');
    mocks.fetchChatByUsername.mockResolvedValue(undefined);
    const { noteAnsweredChat, getFolderState } = await start();
    expect(getFolderState()).toEqual({ status: 'noBot' });

    noteAnsweredChat('701');
    await flush();
    expect(mocks.updateFolder).not.toHaveBeenCalled();

    // The bot is looked for again in five minutes, and not with everything that happens before
    mocks.fetchChatByUsername.mockResolvedValue({ id: mocks.BOT.id });
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
    expect(telegram[NEW_FOLDER_ID]).toBeUndefined();

    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    await refresh();

    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual(['701']);
    expect(server.rows).toEqual([expect.objectContaining({ chat_id: 701, in_telegram: true })]);
  });

  test('Is tried again by the next look when Telegram did not take the change', async () => {
    knowUsers('701');
    const { noteAnsweredChat } = await start();

    editError = { message: 'FLOOD_WAIT_30' };
    noteAnsweredChat('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual([]);
    expect(getView()).toEqual({ folderId: NEW_FOLDER_ID, extraChatIds: ['701'] });

    editError = undefined;
    await refresh();

    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual(['701']);
    expect(getView()).toEqual({ folderId: NEW_FOLDER_ID, extraChatIds: [] });
  });

  test('A change Telegram refuses is told to the seller, written down once, and forgotten when it goes', async () => {
    knowUsers('701');
    const { noteAnsweredChat, getFolderState } = await start();
    mocks.addJournalEntry.mockClear();

    editError = { message: 'FILTER_INCLUDE_TOO_MUCH' };
    noteAnsweredChat('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
    await refresh();

    expect(getFolderState()).toEqual({ status: 'notSaved', detail: 'FILTER_INCLUDE_TOO_MUCH' });
    expect(getJournalStatuses()).toEqual(['notSaved']);
    expect(getView()).toEqual({ folderId: NEW_FOLDER_ID, extraChatIds: ['701'] });

    editError = undefined;
    await refresh();

    expect(getFolderState()).toEqual({ status: 'ready' });
    expect(getJournalStatuses()).toEqual(['notSaved']);
  });
});

describe('Full folder', () => {
  beforeEach(() => {
    // The bot and three dialogs
    mocks.limits.dialogFiltersChats = 4;
    knowUsers('701', '702', '703', '704', '705');
  });

  test('Gives up its oldest chat, which stays in the folder of this client', async () => {
    haveFolder(['701', '702', '703']);
    remember(701);
    remember(702);
    remember(703);
    const { noteAnsweredChat } = await start();

    noteAnsweredChat('704');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(mocks.callApi).toHaveBeenCalledWith('editGbChatFolder', {
      id: FOLDER_ID, addPeers: [{ id: '704', accessHash: 'hash704' }], evictIds: ['701'],
    });
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['702', '703', '704']);
    expect(readServer().chats).toEqual([
      expect.objectContaining({ chat_id: 701, in_telegram: false }),
      expect.objectContaining({ chat_id: 702, in_telegram: true }),
      expect.objectContaining({ chat_id: 703, in_telegram: true }),
      expect.objectContaining({ chat_id: 704, in_telegram: true }),
    ]);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['701'] });
  });

  // Marked after, a dialog taken out by a tab that closed right then would look like one the seller removed
  test('Tells the server that a dialog is moved out before it is', async () => {
    haveFolder(['701', '702', '703']);
    remember(701);
    remember(702);
    remember(703);
    const { noteAnsweredChat } = await start();

    noteAnsweredChat('704');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    const markIndex = log.findIndex((line) => (
      line.startsWith('server:') && line.includes('{"chat_id":701,"in_telegram":false}')
    ));
    expect(markIndex).toBeGreaterThan(-1);
    expect(markIndex).toBeLessThan(log.indexOf('telegram:editGbChatFolder'));
  });

  test('Gives up a chat the seller put there themselves when that one is the oldest', async () => {
    // The folder of Telegram names them in another order than they got there
    haveFolder(['701', '900', '702']);
    remember(900);
    remember(701);
    remember(702);
    const { noteAnsweredChat } = await start();

    noteAnsweredChat('704');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '702', '704']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['900'] });
  });

  test('Keeps a chat somebody has written in since, and gives up the next oldest one', async () => {
    haveFolder(['701', '702', '703']);
    remember(701);
    remember(702);
    remember(703);
    // The buyer has answered: later than anything the server knows of the three
    mocks.listDates['701'] = 1000;
    const { noteAnsweredChat } = await start();

    noteAnsweredChat('704');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '703', '704']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['702'] });
  });

  test('Gives up a chat of a folder the seller has filled in another app', async () => {
    haveFolder(['900', '901', '902']);
    const { noteAnsweredChat, getFolderState } = await start();

    noteAnsweredChat('704');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['901', '902', '704']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['900'] });
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  test('Keeps a new dialog in the folder of this client when all of the folder is pinned', async () => {
    haveFolder();
    telegram[FOLDER_ID].pinnedChatIds = [mocks.BOT.id, '900', '901', '902'];
    const { noteAnsweredChat, getFolderState } = await start();

    noteAnsweredChat('704');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(telegram[FOLDER_ID].pinnedChatIds).toEqual([mocks.BOT.id, '900', '901', '902']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['704'] });
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  test('Brings back a dialog moved out earlier when it is answered in again', async () => {
    haveFolder(['702', '703', '704']);
    remember(701, false);
    remember(702);
    remember(703);
    remember(704);
    const { noteAnsweredChat } = await start();
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['701'] });

    noteAnsweredChat('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['703', '704', '701']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['702'] });
  });

  test('Is put right by the next look when Telegram did not take the change', async () => {
    haveFolder(['701', '702', '703']);
    remember(701);
    remember(702);
    remember(703);
    const { noteAnsweredChat } = await start();

    editError = { message: 'FLOOD_WAIT_30' };
    noteAnsweredChat('704');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '702', '703']);

    editError = undefined;
    await refresh();

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['702', '703', '704']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['701'] });
  });
});

// Moved out of the folder of Telegram to make room, and shown in the folder by this client alone
describe('Chat moved out earlier', () => {
  beforeEach(() => {
    // The bot and three chats
    mocks.limits.dialogFiltersChats = 4;
    knowUsers('701', '702', '703', '704', '705');
  });

  test('Comes back when somebody writes there, and the oldest chat goes instead', async () => {
    haveFolder(['702', '703', '704']);
    remember(701, false);
    remember(702);
    remember(703);
    remember(704);
    const { noteNewMessage } = await start();
    expect(getCallCount('editGbChatFolder')).toBe(0);

    mocks.listDates['701'] = 1000;
    noteNewMessage('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(mocks.callApi).toHaveBeenCalledWith('editGbChatFolder', {
      id: FOLDER_ID, addPeers: [{ id: '701', accessHash: 'hash701' }], evictIds: ['702'],
    });
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['703', '704', '701']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['702'] });
  });

  test('Tells the server where the two chats are, and leaves it the time it had for them', async () => {
    haveFolder(['702', '703', '704']);
    remember(701, false);
    remember(702);
    remember(703);
    remember(704);
    const { noteNewMessage } = await start();
    mocks.updateFolder.mockClear();

    mocks.listDates['701'] = 1000;
    noteNewMessage('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(mocks.updateFolder.mock.calls.map(([update]) => update)).toEqual([
      { chats: [{ chat_id: 702, in_telegram: false }] },
      { chats: [{ chat_id: 701, in_telegram: true }] },
    ]);
    expect(readServer().chats.map((chat) => chat.chat_id)).toEqual([701, 702, 703, 704]);
  });

  test('Comes back at the start when somebody wrote there while the client was closed', async () => {
    haveFolder(['702', '703', '704']);
    remember(701, false);
    remember(702);
    remember(703);
    remember(704);
    mocks.listDates['701'] = 1000;

    await start();

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['703', '704', '701']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['702'] });
  });

  test('Takes a free place and moves nothing out when the folder has room', async () => {
    haveFolder(['702', '703']);
    remember(701, false);
    remember(702);
    remember(703);
    mocks.listDates['701'] = 1000;

    await start();

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['702', '703', '701']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: [] });
  });

  test('Stays out while nobody has written there, room or no room', async () => {
    haveFolder(['702', '703']);
    remember(701, false);
    remember(702);
    remember(703);

    await start();
    await refresh();

    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['701'] });
  });

  test('Comes back with the others by one request when several of them have a new message', async () => {
    haveFolder(['703', '704', '705']);
    remember(701, false);
    remember(702, false);
    remember(703);
    remember(704);
    remember(705);
    const { noteNewMessage } = await start();

    mocks.listDates['701'] = 1000;
    mocks.listDates['702'] = 1001;
    noteNewMessage('701');
    noteNewMessage('702');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(getCallCount('editGbChatFolder')).toBe(1);
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['705', '701', '702']);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['703', '704'] });
  });

  test('Comes back with its own key when it is a channel the seller has put into the folder', async () => {
    const channel = '-1000000000042';
    mocks.chats[channel] = { id: channel, accessHash: 'hashChannel' };
    haveFolder(['702', '703', '704']);
    remember(Number(channel), false);
    remember(702);
    remember(703);
    remember(704);
    mocks.listDates[channel] = 1000;

    await start();

    expect(mocks.callApi).toHaveBeenCalledWith('editGbChatFolder', {
      id: FOLDER_ID, addPeers: [{ id: channel, accessHash: 'hashChannel' }], evictIds: ['702'],
    });
  });

  test('Stays out while the app has no key of it', async () => {
    haveFolder(['702', '703', '704']);
    remember(700, false);
    remember(702);
    remember(703);
    remember(704);
    mocks.listDates['700'] = 1000;

    await start();

    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['700'] });
  });

  test('Is not brought back after the seller has taken it out in another app', async () => {
    // Marked as being in the folder, and the folder of Telegram does not name it
    haveFolder(['702', '703']);
    remember(701);
    remember(702);
    remember(703);
    mocks.listDates['701'] = 1000;

    await start();

    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(readServer().chats.map((chat) => chat.chat_id)).toEqual([702, 703]);
  });

  test('A message in a chat that is in the folder, or is no chat of it, asks for no look', async () => {
    haveFolder(['702', '703', '704']);
    remember(701, false);
    remember(702);
    remember(703);
    remember(704);
    const { noteNewMessage } = await start();
    mocks.fetchFolder.mockClear();

    noteNewMessage('702');
    noteNewMessage('999');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(mocks.fetchFolder).not.toHaveBeenCalled();
  });

  test('A message asks for no look while the seller has the folder switched off', async () => {
    haveFolder(['702', '703', '704']);
    remember(701, false);
    remember(702);
    remember(703);
    remember(704);
    const { noteNewMessage } = await start();
    settings.folder_enabled = false;
    mocks.fetchFolder.mockClear();

    mocks.listDates['701'] = 1000;
    noteNewMessage('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);

    expect(mocks.fetchFolder).not.toHaveBeenCalled();
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['702', '703', '704']);
  });
});

describe('Changes made in another app', () => {
  test('A change made by hand in another tab of this browser is looked at right away', async () => {
    haveFolder(['701']);
    remember(701);
    await start();
    const lookCount = getCallCount('fetchChatFolders');

    mocks.remoteViewListeners.forEach((listener) => listener());
    await flush();

    expect(getCallCount('fetchChatFolders')).toBe(lookCount + 1);
  });

  // Every account of the browser has a folder of its own, and a tab of each
  test('A write of a tab of another account is no reason to look at the folder of this one', async () => {
    haveFolder();
    await start();
    const lookCount = getCallCount('fetchChatFolders');

    mocks.remoteViewListeners.forEach((listener) => listener('2000'));
    await flush();
    expect(getCallCount('fetchChatFolders')).toBe(lookCount);

    mocks.remoteViewListeners.forEach((listener) => listener(USER_ID));
    await flush();
    expect(getCallCount('fetchChatFolders')).toBe(lookCount + 1);
  });

  test('A write of another tab does not wake a service that is stopped', async () => {
    haveFolder();
    const { stopFolder } = await start();
    stopFolder();
    const lookCount = getCallCount('fetchChatFolders');

    mocks.remoteViewListeners.forEach((listener) => listener());
    await flush();

    expect(getCallCount('fetchChatFolders')).toBe(lookCount);
  });

  test('A dialog the seller took out of the folder is forgotten', async () => {
    haveFolder(['702']);
    remember(701);
    remember(702);
    remember(703, false);
    await start();

    expect(mocks.updateFolder).toHaveBeenCalledWith({ missing: [701] });
    expect(server.rows.map((row) => row.chat_id)).toEqual([702, 703]);
    // The one this client moved out itself is not among the removed
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: ['703'] });
  });

  test('A dialog found in the folder is marked as being there', async () => {
    haveFolder(['701']);
    remember(701, false);
    await start();

    expect(mocks.updateFolder).toHaveBeenCalledWith({ chats: [{ chat_id: 701, in_telegram: true }] });
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: [] });
  });

  test('A chat the seller put into the folder gets its place among the others, the newest of them', async () => {
    // A person and a basic group
    haveFolder(['900', '701', '-42']);
    remember(701);
    await start();

    expect(mocks.updateFolder).toHaveBeenCalledTimes(1);
    expect(mocks.updateFolder).toHaveBeenCalledWith({
      chats: [{ chat_id: 900, in_telegram: true, fresh: true }, { chat_id: -42, in_telegram: true, fresh: true }],
    });
    expect(readServer().chats.map((chat) => chat.chat_id)).toEqual([701, 900, -42]);
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: [] });
  });

  test('A chat the seller put into the folder is reported once', async () => {
    haveFolder(['900']);
    await start();
    await refresh();

    expect(mocks.updateFolder).toHaveBeenCalledTimes(1);
  });

  test('A chat the seller pinned there is not reported: it never makes way', async () => {
    haveFolder(['701']);
    telegram[FOLDER_ID].pinnedChatIds = [mocks.BOT.id, '900'];
    remember(701);
    await start();

    expect(mocks.updateFolder).not.toHaveBeenCalled();
  });

  test('A dialog the seller pinned in the folder counts as being there', async () => {
    haveFolder(['702']);
    telegram[FOLDER_ID].pinnedChatIds = [mocks.BOT.id, '701'];
    remember(701);
    remember(702);
    await start();

    expect(mocks.updateFolder).not.toHaveBeenCalled();
    expect(server.rows).toHaveLength(2);
  });
});

describe('Folder removed in Telegram', () => {
  test('A folder of the seller that got the id of the removed one is not taken for it', async () => {
    server.folderId = FOLDER_ID;
    remember(701);
    knowUsers('702');
    // Telegram gives a new folder the first free id
    telegram[FOLDER_ID] = {
      id: FOLDER_ID, title: { text: 'Работа' }, includedChatIds: ['900'], excludedChatIds: [],
    };

    const { noteAnsweredChat } = await start();
    noteAnsweredChat('702');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['900']);
    expect(server.folderId).toBeUndefined();
    expect(settings.folder_enabled).toBe(false);
    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(getJournalStatuses()).toEqual(['removed']);
  });

  test('A folder of the seller is not taken for it by one chat they have put into both', async () => {
    server.folderId = FOLDER_ID;
    remember(701);
    remember(900);
    telegram[FOLDER_ID] = {
      id: FOLDER_ID, title: { text: 'Работа' }, includedChatIds: ['900', '901', '902'], excludedChatIds: [],
    };

    await start();
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['900', '901', '902']);
    expect(server.folderId).toBeUndefined();
    expect(getCallCount('editGbChatFolder')).toBe(0);
  });

  test.each([
    ['the chats the server keeps for it', [701], { includedChatIds: ['701'] }],
    // A pinned chat the server has not heard of counts for neither side
    ['the chats the server keeps for it, as many as the others', [701], {
      pinnedChatIds: ['950'], includedChatIds: ['701', '900'],
    }],
    ['half of the chats the server has marked in it', [701, 702, 703, 704], {
      pinnedChatIds: ['555'], includedChatIds: ['701', '702'],
    }],
    ['the bot pinned in it, when the server keeps no chat to know it by', [], {
      pinnedChatIds: ['555'], includedChatIds: ['900'],
    }],
    // The seller has cleared most of it on the screen of the folder, in one save: by the count of the
    // chats alone it was taken for removed, and the switch of the folder went off
    ['the bot pinned in it and nothing the server has not heard of, with most of its chats taken out',
      [701, 702, 703, 704, 705, 706], { pinnedChatIds: ['555'], includedChatIds: ['701', '702'] }],
    ['the bot pinned in it alone, after the only dialog was taken out', [701], {
      pinnedChatIds: ['555'], includedChatIds: [],
    }],
    ['the bot pinned in it with a chat the seller has pinned himself, after the dialogs were taken out', [701, 702], {
      pinnedChatIds: ['555', '950'], includedChatIds: [],
    }],
  ])('A renamed folder is known by %s', async (_, remembered, chats) => {
    server.folderId = FOLDER_ID;
    remembered.forEach((chatId) => remember(chatId));
    telegram[FOLDER_ID] = {
      id: FOLDER_ID, title: { text: 'Покупатели' }, excludedChatIds: [], ...chats,
    };

    const { getFolderState } = await start();
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(getFolderState()).toEqual({ status: 'ready' });
    expect(server.folderId).toBe(FOLDER_ID);
    expect(settings.folder_enabled).toBe(true);
  });

  // The seller removed the folder of the answers in another app while the client was closed, and made a
  // folder of his own, which Telegram gave the id that was freed. The client took it for the folder of
  // the answers by the bot in it, or by the buyers the server remembered: every dialog answered in went
  // into the seller's folder, and its oldest chats were moved out of it.
  test.each([
    ['the bot pinned in it, while the chats the server has marked are not there', [701, 704], {
      pinnedChatIds: ['555'], includedChatIds: ['900'],
    }],
    ['the bot among its chats', [], { includedChatIds: ['555', '900'] }],
    ['the bot among its chats, with one of the buyers', [701, 704, 705], { includedChatIds: ['555', '701'] }],
    ['one of the buyers the server has marked, and one who was moved out', [701, 704, 705, 706], {
      includedChatIds: ['701', '702', '900'],
    }],
    ['buyers who were moved out of the folder long ago', [701], { includedChatIds: ['702', '703'] }],
  ])('A folder of the seller is not taken for it by %s', async (_, remembered, chats) => {
    server.folderId = FOLDER_ID;
    remembered.forEach((chatId) => remember(chatId));
    // Answered in once and moved out since: the server keeps them, and they are not marked as being there
    remember(702, false);
    remember(703, false);
    knowUsers('799');
    const folder = {
      id: FOLDER_ID, title: { text: 'Работа' }, excludedChatIds: [], includedChatIds: [], ...chats,
    };
    telegram[FOLDER_ID] = folder;

    const { noteAnsweredChat, getFolderState } = await start();
    noteAnsweredChat('799');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    // The folder is as the seller made it, and the answers have none: the switch went off with theirs
    expect(telegram[FOLDER_ID]).toEqual(folder);
    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(server.folderId).toBeUndefined();
    expect(settings.folder_enabled).toBe(false);
    expect(getFolderState()).toEqual({ status: 'off' });
  });

  // By its name and its chats it would pass for a folder of the seller's own
  test('A folder the client has numbered itself is known by the number, whatever became of the rest', async () => {
    server.folderId = NEW_FOLDER_ID;
    remember(701);
    remember(704);
    knowUsers('799');
    telegram[NEW_FOLDER_ID] = {
      id: NEW_FOLDER_ID,
      title: { text: 'Работа' },
      pinnedChatIds: [],
      includedChatIds: ['900', '901'],
      excludedChatIds: [],
    };

    const { noteAnsweredChat, getFolderState } = await start();
    noteAnsweredChat('799');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(getFolderState()).toEqual({ status: 'ready' });
    expect(server.folderId).toBe(NEW_FOLDER_ID);
    expect(settings.folder_enabled).toBe(true);
    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual(['900', '901', '799']);
  });

  // As like the removed one as a folder can be: a renamed folder under an old number would be taken for it
  test('A folder the seller makes after removing one the client has numbered is not taken for it', async () => {
    server.folderId = NEW_FOLDER_ID;
    remember(701);
    knowUsers('799');
    const folder = {
      id: 2, title: { text: 'Покупатели' }, pinnedChatIds: ['555'], includedChatIds: ['701'], excludedChatIds: [],
    };
    telegram[2] = folder;

    const { noteAnsweredChat, getFolderState } = await start();
    noteAnsweredChat('799');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(telegram).toEqual({ 2: folder });
    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(server.folderId).toBeUndefined();
    expect(getFolderState()).toEqual({ status: 'off' });
  });

  test('Is looked for twice, then forgotten with the switch turned off, and no other one is made', async () => {
    haveFolder(['701']);
    remember(701);
    remember(702, false);
    delete telegram[FOLDER_ID];

    const { getFolderState } = await start();

    // One list without the folder is not enough to drop the list of its dialogs
    expect(server.folderId).toBe(FOLDER_ID);
    expect(server.rows).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(mocks.updateFolder).toHaveBeenCalledWith({ forget: true, disable: true });
    expect(server.folderId).toBeUndefined();
    expect(server.rows).toEqual([]);
    expect(settings.folder_enabled).toBe(false);
    expect(getJournalStatuses()).toEqual(['removed']);
    expect(mocks.refreshServerState).toHaveBeenCalled();
    expect(getView()).toEqual({ folderId: undefined, extraChatIds: [] });
    expect(getFolderState()).toEqual({ status: 'off' });

    await refresh();
    expect(getCallCount('createGbChatFolder')).toBe(0);
  });

  // The server switches the folder off with the report, and this client goes by the settings it has read.
  // When the read that followed failed, the next look found the switch on with no folder kept, and made
  // the folder the seller had just removed.
  test('Is not made again when the settings could not be read after it was forgotten', async () => {
    haveFolder(['701']);
    remember(701);
    delete telegram[FOLDER_ID];
    // What this client remembers of the settings, apart from what the server has
    const remembered = { folder_enabled: true };
    mocks.getServerSettings.mockImplementation(() => ({ ...remembered }));
    mocks.noteSettingsChange.mockImplementation((change: Partial<typeof remembered>) => {
      Object.assign(remembered, change);
    });
    // The server does not answer the read
    mocks.refreshServerState.mockResolvedValue(undefined);

    const { getFolderState } = await start();
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(settings.folder_enabled).toBe(false);
    expect(mocks.noteSettingsChange).toHaveBeenCalledWith({ folder_enabled: false });
    expect(mocks.noteSettingsChange.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.refreshServerState.mock.invocationCallOrder[0]);

    await refresh();
    await vi.advanceTimersByTimeAsync(NO_ROOM_RETRY_MS);
    await refresh();

    expect(getCallCount('createGbChatFolder')).toBe(0);
    expect(telegram[FOLDER_ID]).toBeUndefined();
    expect(getFolderState()).toEqual({ status: 'off' });
  });

  test('Is kept when the second look finds it', async () => {
    haveFolder(['701']);
    remember(701);
    const folder = telegram[FOLDER_ID];
    delete telegram[FOLDER_ID];

    const { getFolderState } = await start();
    telegram[FOLDER_ID] = folder;
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(server.folderId).toBe(FOLDER_ID);
    expect(server.rows).toHaveLength(1);
    expect(settings.folder_enabled).toBe(true);
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  test('Is noticed at once when Telegram tells about it', async () => {
    haveFolder();
    const { handleFolderUpdate } = await start();
    const lookCount = getCallCount('fetchChatFolders');

    handleFolderUpdate(FOLDER_ID + 1, false);
    handleFolderUpdate(FOLDER_ID, true);
    await flush();
    expect(getCallCount('fetchChatFolders')).toBe(lookCount);

    delete telegram[FOLDER_ID];
    handleFolderUpdate(FOLDER_ID, false);
    await flush();
    expect(getCallCount('fetchChatFolders')).toBe(lookCount + 1);

    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);
    expect(settings.folder_enabled).toBe(false);
  });

  test('Is made anew for a seller who has just switched the folder on', async () => {
    settings.folder_enabled = false;
    haveFolder(['701']);
    remember(701);
    const { getFolderState } = await start();
    expect(getFolderState()).toEqual({ status: 'off' });

    // Removed in Telegram while the switch was off, and then the switch is turned on
    delete telegram[FOLDER_ID];
    settings.folder_enabled = true;
    await refresh();
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(mocks.updateFolder).toHaveBeenCalledWith({ forget: true });
    expect(mocks.updateFolder).not.toHaveBeenCalledWith({ forget: true, disable: true });
    expect(settings.folder_enabled).toBe(true);
    // The folder that was removed stood under an old number, and the new one gets a number of the client's own
    expect(getCallCount('createGbChatFolder')).toBe(1);
    expect(server.folderId).toBe(NEW_FOLDER_ID);
    expect(server.rows).toEqual([]);
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  test('Is only forgotten while the switch is off', async () => {
    settings.folder_enabled = false;
    haveFolder(['701']);
    remember(701);
    delete telegram[FOLDER_ID];

    const { getFolderState } = await start();
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS);

    expect(mocks.updateFolder).toHaveBeenCalledWith({ forget: true });
    expect(getCallCount('createGbChatFolder')).toBe(0);
    expect(getJournalStatuses()).toEqual([]);
    expect(getFolderState()).toEqual({ status: 'off' });
  });
});

describe('Service', () => {
  test('Survives a server that does not answer', async () => {
    mocks.fetchFolder.mockRejectedValueOnce(new Error('Network error'));
    const { getFolderState } = await start();
    expect(getFolderState()).toEqual({ status: 'waiting' });

    await refresh();
    expect(getFolderState()).toEqual({ status: 'ready' });
  });

  test('Tells the window when its state changes', async () => {
    const { startFolder, addFolderListener, getFolderState } = await load();
    const listener = vi.fn();
    const removeListener = addFolderListener(listener);

    startFolder();
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getFolderState()).toEqual({ status: 'ready' });

    // The same state again is no news
    await refresh();
    expect(listener).toHaveBeenCalledTimes(1);

    removeListener();
    settings.folder_enabled = false;
    await refresh();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('Stopped, forgets the answered dialogs and looks at nothing', async () => {
    knowUsers('701');
    const { noteAnsweredChat, stopFolder, getFolderState } = await start();

    noteAnsweredChat('701');
    stopFolder();
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
    await refresh();

    expect(getCallCount('editGbChatFolder')).toBe(0);
    expect(telegram[NEW_FOLDER_ID].includedChatIds).toEqual([]);
    expect(getFolderState()).toEqual({ status: 'waiting' });

    noteAnsweredChat('701');
    await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
    expect(getCallCount('editGbChatFolder')).toBe(0);
  });

  test('Looks at the folder again when the seller has changed it by hand', async () => {
    haveFolder(['701']);
    remember(701);
    const { noteFolderEdited } = await start();
    mocks.fetchFolder.mockClear();

    noteFolderEdited();
    await flush();

    expect(mocks.fetchFolder).toHaveBeenCalledTimes(1);
  });

  test('Shows the folder as the seller left it when they changed it during a look', async () => {
    haveFolder(['701']);
    remember(701);
    remember(702, false);
    const { noteFolderEdited } = await start();
    expect(getView()?.extraChatIds).toEqual(['702']);

    // A look that has read the server and is waiting for Telegram
    let letTelegramAnswer: (() => void) | undefined;
    mocks.callApi.mockImplementationOnce((name: string) => new Promise((resolve) => {
      letTelegramAnswer = () => resolve(callTelegram(name));
    }));
    await refresh();

    // Meanwhile the seller takes the dialog out, and the tab shows the folder without it
    server.rows = server.rows.filter((row) => row.chat_id !== 702);
    mocks.setGbFolderView(USER_ID, { folderId: FOLDER_ID, extraChatIds: [] });
    noteFolderEdited();

    letTelegramAnswer!();
    await flush();

    // The look that was on its way knew the dialog, and the one after it puts the folder right
    expect(getView()).toEqual({ folderId: FOLDER_ID, extraChatIds: [] });
  });

  test('Does not look at the folder for a change by hand while it is stopped', async () => {
    const { noteFolderEdited } = await load();

    noteFolderEdited();
    await flush();

    expect(mocks.fetchFolder).not.toHaveBeenCalled();
  });
});
