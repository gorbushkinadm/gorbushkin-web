import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbFolder, GbFolderChat, GbFolderUpdate } from './types';

import { FOLDER_EDIT_FAILED, FOLDER_LAST_CHAT } from './ui/labels';
import { changeFolderLists } from './folderLists';

type TestFolder = {
  id: number;
  pinnedChatIds?: string[];
  includedChatIds: string[];
  excludedChatIds: string[];
};

type TestPeer = {
  id: string;
  accessHash?: string;
};

type TestEdit = {
  id: number;
  addPeers?: TestPeer[];
  pinPeers?: TestPeer[];
  unpinIds?: string[];
  evictIds?: string[];
  removeIds?: string[];
};

type TestView = {
  folderId?: number;
  extraChatIds: string[];
};

const mocks = vi.hoisted(() => ({
  apiUpdate: vi.fn(),
  callApi: vi.fn(),
  // The keys of the chats this tab knows
  chatHashes: {},
  fetchFolder: vi.fn(),
  global: { currentUserId: '1000', chatFolders: { byId: {} } },
  // The time the list of chats orders a chat by
  listDates: {},
  limits: {},
  noteFolderEdited: vi.fn(),
  openLimitReachedModal: vi.fn(),
  showNotification: vi.fn(),
  updateFolder: vi.fn(),
  userHashes: {},
  // The folder of the answers as the tab shows it
  view: { extraChatIds: [] },
}));

vi.mock('../global', () => ({
  getGlobal: () => mocks.global,
  getActions: () => ({
    apiUpdate: mocks.apiUpdate,
    openLimitReachedModal: mocks.openLimitReachedModal,
    showNotification: mocks.showNotification,
  }),
}));
vi.mock('./folderShow', () => ({
  // The app is told about the folder, and that is all these tests look at
  showFolderChange: (id: number, folder: unknown) => mocks.apiUpdate({ '@type': 'updateChatFolder', id, folder }),
}));
vi.mock('../global/selectors', () => ({
  selectChat: (_: unknown, id: string) => (
    id in mocks.chatHashes ? { id, accessHash: mocks.chatHashes[id] } : undefined
  ),
  selectChatFolder: (_: unknown, id: number) => mocks.global.chatFolders.byId[id],
  selectUser: (_: unknown, id: string) => (
    id in mocks.userHashes ? { id, accessHash: mocks.userHashes[id] } : undefined
  ),
}));
vi.mock('./chatDate', () => ({ selectChatListDate: (_: unknown, id: string) => mocks.listDates[id] ?? 0 }));
vi.mock('../global/selectors/limits', () => ({
  selectCurrentLimit: (_: unknown, limit: string) => mocks.limits[limit],
}));
vi.mock('../api/gramjs', () => ({ callApi: mocks.callApi }));
vi.mock('./backend', () => ({ fetchFolder: mocks.fetchFolder, updateFolder: mocks.updateFolder }));
vi.mock('./folder', () => ({ noteFolderEdited: mocks.noteFolderEdited }));
vi.mock('./folderView', () => ({
  getGbFolderId: () => mocks.view.folderId,
  getIsGbFolderExtraChat: (chatId: string) => mocks.view.extraChatIds.includes(chatId),
  setGbFolderView: (_: string, view: TestView) => {
    mocks.view = view;
  },
}));
vi.mock('./log', () => ({ logGb: () => {} }));

const {
  getGbFolderSaveMethod, takeChatOutOfGbFolder, takeGbFolderEdits, toggleGbFolderChatPinned,
} = await import('./folderEdit');

const USER_ID = '1000';
const FOLDER_ID = 2;
const OTHER_FOLDER_ID = 3;
const TAB_ID = 7;
const BOT = '555';
// A supergroup and a basic group, as the app writes their ids
const CHANNEL = '-1000000000042';
const GROUP = '-42';

// The folders Telegram has
let telegram: Record<number, TestFolder>;
// What the server of the module keeps. It follows the rules of the real one (`docs/client-api.md` of the bot).
let server: { rows: GbFolderChat[]; clock: number };
// Reports to the server and requests to Telegram, in the order they were made
let log: string[];
let editError: { message: string } | undefined;

