import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';
import { Api as GramJs } from '../../../lib/gramjs';

import type { ApiChatFolder } from '../../types';

import { getApiChatIdFromMtpPeer } from '../apiBuilders/peers';
import { buildInputPeer } from '../gramjsBuilders';
import localDb from '../localDb';

const mocks = vi.hoisted(() => ({ invokeRequest: vi.fn(), sendApiUpdate: vi.fn() }));

vi.mock('./client', () => ({ invokeRequest: mocks.invokeRequest }));
vi.mock('../updates/apiUpdateEmitter', () => ({ sendApiUpdate: mocks.sendApiUpdate }));

const { editGbChatFolder, saveGbChatFolder } = await import('./gorbushkin');

const FOLDER_ID = 2;
const TITLE = 'Автоответы';
// The key Telegram itself names a chat of the folder by, and the one this session has for a chat
const TELEGRAM_HASH = '900';
const SESSION_HASH = '100';
const CHANNEL = '-1000000000042';
// For this long a save of the folder whole keeps a chat that was put into the folder
const RECENT_ADD_MS = 600000;
const GROUP = '-42';

type Lists = {
  pinned?: string[];
  included?: string[];
  excluded?: string[];
};

// The folders Telegram has
let filters: GramJs.TypeDialogFilter[];
let requests: string[];
let saveError: { message: string } | undefined;
// Telegram answers a request to read the folders only when the test lets it
let heldReads: (() => void)[] | undefined;
// The module remembers when it has put a chat into a folder, so every test starts an hour later
let now = Date.UTC(2026, 0, 1);

const telegramPeer = (id: string) => buildInputPeer(id, TELEGRAM_HASH);

function haveFolder({ pinned = [], included = [], excluded = [] }: Lists) {
  filters.push(new GramJs.DialogFilter({
    id: FOLDER_ID,
    title: new GramJs.TextWithEntities({ text: TITLE, entities: [] }),
    pinnedPeers: pinned.map(telegramPeer),
    includePeers: included.map(telegramPeer),
    excludePeers: excluded.map(telegramPeer),
  }));
}

function getSaved() {
  const filter = filters.find((item) => 'id' in item && item.id === FOLDER_ID);
  if (!(filter instanceof GramJs.DialogFilter || filter instanceof GramJs.DialogFilterChatlist)) {
    throw new Error('No folder');
  }

  return filter;
}

// "id:key" of every chat of a list, which tells whose peer the chat is named by
function describePeers(peers: GramJs.TypeInputPeer[]) {
  return peers.map((peer) => {
    const id = getApiChatIdFromMtpPeer(peer);

    return peer instanceof GramJs.InputPeerUser || peer instanceof GramJs.InputPeerChannel
      ? `${id}:${peer.accessHash}`
      : id;
  });
}

function copyFilter(filter: GramJs.TypeDialogFilter) {
  if (filter instanceof GramJs.DialogFilter) {
    return new GramJs.DialogFilter({
      ...filter,
      pinnedPeers: [...filter.pinnedPeers],
      includePeers: [...filter.includePeers],
      excludePeers: [...filter.excludePeers],
    });
  }

  if (filter instanceof GramJs.DialogFilterChatlist) {
    return new GramJs.DialogFilterChatlist({
      ...filter, pinnedPeers: [...filter.pinnedPeers], includePeers: [...filter.includePeers],
    });
  }

  return filter;
}

function answer(request: unknown, params: { shouldThrow?: boolean } = {}) {
  if (request instanceof GramJs.messages.GetDialogFilters) {
    requests.push(`read${params.shouldThrow ? ':throws' : ''}`);
    // What Telegram had at the moment it was asked, and not what it was told later
    const read = { filters: filters.map(copyFilter) };
    if (!heldReads) return Promise.resolve(read);

    return new Promise((resolve) => {
      heldReads!.push(() => resolve(read));
    });
  }

  if (request instanceof GramJs.messages.UpdateDialogFilter) {
    requests.push(`save${params.shouldThrow ? ':throws' : ''}`);
    if (saveError) return params.shouldThrow ? Promise.reject(saveError) : Promise.resolve(undefined);

    filters = filters.map((item) => ('id' in item && item.id === request.id ? request.filter! : item));

    return Promise.resolve(true);
  }

  return Promise.reject(new Error('Unexpected request'));
}