function readServer(): GbFolder {
  return {
    folder_id: FOLDER_ID,
    chats: [...server.rows].sort((a, b) => a.added_at - b.added_at).map((row) => ({ ...row })),
  };
}

function applyServerUpdate(update: GbFolderUpdate): GbFolder {
  log.push(`server:${JSON.stringify(update)}`);

  const removed = new Set(update.removed);
  server.rows = server.rows.filter((row) => !removed.has(row.chat_id));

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

// The request of the worker, with the very code that changes the lists there
function callTelegram(name: string, payload: TestEdit) {
  log.push(`telegram:${name}`);
  if (name !== 'editGbChatFolder') return Promise.reject(new Error(`Unexpected method ${name}`));
  if (editError) return Promise.reject(editError);

  const folder = telegram[payload.id];
  if (!folder) return Promise.resolve(undefined);

  const toEntry = (id: string) => ({ id, peer: 'telegram' });
  // A basic group is the one chat Telegram takes without a key
  const toNewEntry = ({ id, accessHash }: TestPeer) => (
    { id, peer: accessHash || (id === GROUP ? 'group' : undefined) }
  );
  const lists = changeFolderLists({
    pinned: (folder.pinnedChatIds || []).map(toEntry),
    included: folder.includedChatIds.map(toEntry),
    excluded: folder.excludedChatIds.map(toEntry),
  }, {
    add: (payload.addPeers || []).map(toNewEntry),
    pin: (payload.pinPeers || []).map(toNewEntry),
    unpinIds: payload.unpinIds,
    evictIds: payload.evictIds,
    removeIds: payload.removeIds,
  });

  if (!lists.pinned.length && !lists.included.length) return Promise.reject({ message: 'FILTER_INCLUDE_EMPTY' });
  if (lists.pinned.length + lists.included.length > mocks.limits.dialogFiltersChats) {
    return Promise.reject({ message: 'FILTER_INCLUDE_TOO_MUCH' });
  }

  telegram[payload.id] = {
    id: payload.id,
    pinnedChatIds: lists.pinned.map(({ id }) => id),
    includedChatIds: lists.included.map(({ id }) => id),
    excludedChatIds: lists.excluded.map(({ id }) => id),
  };

  return Promise.resolve({ ...telegram[payload.id] });
}

// The folder of the answers as Telegram has it, with the bot pinned unless told otherwise
function haveFolder(includedChatIds: string[] = [], pinnedChatIds: string[] = [BOT], excludedChatIds: string[] = []) {
  telegram[FOLDER_ID] = {
    id: FOLDER_ID, pinnedChatIds, includedChatIds, excludedChatIds,
  };
  mocks.global.chatFolders.byId[FOLDER_ID] = { ...telegram[FOLDER_ID] };
  mocks.view = { folderId: FOLDER_ID, extraChatIds: [] };
}

// A chat the server keeps for the folder, the oldest first. One that the folder of Telegram does not name
// is shown in the folder by the tab.
function remember(chatId: number, isInTelegram = true) {
  server.rows.push({ chat_id: chatId, in_telegram: isInTelegram, added_at: ++server.clock });
  if (!isInTelegram) mocks.view.extraChatIds.push(String(chatId));
}

function know(...ids: string[]) {
  ids.forEach((id) => {
    mocks.chatHashes[id] = `hash${id}`;
  });
}

function getEdits() {
  return mocks.callApi.mock.calls
    .filter(([name]) => name === 'editGbChatFolder')
    .map(([, payload]) => payload as TestEdit);
}

function getShownFolder() {
  return mocks.global.chatFolders.byId[FOLDER_ID] as TestFolder;
}

function getRow(chatId: number) {
  return server.rows.find((row) => row.chat_id === chatId);
}

const flush = () => vi.advanceTimersByTimeAsync(0);

async function putIn(chatId: string) {
  const rest = takeGbFolderEdits({ chatId, idsToRemove: [], idsToAdd: [FOLDER_ID] }, TAB_ID);
  await flush();

  return rest;
}

async function takeOut(chatId: string) {
  const rest = takeGbFolderEdits({ chatId, idsToRemove: [FOLDER_ID], idsToAdd: [] }, TAB_ID);
  await flush();

  return rest;
}

async function togglePinned(chatId: string) {
  const isTaken = toggleGbFolderChatPinned(FOLDER_ID, chatId, TAB_ID);
  await flush();

  return isTaken;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();

  telegram = {};
  server = { rows: [], clock: 0 };
  log = [];
  editError = undefined;

  mocks.global = { currentUserId: USER_ID, chatFolders: { byId: {} } };
  mocks.limits = { dialogFiltersChats: 100 };
  mocks.chatHashes = {};
  mocks.userHashes = {};
  mocks.listDates = {};
  mocks.view = { extraChatIds: [] };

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

describe('Window "add to folder"', () => {
  test('Is left to the app while there is no folder of the answers', async () => {
    const edits = { chatId: '701', idsToRemove: [FOLDER_ID], idsToAdd: [OTHER_FOLDER_ID] };

    expect(takeGbFolderEdits(edits, TAB_ID)).toEqual({ idsToRemove: [FOLDER_ID], idsToAdd: [OTHER_FOLDER_ID] });
    await flush();

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(mocks.updateFolder).not.toHaveBeenCalled();
  });

  test('Is left to the app when the folder of the answers is not among the changed ones', async () => {
    haveFolder(['701']);
    const edits = { chatId: '701', idsToRemove: [4], idsToAdd: [OTHER_FOLDER_ID] };

    expect(takeGbFolderEdits(edits, TAB_ID)).toEqual({ idsToRemove: [4], idsToAdd: [OTHER_FOLDER_ID] });
    await flush();

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(mocks.noteFolderEdited).not.toHaveBeenCalled();
  });

  test('Gives the other folders back to the app and keeps the folder of the answers', async () => {
    haveFolder(['701']);
    know('702');

    expect(takeGbFolderEdits({ chatId: '702', idsToRemove: [4], idsToAdd: [FOLDER_ID, OTHER_FOLDER_ID] }, TAB_ID))
      .toEqual({ idsToRemove: [4], idsToAdd: [OTHER_FOLDER_ID] });
    expect(takeGbFolderEdits({ chatId: '701', idsToRemove: [FOLDER_ID, 4], idsToAdd: [OTHER_FOLDER_ID] }, TAB_ID))
      .toEqual({ idsToRemove: [4], idsToAdd: [OTHER_FOLDER_ID] });
    await flush();

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['702']);
  });

  test.each([
    ['put into', { idsToRemove: [], idsToAdd: [FOLDER_ID, OTHER_FOLDER_ID] }, '702'],
    ['taken out of', { idsToRemove: [FOLDER_ID], idsToAdd: [OTHER_FOLDER_ID] }, '701'],
  ])('A chat is not %s the folder when the app is to refuse the change for a full folder', async (_, ids, chatId) => {
    haveFolder(['701']);
    know('702');
    mocks.limits.dialogFiltersChats = 2;
    mocks.global.chatFolders.byId[OTHER_FOLDER_ID] = { id: OTHER_FOLDER_ID, includedChatIds: ['801', '802'] };

    // The app shows the window of the limit and changes none of the folders
    expect(takeGbFolderEdits({ chatId, ...ids }, TAB_ID).idsToAdd).toEqual([OTHER_FOLDER_ID]);
    await flush();

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701']);
    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('A folder with room in it does not stand in the way', async () => {
    haveFolder(['701']);
    know('702');
    mocks.limits.dialogFiltersChats = 3;
    mocks.global.chatFolders.byId[OTHER_FOLDER_ID] = { id: OTHER_FOLDER_ID, includedChatIds: ['801', '802'] };

    takeGbFolderEdits({ chatId: '702', idsToRemove: [], idsToAdd: [FOLDER_ID, OTHER_FOLDER_ID, 9] }, TAB_ID);
    await flush();

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '702']);
  });
});

describe('Chat put into the folder', () => {
  test('Gets into the folder of Telegram by one request and is the newest chat of the folder', async () => {
    haveFolder(['701']);
    remember(702, false);
    remember(701);
    know('702');

    await putIn('702');

    expect(mocks.callApi).toHaveBeenCalledTimes(1);
    expect(mocks.callApi).toHaveBeenCalledWith('editGbChatFolder', {
      id: FOLDER_ID, evictIds: [], addPeers: [{ id: '702', accessHash: 'hash702' }],
    });
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '702']);
    // With room in the folder nobody makes way, so the server is not asked which chat is the oldest
    expect(mocks.fetchFolder).not.toHaveBeenCalled();
    expect(log).toEqual([
      'telegram:editGbChatFolder', 'server:{"chats":[{"chat_id":702,"in_telegram":true,"fresh":true}]}',
    ]);
    expect(readServer().chats.map((chat) => chat.chat_id)).toEqual([701, 702]);
    expect(mocks.view).toEqual({ folderId: FOLDER_ID, extraChatIds: [] });
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Is in the folder for the seller when the server did not hear of it', async () => {
    haveFolder(['701']);
    know('702');
    mocks.updateFolder.mockRejectedValue(new Error('offline'));

    await putIn('702');

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '702']);
    // The service reports the chat at its next look
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Is shown in the folder at once, without waiting for Telegram to tell', async () => {
    haveFolder(['701']);
    know('702');

    await putIn('702');

    expect(mocks.apiUpdate).toHaveBeenCalledWith({
      '@type': 'updateChatFolder', id: FOLDER_ID, folder: telegram[FOLDER_ID],
    });
    expect(getShownFolder().includedChatIds).toEqual(['701', '702']);
  });

  test('Makes the service look at the folder again', async () => {
    haveFolder();
    know('701');

    await putIn('701');

    expect(mocks.noteFolderEdited).toHaveBeenCalledTimes(1);
  });

  test('Can be a channel, and a basic group that has no key', async () => {
    haveFolder();
    know(CHANNEL);
    mocks.chatHashes[GROUP] = undefined;

    await putIn(CHANNEL);
    await putIn(GROUP);

    expect(telegram[FOLDER_ID].includedChatIds).toEqual([CHANNEL, GROUP]);
    expect(readServer().chats.map((chat) => chat.chat_id)).toEqual([Number(CHANNEL), Number(GROUP)]);
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Is named by the key of the user when the chat has none', async () => {
    haveFolder();
    mocks.chatHashes['701'] = undefined;
    mocks.userHashes['701'] = 'userHash701';

    await putIn('701');

    expect(getEdits()[0].addPeers).toEqual([{ id: '701', accessHash: 'userHash701' }]);
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701']);
  });

  test('Is put in whatever the folder excluded before', async () => {
    haveFolder(['701'], [BOT], ['702']);
    know('702');

    await putIn('702');

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '702']);
    expect(telegram[FOLDER_ID].excludedChatIds).toEqual([]);
  });

  test.each([
    ['a person', '702'],
    ['a channel', CHANNEL],
  ])('Is refused when it is %s this tab has no key of, and nothing is moved out for it', async (_, chatId) => {
    mocks.limits.dialogFiltersChats = 3;
    haveFolder(['700', '701']);
    remember(700);
    remember(701);

    await putIn(chatId);

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(mocks.updateFolder).not.toHaveBeenCalled();
    expect(mocks.showNotification).toHaveBeenCalledWith({ message: FOLDER_EDIT_FAILED, tabId: TAB_ID });
  });

  test('Tells the seller when Telegram refuses the change', async () => {
    haveFolder(['701']);
    know('702');
    editError = { message: 'FLOOD_WAIT_30' };

    await putIn('702');

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701']);
    expect(mocks.showNotification).toHaveBeenCalledWith({ message: FOLDER_EDIT_FAILED, tabId: TAB_ID });
    expect(mocks.noteFolderEdited).toHaveBeenCalledTimes(1);
  });

  test('Changes nothing when the folder is gone from Telegram', async () => {
    haveFolder(['701']);
    know('702');
    delete telegram[FOLDER_ID];

    await putIn('702');

    expect(mocks.apiUpdate).not.toHaveBeenCalled();
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });
});

describe('Chat put into a full folder', () => {
  beforeEach(() => {
    mocks.limits.dialogFiltersChats = 4;
  });

  test('Takes the place of the oldest chat of the folder', async () => {
    // 701 got there a moment ago, in another app, and the server has not heard of it. 702 got there
    // before 703.
    haveFolder(['701', '703', '702']);
    remember(702);
    remember(703);
    know('704');

    await putIn('704');

    expect(getEdits()).toEqual([
      { id: FOLDER_ID, evictIds: ['702'], addPeers: [{ id: '704', accessHash: 'hash704' }] },
    ]);
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '703', '704']);
    expect(mocks.openLimitReachedModal).not.toHaveBeenCalled();
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Leaves a chat somebody has written in since, and takes the place of the next oldest one', async () => {
    haveFolder(['701', '702', '703']);
    remember(701);
    remember(702);
    remember(703);
    // The buyer has answered: later than anything the server knows of the three
    mocks.listDates['701'] = 1000;
    know('704');

    await putIn('704');

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '703', '704']);
    expect(mocks.view).toEqual({ folderId: FOLDER_ID, extraChatIds: ['702'] });
  });

  test('Takes the place of a chat the seller put there themselves when that one is the oldest', async () => {
    // A basic group, which only the seller could have put there
    haveFolder(['701', GROUP, '703']);
    remember(Number(GROUP));
    remember(701);
    remember(703);
    know('704');

    await putIn('704');

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '703', '704']);
    expect(mocks.view).toEqual({ folderId: FOLDER_ID, extraChatIds: [GROUP] });
    expect(mocks.openLimitReachedModal).not.toHaveBeenCalled();
  });

  test('Takes the place of a chat the server has not heard of when it keeps none of the folder', async () => {
    haveFolder(['701', '702'], [BOT, '703']);
    know('704');

    await putIn('704');

    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: [BOT, '703'], includedChatIds: ['702', '704'] });
    expect(mocks.view).toEqual({ folderId: FOLDER_ID, extraChatIds: ['701'] });
    expect(mocks.openLimitReachedModal).not.toHaveBeenCalled();
  });

  test('Leaves the chat that made way in the folder as this client shows it', async () => {
    haveFolder(['701', '702', '703']);
    remember(702);
    remember(703);
    know('704');

    await putIn('704');

    expect(mocks.view).toEqual({ folderId: FOLDER_ID, extraChatIds: ['702'] });
    expect(getRow(702)).toMatchObject({ in_telegram: false, added_at: 1 });
    expect(getRow(703)).toMatchObject({ in_telegram: true });
    // The chat the seller has put in is the newest one
    expect(getRow(704)).toEqual({ chat_id: 704, in_telegram: true, added_at: 3 });
  });

  test('Marks the dialog as moved out before Telegram is asked to move it', async () => {
    haveFolder(['701', '702', '703']);
    remember(702);
    remember(703);
    know('704');

    await putIn('704');

    expect(log).toEqual([
      'server:{"chats":[{"chat_id":702,"in_telegram":false}]}',
      'telegram:editGbChatFolder',
      'server:{"chats":[{"chat_id":704,"in_telegram":true,"fresh":true}]}',
    ]);
  });

  test('Makes a dialog give way to a chat the folder excluded before', async () => {
    haveFolder(['701', '702', '703'], [BOT], ['704']);
    remember(701);
    know('704');

    await putIn('704');

    expect(telegram[FOLDER_ID]).toMatchObject({ includedChatIds: ['702', '703', '704'], excludedChatIds: [] });
    expect(mocks.openLimitReachedModal).not.toHaveBeenCalled();
  });

  test('Never moves out a pinned dialog, however old', async () => {
    haveFolder(['703', '704'], [BOT, '702']);
    remember(702);
    remember(703);
    remember(704);
    know('705');

    await putIn('705');

    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: [BOT, '702'], includedChatIds: ['704', '705'] });
    expect(mocks.view.extraChatIds).toEqual(['703']);
  });

  test('Moves out as many as it takes when the limit got lower than the folder is', async () => {
    haveFolder(['701', '702', '703', '704']);
    remember(701);
    remember(702);
    remember(703);
    remember(704);
    know('705');

    await putIn('705');

    expect(getEdits()[0].evictIds).toEqual(['701', '702']);
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['703', '704', '705']);
  });

  test('Is refused with the window of the limit when every chat there is pinned', async () => {
    haveFolder([], [BOT, '701', '702', '703']);
    remember(703);
    know('704');

    await putIn('704');

    expect(mocks.openLimitReachedModal).toHaveBeenCalledWith({ limit: 'dialogFiltersChats', tabId: TAB_ID });
    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(mocks.updateFolder).not.toHaveBeenCalled();
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Is refused when the server cannot tell which dialog is the oldest', async () => {
    haveFolder(['701', '702', '703']);
    know('704');
    mocks.fetchFolder.mockRejectedValue(new Error('offline'));

    await putIn('704');

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(mocks.showNotification).toHaveBeenCalledWith({ message: FOLDER_EDIT_FAILED, tabId: TAB_ID });
  });

  test('Does not ask the server while the folder has room', async () => {
    haveFolder(['701', '702']);
    remember(701);
    know('704');

    await putIn('704');

    expect(mocks.fetchFolder).not.toHaveBeenCalled();
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701', '702', '704']);
  });
});