function buildFolder(update: Partial<ApiChatFolder>): ApiChatFolder {
  return {
    id: FOLDER_ID,
    title: { text: TITLE },
    includedChatIds: [],
    excludedChatIds: [],
    ...update,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  now += RECENT_ADD_MS * 6;
  vi.setSystemTime(now);

  filters = [new GramJs.DialogFilterDefault()];
  requests = [];
  saveError = undefined;
  heldReads = undefined;
  localDb.users = {};
  localDb.chats = {};

  mocks.invokeRequest.mockImplementation(answer);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Change of the chats of a folder', () => {
  test('Adds a chat by the key it came with and keeps the rest as Telegram names them', async () => {
    haveFolder({ pinned: ['555'], included: ['701'] });

    const folder = await editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '702', accessHash: SESSION_HASH }] });

    expect(describePeers(getSaved().pinnedPeers)).toEqual(['555:900']);
    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', '702:100']);
    expect(folder).toMatchObject({
      id: FOLDER_ID, title: { text: TITLE }, pinnedChatIds: ['555'], includedChatIds: ['701', '702'],
    });
  });

  test('Asks Telegram in a way that lets the caller see a refusal', async () => {
    haveFolder({ included: ['701'] });

    await editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '702', accessHash: SESSION_HASH }] });
    expect(requests).toEqual(['read:throws', 'save:throws']);

    saveError = { message: 'FILTER_INCLUDE_EMPTY' };
    await expect(editGbChatFolder({ id: FOLDER_ID, removeIds: ['701'] })).rejects.toEqual(saveError);
  });

  test('Takes a channel with its key, a basic group without one, and no person without a key', async () => {
    haveFolder({ included: ['701'] });

    await editGbChatFolder({
      id: FOLDER_ID,
      addPeers: [{ id: CHANNEL, accessHash: SESSION_HASH }, { id: GROUP }, { id: '702' }, { id: '-1000000000043' }],
    });

    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', `${CHANNEL}:100`, GROUP]);
  });

  test('Moves dialogs out and puts new ones in by one request', async () => {
    haveFolder({ pinned: ['555'], included: ['701', '702', '703'] });

    await editGbChatFolder({
      id: FOLDER_ID, addPeers: [{ id: '704', accessHash: SESSION_HASH }], evictIds: ['701', '555'],
    });

    // A pinned chat is never moved out to make room
    expect(describePeers(getSaved().pinnedPeers)).toEqual(['555:900']);
    expect(describePeers(getSaved().includePeers)).toEqual(['702:900', '703:900', '704:100']);
    expect(requests).toEqual(['read:throws', 'save:throws']);
  });

  test('Pins a chat of the folder by the key of Telegram, whatever key the session has', async () => {
    haveFolder({ pinned: ['555'], included: ['701', '702'] });

    const folder = await editGbChatFolder({ id: FOLDER_ID, pinPeers: [{ id: '702', accessHash: SESSION_HASH }] });

    expect(describePeers(getSaved().pinnedPeers)).toEqual(['702:900', '555:900']);
    expect(describePeers(getSaved().includePeers)).toEqual(['701:900']);
    expect(folder).toMatchObject({ pinnedChatIds: ['702', '555'], includedChatIds: ['701'] });
  });

  test('Pins a chat of the folder the session has no key of, and a new one by its own key', async () => {
    haveFolder({ included: ['701'] });

    await editGbChatFolder({ id: FOLDER_ID, pinPeers: [{ id: '701' }] });
    await editGbChatFolder({ id: FOLDER_ID, pinPeers: [{ id: '702', accessHash: SESSION_HASH }] });

    expect(describePeers(getSaved().pinnedPeers)).toEqual(['702:100', '701:900']);
    expect(describePeers(getSaved().includePeers)).toEqual([]);
  });

  test('Unpins a chat, which stays in the folder', async () => {
    haveFolder({ pinned: ['555', '701'], included: ['702'] });

    await editGbChatFolder({ id: FOLDER_ID, unpinIds: ['701'] });

    expect(describePeers(getSaved().pinnedPeers)).toEqual(['555:900']);
    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', '702:900']);
  });

  test('Takes a chat out wherever the folder names it', async () => {
    haveFolder({ pinned: ['555', '701'], included: ['702', '703'] });

    await editGbChatFolder({ id: FOLDER_ID, removeIds: ['701', '702'] });

    expect(describePeers(getSaved().pinnedPeers)).toEqual(['555:900']);
    expect(describePeers(getSaved().includePeers)).toEqual(['703:900']);
  });

  test('Lifts the exclusion of a chat that is put in and keeps the other ones', async () => {
    haveFolder({ included: ['701'], excluded: ['702', '703'] });

    await editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '702', accessHash: SESSION_HASH }] });

    const saved = getSaved();
    expect(describePeers(saved.includePeers)).toEqual(['701:900', '702:100']);
    expect(saved instanceof GramJs.DialogFilter && describePeers(saved.excludePeers)).toEqual(['703:900']);
  });

  test('Changes a folder shared by a link, which has no excluded chats', async () => {
    filters.push(new GramJs.DialogFilterChatlist({
      id: FOLDER_ID,
      title: new GramJs.TextWithEntities({ text: TITLE, entities: [] }),
      pinnedPeers: [],
      includePeers: [telegramPeer(CHANNEL)],
    }));

    const folder = await editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '701', accessHash: SESSION_HASH }] });

    expect(getSaved()).toBeInstanceOf(GramJs.DialogFilterChatlist);
    expect(describePeers(getSaved().includePeers)).toEqual([`${CHANNEL}:900`, '701:100']);
    expect(folder).toMatchObject({ isChatList: true, includedChatIds: [CHANNEL, '701'] });
  });

  test('Answers with nothing and saves nothing when Telegram has no such folder', async () => {
    expect(await editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '701', accessHash: SESSION_HASH }] }))
      .toBeUndefined();
    expect(requests).toEqual(['read:throws']);
  });
});