describe('Chat taken out of the folder', () => {
  test('Leaves the folder of Telegram and what the server remembers', async () => {
    haveFolder(['701', '702']);
    remember(701);
    remember(702);

    await takeOut('701');

    expect(getEdits()).toEqual([{ id: FOLDER_ID, removeIds: ['701'] }]);
    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['702']);
    expect(getShownFolder().includedChatIds).toEqual(['702']);
    expect(getRow(701)).toBeUndefined();
    expect(getRow(702)).toBeDefined();
    expect(log).toEqual(['telegram:editGbChatFolder', 'server:{"removed":[701]}']);
  });

  test('Leaves the folder when it was pinned there, the bot included', async () => {
    haveFolder(['701'], [BOT, '702']);

    await takeOut('702');
    await takeOut(BOT);

    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: [], includedChatIds: ['701'] });
  });

  test('Is forgotten by the server alone when the folder of Telegram does not name it', async () => {
    haveFolder(['702']);
    remember(701, false);
    remember(702);

    await takeOut('701');

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(getRow(701)).toBeUndefined();
    expect(mocks.view).toEqual({ folderId: FOLDER_ID, extraChatIds: [] });
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Stays, and the seller is told, when only the server keeps it and does not answer', async () => {
    haveFolder(['702']);
    remember(701, false);
    mocks.updateFolder.mockRejectedValue(new Error('offline'));

    await takeOut('701');

    expect(mocks.view.extraChatIds).toEqual(['701']);
    expect(mocks.showNotification).toHaveBeenCalledWith({ message: FOLDER_EDIT_FAILED, tabId: TAB_ID });
  });

  test('Is out for the seller when Telegram let it go and the server did not answer', async () => {
    haveFolder(['701', '702']);
    remember(701);
    mocks.updateFolder.mockRejectedValue(new Error('offline'));

    await takeOut('701');

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['702']);
    // The service finds the dialog marked and not named at its next look, and the server forgets it then
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Is forgotten by the server too when it is a group or a channel', async () => {
    haveFolder([CHANNEL, GROUP, '701']);
    remember(Number(CHANNEL));
    remember(Number(GROUP));
    remember(701);

    await takeOut(CHANNEL);
    await takeOut(GROUP);

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701']);
    expect(server.rows.map((row) => row.chat_id)).toEqual([701]);
  });

  test('Cannot be the last chat of the folder of Telegram, which the seller is told', async () => {
    haveFolder(['701'], []);
    remember(701);
    remember(702, false);

    await takeOut('701');

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['701']);
    expect(getRow(701)).toBeDefined();
    expect(mocks.showNotification).toHaveBeenCalledWith({ message: FOLDER_LAST_CHAT, tabId: TAB_ID });
  });

  test('Changes nothing when the chat is not in the folder', async () => {
    haveFolder(['701']);

    await takeOut('702');

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(mocks.updateFolder).not.toHaveBeenCalled();
  });
});

describe('"Pin" and "unpin" in a folder', () => {
  test('Are left to the app in any other folder', async () => {
    haveFolder(['701']);

    expect(toggleGbFolderChatPinned(OTHER_FOLDER_ID, '701', TAB_ID)).toBe(false);
    await flush();

    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('Are left to the app while there is no folder of the answers', () => {
    expect(toggleGbFolderChatPinned(FOLDER_ID, '701', TAB_ID)).toBe(false);
  });

  test('Pin a dialog of the folder above the ones pinned before', async () => {
    haveFolder(['701', '702']);
    know('702');

    expect(await togglePinned('702')).toBe(true);

    expect(getEdits()).toEqual([{ id: FOLDER_ID, evictIds: [], pinPeers: [{ id: '702', accessHash: 'hash702' }] }]);
    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: ['702', BOT], includedChatIds: ['701'] });
    expect(getShownFolder().pinnedChatIds).toEqual(['702', BOT]);
    expect(mocks.fetchFolder).not.toHaveBeenCalled();
    expect(mocks.updateFolder).not.toHaveBeenCalled();
  });

  test('Pin a dialog of the folder that this tab has no key of: Telegram names it already', async () => {
    haveFolder(['701']);

    await togglePinned('701');

    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: ['701', BOT], includedChatIds: [] });
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Pin a dialog in a full folder without moving anything out: it takes no new place', async () => {
    mocks.limits.dialogFiltersChats = 3;
    haveFolder(['701', '702']);
    remember(701);
    remember(702);

    await togglePinned('702');

    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: ['702', BOT], includedChatIds: ['701'] });
    expect(mocks.updateFolder).not.toHaveBeenCalled();
  });

  // As in the apps of Telegram: a folder pins as many chats as it holds
  test('Pin every chat of a full folder: the pins have no limit of their own', async () => {
    mocks.limits.dialogFiltersChats = 4;
    haveFolder(['701', '702', '703']);

    await togglePinned('701');
    await togglePinned('702');
    await togglePinned('703');

    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: ['703', '702', '701', BOT], includedChatIds: [] });
    expect(mocks.openLimitReachedModal).not.toHaveBeenCalled();
    expect(mocks.showNotification).not.toHaveBeenCalled();
    expect(mocks.updateFolder).not.toHaveBeenCalled();
  });

  test('Unpin a dialog, which stays in the folder', async () => {
    haveFolder(['701'], [BOT, '702']);

    expect(await togglePinned('702')).toBe(true);

    expect(getEdits()).toEqual([{ id: FOLDER_ID, unpinIds: ['702'] }]);
    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: [BOT], includedChatIds: ['702', '701'] });
    expect(getShownFolder().includedChatIds).toEqual(['702', '701']);
    expect(mocks.noteFolderEdited).toHaveBeenCalledTimes(1);
  });

  test('Tell the seller when Telegram refuses', async () => {
    haveFolder(['701'], [BOT, '702']);
    editError = { message: 'FLOOD_WAIT_30' };

    await togglePinned('702');

    expect(mocks.showNotification).toHaveBeenCalledWith({ message: FOLDER_EDIT_FAILED, tabId: TAB_ID });
  });
});