describe('Two changes at once', () => {
  test('Go one after the other, so that the second reads what the first has saved', async () => {
    haveFolder({ included: ['701'] });
    heldReads = [];

    const first = editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '702', accessHash: SESSION_HASH }] });
    const second = editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '703', accessHash: SESSION_HASH }] });
    await vi.waitFor(() => expect(heldReads).toHaveLength(1));

    heldReads.shift()!();
    await first;
    await vi.waitFor(() => expect(heldReads).toHaveLength(1));
    heldReads.shift()!();
    await second;

    expect(requests).toEqual(['read:throws', 'save:throws', 'read:throws', 'save:throws']);
    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', '702:100', '703:100']);
  });

  test('Do not stop at the one Telegram refused', async () => {
    haveFolder({ included: ['701'] });
    saveError = { message: 'FLOOD_WAIT_5' };
    const refused = editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '702', accessHash: SESSION_HASH }] });
    await expect(refused).rejects.toEqual(saveError);

    saveError = undefined;
    await editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '703', accessHash: SESSION_HASH }] });

    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', '703:100']);
  });

  test('Take a folder saved whole into the same line', async () => {
    haveFolder({ included: ['701'] });
    heldReads = [];

    const edit = editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '702', accessHash: SESSION_HASH }] });
    const save = saveGbChatFolder({
      id: FOLDER_ID, folderUpdate: buildFolder({ title: { text: 'Покупатели' }, includedChatIds: ['701', '702'] }),
    });
    await vi.waitFor(() => expect(heldReads).toHaveLength(1));

    heldReads.shift()!();
    await edit;
    await vi.waitFor(() => expect(heldReads).toHaveLength(1));
    heldReads.shift()!();
    await save;

    // Read before the change, the folder would be saved without the chat the session has no key of
    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', '702:100']);
    expect(getSaved().title.text).toBe('Покупатели');
  });
});