describe('Pinned dialog that the folder of Telegram did not name', () => {
  test('Gets into the folder of Telegram, and the server is told it is there', async () => {
    haveFolder(['702']);
    remember(701, false);
    remember(702);
    know('701');

    await togglePinned('701');

    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: ['701', BOT], includedChatIds: ['702'] });
    // Only the mark changes: the dialog keeps its place among the others
    expect(getRow(701)).toEqual({ chat_id: 701, in_telegram: true, added_at: 1 });
    expect(mocks.view).toEqual({ folderId: FOLDER_ID, extraChatIds: [] });
    expect(log).toEqual(['telegram:editGbChatFolder', 'server:{"chats":[{"chat_id":701,"in_telegram":true}]}']);
  });

  test('Takes the place of the oldest dialog of the client when the folder is full', async () => {
    mocks.limits.dialogFiltersChats = 3;
    haveFolder(['702', '703']);
    remember(701, false);
    remember(702);
    remember(703);
    know('701');

    await togglePinned('701');

    expect(telegram[FOLDER_ID]).toMatchObject({ pinnedChatIds: ['701', BOT], includedChatIds: ['703'] });
    expect(mocks.view).toEqual({ folderId: FOLDER_ID, extraChatIds: ['702'] });
    expect(getRow(701)).toMatchObject({ in_telegram: true });
    expect(getRow(702)).toMatchObject({ in_telegram: false });
  });

  test('Is pinned for the seller when the server did not hear of it', async () => {
    haveFolder(['702']);
    remember(701, false);
    know('701');
    mocks.updateFolder.mockRejectedValue(new Error('offline'));

    await togglePinned('701');

    expect(telegram[FOLDER_ID].pinnedChatIds).toEqual(['701', BOT]);
    // The service marks the dialog by what the folder of Telegram names at its next look
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Is not pinned when this tab has no key of it', async () => {
    haveFolder(['702']);
    remember(701, false);

    await togglePinned('701');

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(getRow(701)).toMatchObject({ in_telegram: false });
    expect(mocks.showNotification).toHaveBeenCalledWith({ message: FOLDER_EDIT_FAILED, tabId: TAB_ID });
  });
});

describe('Folder saved whole', () => {
  test('Goes by the request that keeps the chats this session does not know, for the folder of the answers', () => {
    haveFolder();

    expect(getGbFolderSaveMethod(FOLDER_ID)).toBe('saveGbChatFolder');
    expect(getGbFolderSaveMethod(OTHER_FOLDER_ID)).toBe('editChatFolder');
  });

  test('Goes the regular way while there is no folder of the answers', () => {
    expect(getGbFolderSaveMethod(FOLDER_ID)).toBe('editChatFolder');
  });
});

describe('Chat the seller deletes', () => {
  test('Leaves the folders to the app while there is no folder of the answers', async () => {
    const foldersById = { [OTHER_FOLDER_ID]: { id: OTHER_FOLDER_ID } } as never;

    expect(takeChatOutOfGbFolder(foldersById, '701')).toBe(foldersById);
    await flush();

    expect(mocks.callApi).not.toHaveBeenCalled();
  });

  test('Leaves the folder of the answers here, and the other folders go back to the app', async () => {
    haveFolder(['701', '702']);
    remember(701);
    const other = { id: OTHER_FOLDER_ID };
    const foldersById = { [FOLDER_ID]: getShownFolder(), [OTHER_FOLDER_ID]: other } as never;

    expect(takeChatOutOfGbFolder(foldersById, '701')).toEqual({ [OTHER_FOLDER_ID]: other });
    await flush();

    expect(telegram[FOLDER_ID].includedChatIds).toEqual(['702']);
    expect(getRow(701)).toBeUndefined();
  });

  test('Is forgotten when only the server kept it in the folder', async () => {
    haveFolder(['702']);
    remember(701, false);

    takeChatOutOfGbFolder({ [FOLDER_ID]: getShownFolder() } as never, '701');
    await flush();

    expect(getRow(701)).toBeUndefined();
    expect(mocks.view.extraChatIds).toEqual([]);
  });

  test('Asks nobody when the chat was not in the folder', async () => {
    haveFolder(['702']);

    takeChatOutOfGbFolder({ [FOLDER_ID]: getShownFolder() } as never, '701');
    await flush();

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(mocks.updateFolder).not.toHaveBeenCalled();
    // Most chats the seller deletes are not of the folder, and the service has nothing to look at
    expect(mocks.noteFolderEdited).not.toHaveBeenCalled();
  });

  test('Shows the seller nothing when the folder could not be changed: they asked for no change of it', async () => {
    haveFolder(['701', '702']);
    editError = { message: 'FLOOD_WAIT_30' };

    takeChatOutOfGbFolder({ [FOLDER_ID]: getShownFolder() } as never, '701');
    await flush();

    expect(mocks.showNotification).not.toHaveBeenCalled();
    expect(mocks.noteFolderEdited).toHaveBeenCalledTimes(1);
  });
});

describe('Account that is not logged in', () => {
  test('Changes nothing', async () => {
    haveFolder(['701']);
    know('702');
    mocks.global.currentUserId = undefined;

    await putIn('702');
    await takeOut('701');

    expect(mocks.callApi).not.toHaveBeenCalled();
    expect(mocks.updateFolder).not.toHaveBeenCalled();
  });
});