describe('Folder saved whole', () => {
  test('Keeps the chats this session does not know, by the keys of Telegram', async () => {
    haveFolder({ pinned: ['555'], included: ['701', '702'], excluded: ['801'] });

    await saveGbChatFolder({
      id: FOLDER_ID,
      folderUpdate: buildFolder({
        title: { text: 'Покупатели' },
        pinnedChatIds: ['555'],
        includedChatIds: ['701', '702'],
        excludedChatIds: ['801'],
      }),
    });

    const saved = getSaved();
    expect(saved.title.text).toBe('Покупатели');
    expect(describePeers(saved.pinnedPeers)).toEqual(['555:900']);
    expect(describePeers(saved.includePeers)).toEqual(['701:900', '702:900']);
    expect(saved instanceof GramJs.DialogFilter && describePeers(saved.excludePeers)).toEqual(['801:900']);
  });

  test('Takes a chat new to the folder by the key of the session, and no chat the session has no key of', async () => {
    haveFolder({ included: ['701'] });
    localDb.users['702'] = { accessHash: BigInt(SESSION_HASH) } as never;

    await saveGbChatFolder({
      id: FOLDER_ID, folderUpdate: buildFolder({ includedChatIds: ['701', '702', '703'] }),
    });

    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', '702:100']);
  });

  test('Lets go of the chats the seller has taken out, and moves a chat between the lists', async () => {
    haveFolder({ pinned: ['555'], included: ['701', '702'], excluded: ['801'] });

    await saveGbChatFolder({
      id: FOLDER_ID,
      folderUpdate: buildFolder({ pinnedChatIds: ['555'], includedChatIds: ['702', '801'], excludedChatIds: ['801'] }),
    });

    const saved = getSaved();
    expect(describePeers(saved.includePeers)).toEqual(['702:900', '801:900']);
    // Telegram ignores an exclusion of a chat the folder names
    expect(saved instanceof GramJs.DialogFilter && describePeers(saved.excludePeers)).toEqual([]);
  });

  test('Keeps a dialog that got into the folder while the screen was open, and tells the app', async () => {
    haveFolder({ pinned: ['555'], included: ['701'] });
    // The screen has read the folder, and then the auto-reply has answered in one more dialog
    const folderUpdate = buildFolder({
      title: { text: 'Покупатели' }, pinnedChatIds: ['555'], includedChatIds: ['701'],
    });
    await editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '702', accessHash: SESSION_HASH }] });
    vi.setSystemTime(now + RECENT_ADD_MS - 1);

    await saveGbChatFolder({ id: FOLDER_ID, folderUpdate });

    expect(getSaved().title.text).toBe('Покупатели');
    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', '702:100']);
    expect(mocks.sendApiUpdate).toHaveBeenCalledWith({
      '@type': 'updateChatFolder',
      id: FOLDER_ID,
      folder: expect.objectContaining({ includedChatIds: ['701', '702'] }),
    });
  });

  test('Lets go of a dialog that got into the folder long before the save', async () => {
    haveFolder({ included: ['701'] });
    await editGbChatFolder({ id: FOLDER_ID, addPeers: [{ id: '702', accessHash: SESSION_HASH }] });
    vi.setSystemTime(now + RECENT_ADD_MS);

    await saveGbChatFolder({ id: FOLDER_ID, folderUpdate: buildFolder({ includedChatIds: ['701'] }) });

    expect(describePeers(getSaved().includePeers)).toEqual(['701:900']);
  });

  test('Lets go of a fresh dialog the screen itself has excluded, and of one of another folder', async () => {
    haveFolder({ included: ['701'] });
    filters.push(new GramJs.DialogFilter({
      id: FOLDER_ID + 1,
      title: new GramJs.TextWithEntities({ text: 'Работа', entities: [] }),
      pinnedPeers: [],
      includePeers: [telegramPeer('701'), telegramPeer('703')],
      excludePeers: [],
    }));
    await editGbChatFolder({
      id: FOLDER_ID,
      addPeers: [{ id: '702', accessHash: SESSION_HASH }, { id: '703', accessHash: SESSION_HASH }],
    });

    await saveGbChatFolder({
      id: FOLDER_ID, folderUpdate: buildFolder({ includedChatIds: ['701', '703'], excludedChatIds: ['702'] }),
    });
    await saveGbChatFolder({
      id: FOLDER_ID + 1, folderUpdate: buildFolder({ id: FOLDER_ID + 1, includedChatIds: ['701'] }),
    });

    expect(describePeers(getSaved().includePeers)).toEqual(['701:900', '703:100']);
    const other = filters.find((item) => 'id' in item && item.id === FOLDER_ID + 1) as GramJs.DialogFilter;
    expect(describePeers(other.includePeers)).toEqual(['701:900']);
  });

  test('Tells the app about the folder as it is saved', async () => {
    haveFolder({ included: ['701'] });
    const folderUpdate = buildFolder({ includedChatIds: ['701'] });

    await saveGbChatFolder({ id: FOLDER_ID, folderUpdate });

    expect(mocks.sendApiUpdate).toHaveBeenCalledWith({
      '@type': 'updateChatFolder', id: FOLDER_ID, folder: folderUpdate,
    });
    // The failures are shown by the app itself, as for any folder
    expect(requests).toEqual(['read', 'save']);
  });

  test('Tells the app nothing when Telegram has refused', async () => {
    haveFolder({ included: ['701'] });
    saveError = { message: 'FILTER_TITLE_EMPTY' };

    await saveGbChatFolder({ id: FOLDER_ID, folderUpdate: buildFolder({ includedChatIds: ['701'] }) });

    expect(mocks.sendApiUpdate).not.toHaveBeenCalled();
  });

  test('Does not make the folder anew when it is gone from Telegram', async () => {
    await saveGbChatFolder({ id: FOLDER_ID, folderUpdate: buildFolder({ includedChatIds: ['701'] }) });

    expect(requests).toEqual(['read']);
    expect(mocks.sendApiUpdate).not.toHaveBeenCalled();
  });
});
