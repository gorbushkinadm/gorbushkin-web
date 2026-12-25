import { getActions, getGlobal } from '../global';

import type { ApiChatFolder } from '../api/types';
import type { GlobalState } from '../global/types';
import type { GbFolder, GbFolderChatUpdate, GbFolderUpdate } from './types';

import { GB_BOT_USERNAMES } from './config';
import { fetchChatByUsername } from '../global/actions/api/chats';
import { selectBot, selectChat, selectUser } from '../global/selectors';
import { selectCurrentLimit } from '../global/selectors/limits';
import { isChannelId, isUserId } from '../util/entities/ids';
import { callApi } from '../api/gramjs';
import { FOLDER_TITLE } from './ui/labels';
import { fetchFolder, updateFolder } from './backend';
import { selectIsGbBot } from './bots';
import { selectChatListDate } from './chatDate';
import { getElapsed } from './elapsed';
import { getErrorText } from './errors';
import { getIsKnownById } from './folderId';
import { buildFolderView, orderChatsByListDate, planFolderChange } from './folderPlan';
import { showFolderChange } from './folderShow';
import { setGbFolderView } from './folderView';
import { addJournalEntry } from './journal';
import { addOnlineListener, getIsOnline } from './lifecycle';
import { logGb } from './log';
import {
  addServerStateListener, getServerSettings, noteSettingsChange, refreshServerState,
} from './serverState';
import { addFolderViewRemoteListener, getJwt } from './storage';

// The folder of the answers: a chat folder in the seller's Telegram with the bot pinned and every dialog the
// auto-reply has answered in. It is made and filled by the tab of the service, and only while the seller has
// it switched on. The folder is Telegram's own, so every app of the seller shows it.
//
// Telegram limits how many chats a folder names. When the folder is full, its oldest chat that is not
// pinned makes way for a new one, whether the client put it there or the seller did. The oldest chat is
// the one that has had no new message for the longest time, the one the list of chats shows the lowest.
// The server of the module remembers every chat of the folder, the ones moved out included, and this
// client shows the folder with all of them (`folderView.ts`). A chat that was moved out comes back
// when somebody writes there: it is newer then than a chat that stayed, and that one goes instead.

// The dialogs answered in within this time get into the folder of Telegram by one request
const FLUSH_DELAY_MS = 20000;
// A folder that is not in the list of Telegram is looked for once more before it is taken for removed
const RECHECK_DELAY_MS = 30000;
const TOO_MANY_FOLDERS_ERROR = 'DIALOG_FILTERS_TOO_MUCH';
const MINUTE_MS = 60000;
// How long the folder is not asked for again after Telegram has had no room for one more. A seller
// without Premium has ten folders at most, and one who has them all had Telegram asked for the eleventh
// after every answer and every few minutes, all day. Room appears when he removes a folder of his, which
// is seen at once, or gets Premium, which is found out by the next try.
const NO_ROOM_RETRY_MS = 60 * MINUTE_MS;
// And after any other failure to make it, one after another; after the last of them, that long every time
const MAKE_RETRY_DELAYS_MS = [5 * MINUTE_MS, 15 * MINUTE_MS, 30 * MINUTE_MS];
// The icon of the folder. Telegram keeps an emoji for it, and an app that shows icons of folders draws
// the emoji its own way, out of a short list it has pictures for: this one is a speech bubble with a
// check mark in Telegram for macOS, a speech bubble with a dot in Telegram Desktop and a plain speech
// bubble in the web apps. It is given once, to a new folder: the seller may pick another icon in any app,
// since the folder is known by its id and a change of its chats saves the rest of it as Telegram has it.
const FOLDER_EMOTICON = '✅';

export type FolderStatus =
  // The seller has not switched the folder on, or the server knows no folders
  'off'
  // Switched on, and the service has not got to it yet
  | 'waiting'
  | 'ready'
  // Telegram has no room for one more folder
  | 'noRoom'
  // The bot to pin there was not found
  | 'noBot'
  | 'failed'
  // The folder is there, and Telegram did not take the last change of it
  | 'notSaved';

export type FolderState = {
  status: FolderStatus;
  // Raw error text
  detail?: string;
};

type MadeFolder = {
  id: number;
  folder: ApiChatFolder;
  // Made by this very call, and not found among the folders as made before
  isNew: boolean;
};

// The folder could not be made
type MakeRefusal = {
  status: FolderStatus;
  // Device clock in milliseconds
  date: number;
  // How many folders the seller had then
  folderCount: number;
  // How many times in a row it could not be made
  tries: number;
};

const listeners = new Set<NoneToVoidFunction>();

let isRunning = false;
// Changes on every stop, so that whatever was waiting notices it
let runId = 0;
let state: FolderState = { status: 'waiting' };
// The last answer of the server
let kept: GbFolder | undefined;
// The dialogs answered in that the folder of Telegram has not been asked to take yet, in the order of the answers
const pendingIds = new Set<string>();
let isSyncing = false;
let isSyncRequested = false;
let flushTimeout: number | undefined;
let recheckTimeout: number | undefined;
// The seller's switch as the previous look at the settings found it
let wasEnabled: boolean | undefined;
// A folder the server knows that the list of Telegram did not have at the last look
let suspect: { folderId: number; isSwitchedOn: boolean } | undefined;
// Reports go to the server one at a time: each answer is the whole of the folder, and the last one is kept
let reportQueue: Promise<unknown> = Promise.resolve();
// The chats of the last answer of the server that the folder of Telegram does not name
let movedOut: { source?: GbFolder; ids: Set<string> } = { ids: new Set() };
// The last try to make the folder, when it came to nothing
let makeRefusal: MakeRefusal | undefined;

// The settings are read at the start, every few minutes and after every save, the seller's switch among them
addServerStateListener(() => {
  if (isRunning) requestSync();
});
addOnlineListener(() => {
  if (isRunning && getIsOnline()) requestSync();
});
// The seller changes the folder by hand in any tab (`folderEdit.ts`), and that tab writes what the server
// has answered. What this one has read before is behind by that change.
addFolderViewRemoteListener((userId) => {
  // Another account of this browser has a folder of its own
  if (userId && userId !== getGlobal().currentUserId) return;

  if (isRunning) requestSync();
});

export function startFolder() {
  isRunning = true;
  requestSync();
}

export function stopFolder() {
  isRunning = false;
  runId++;

  clearTimeout(flushTimeout);
  clearTimeout(recheckTimeout);
  flushTimeout = undefined;
  recheckTimeout = undefined;

  // The next start may be for another account
  pendingIds.clear();
  kept = undefined;
  wasEnabled = undefined;
  suspect = undefined;
  makeRefusal = undefined;
  setState({ status: 'waiting' });
}

export function getFolderState() {
  return state;
}

export function addFolderListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

// Called by the auto-reply when Telegram has confirmed an answer
export function noteAnsweredChat(chatId: string) {
  if (!isRunning || getServerSettings()?.folder_enabled !== true) return;

  // Answered in again, the dialog is the newest
  pendingIds.delete(chatId);
  pendingIds.add(chatId);

  flushTimeout ??= window.setTimeout(() => {
    flushTimeout = undefined;
    requestSync();
  }, FLUSH_DELAY_MS);

  void reportAnsweredChat(chatId);
}

// Fed by the `apiUpdate` router with the chat of every new message of the account. A message in a chat
// that was moved out of the folder of Telegram makes the chat newer than the ones that stayed, and the
// next look brings it back. The look waits as it does for the answers, so that several chats come back
// by one request.
export function noteNewMessage(chatId: string) {
  if (!isRunning || !getIsMovedOutChat(chatId) || getServerSettings()?.folder_enabled !== true) return;

  flushTimeout ??= window.setTimeout(() => {
    flushTimeout = undefined;
    requestSync();
  }, FLUSH_DELAY_MS);
}

// Called when the seller has changed the folder by hand in this tab (`folderEdit.ts`). What a sync on its way
// has read is behind by that change, so another one follows it.
export function noteFolderEdited() {
  if (isRunning) requestSync();
}

// Fed by the `apiUpdate` router. A folder removed in another app of the seller is noticed at once: the
// folder of the answers, or any folder while this client waits for room to make its own.
export function handleFolderUpdate(folderId: number, hasFolder: boolean) {
  if (isRunning && !hasFolder && (kept?.folder_id === folderId || makeRefusal)) requestSync();
}

// The server learns about the dialog before the folder of Telegram does. A tab closed in between leaves
// the dialog in the folder as this client shows it, and out of the folder of Telegram.
async function reportAnsweredChat(chatId: string) {
  const { currentUserId, chatFolders } = getGlobal();
  const folderId = kept?.folder_id;
  // Without a folder there is no list. The sync that makes the folder takes the dialog from the pending ones.
  if (!currentUserId || folderId === undefined) return;

  const currentRunId = runId;
  const folder = chatFolders.byId[folderId];
  const isInTelegram = Boolean(folder?.includedChatIds.includes(chatId) || folder?.pinnedChatIds?.includes(chatId));

  try {
    const answer = await report({ chats: [{ chat_id: Number(chatId), in_telegram: isInTelegram, fresh: true }] });
    if (currentRunId !== runId) return;

    kept = answer;
    showFolder(currentUserId);
  } catch (err) {
    logGb('Folder report failed', err);
  }
}

function getIsMovedOutChat(chatId: string) {
  if (movedOut.source !== kept) {
    movedOut = { source: kept, ids: new Set(buildFolderView(kept).extraChatIds) };
  }

  return movedOut.ids.has(chatId);
}

function requestSync() {
  if (isSyncing) {
    isSyncRequested = true;
    return;
  }

  void runSync();
}

async function runSync() {
  const currentRunId = runId;

  isSyncing = true;
  try {
    do {
      isSyncRequested = false;
      await sync(currentRunId);
    } while (isSyncRequested && currentRunId === runId);
  } catch (err) {
    // The next look at the settings, in a few minutes at most, starts it again
    logGb('Folder sync failed', err);
  } finally {
    isSyncing = false;
    // A stop and a start may have happened while this one was on its way
    if (isSyncRequested && isRunning) requestSync();
  }
}

// Brings the folder of Telegram and the list of the server to what the seller has asked for. Every step
// reads what the previous one has left, so a sync that fails halfway is simply run again.
async function sync(currentRunId: number) {
  const { currentUserId } = getGlobal();
  const settings = getServerSettings();
  // Without any of these there is nothing to act on, and each of them tells when it changes
  if (!currentUserId || !getJwt(currentUserId) || !settings || !getIsOnline()) return;

  const { folder_enabled: folderSetting } = settings;
  const isEnabled = folderSetting === true;
  const isSwitchedOn = isEnabled && wasEnabled === false;
  wasEnabled = isEnabled;
  // A seller who switches the folder off and on again asks for it anew
  if (!isEnabled) makeRefusal = undefined;

  // The server knows no folders, or nobody has asked the seller yet: there is nothing kept to look at
  if (folderSetting === undefined || folderSetting === 'unasked') {
    pendingIds.clear();
    setState({ status: 'off' });
    return;
  }

  kept = await fetchFolder();
  if (currentRunId !== runId) return;

  if (kept.folder_id === undefined && !isEnabled) {
    pendingIds.clear();
    showFolder(currentUserId);
    setState({ status: 'off' });
    return;
  }

  const telegram = await callApi('fetchChatFolders');
  if (currentRunId !== runId || !telegram) return;

  let folder = kept.folder_id !== undefined ? telegram.byId[kept.folder_id] : undefined;
  // A folder the seller made after removing the one of the answers may stand under its id, when that is one
  // the apps of Telegram give out, and that folder is the seller's alone.
  if (folder && !getIsAnswersFolder(folder, kept)) folder = undefined;

  if (kept.folder_id !== undefined && !folder) {
    // One list without the folder is not taken for its removal: what goes with it is the whole list of
    // the dialogs. The second look comes after a while.
    if (suspect?.folderId !== kept.folder_id) {
      suspect = { folderId: kept.folder_id, isSwitchedOn };
      recheckTimeout ??= window.setTimeout(() => {
        recheckTimeout = undefined;
        requestSync();
      }, RECHECK_DELAY_MS);
      return;
    }

    // A seller who has just switched the folder on wants one, so the folder that is gone is only forgotten.
    // Otherwise they removed it themselves while it was on, and making another one would bring back
    // what they removed: the switch goes off with it.
    const isRemovedBySeller = isEnabled && !isSwitchedOn && !suspect.isSwitchedOn;
    suspect = undefined;
    kept = await report(isRemovedBySeller ? { forget: true, disable: true } : { forget: true });
    if (currentRunId !== runId) return;

    if (isRemovedBySeller) {
      void addJournalEntry(currentUserId, { date: Date.now(), type: 'folder', status: 'removed' });
      wasEnabled = false;
      pendingIds.clear();
      showFolder(currentUserId);
      setState({ status: 'off' });
      // The server has switched the folder off with that report, and this client goes by the settings
      // it has read. The read below may fail: left to it alone, the next look found the switch on, as
      // it had been, with no folder kept, and made the folder the seller had just removed.
      noteSettingsChange({ folder_enabled: false });
      // The window of the module shows the switch as the server has it now
      await refreshServerState();
      return;
    }
  }
  suspect = undefined;

  if (!isEnabled) {
    // The folder stays where it is, with what this client shows in it. Nothing more is added.
    pendingIds.clear();
    showFolder(currentUserId);
    setState({ status: 'off' });
    return;
  }

  if (kept.folder_id === undefined) {
    const folderCount = Object.keys(telegram.byId).length;
    // What could not be done a while ago is not tried with every answer and every look at the settings
    if (getIsMakingHeld(folderCount, isSwitchedOn)) return;

    const made = await makeFolder(telegram.byId, currentUserId);
    if (currentRunId !== runId) return;
    if (!made) {
      // `makeFolder` has said why, in the state
      makeRefusal = {
        status: state.status, date: Date.now(), folderCount, tries: (makeRefusal?.tries ?? 0) + 1,
      };
      return;
    }
    makeRefusal = undefined;

    kept = await report({ folder_id: made.id });
    if (currentRunId !== runId) return;

    if (kept.folder_id !== made.id) {
      // Another browser of the seller has made its folder a moment earlier, and that one is the folder
      if (made.isNew) await callApi('deleteChatFolder', made.id);
      isSyncRequested = true;
      return;
    }

    if (made.isNew) void addJournalEntry(currentUserId, { date: Date.now(), type: 'folder', status: 'created' });
    folder = made.folder;
  }

  if (!folder || kept.folder_id === undefined) return;

  const folderId = kept.folder_id;
  const pinnedIds = folder.pinnedChatIds || [];
  const includedIds = folder.includedChatIds;
  const namedIds = new Set([...pinnedIds, ...includedIds]);

  // The marks of the server are put right by what the folder of Telegram names. A dialog marked as being
  // there and not found was taken out by the seller in another app.
  const missing = kept.chats
    .filter((chat) => chat.in_telegram && !namedIds.has(String(chat.chat_id)))
    .map((chat) => chat.chat_id);

  const global = getGlobal();
  const newIds = Array.from(pendingIds);
  const keptIds = orderChatsByListDate(kept.chats, (id) => selectChatListDate(global, id));
  const movedOutIds = new Set(buildFolderView(kept).extraChatIds);
  const plan = planFolderChange({
    pinnedIds,
    includedIds,
    excludedIds: folder.excludedChatIds,
    // Whatever the mark of a chat says: a mark that is behind the folder of Telegram is put right below,
    // and until then the chat has its place among the others all the same
    keptIds,
    // Telegram takes a chat into a folder only with its key
    newIds: newIds.filter((id) => namedIds.has(id) || selectUser(global, id)?.accessHash),
    // By the mark of the server alone: a chat marked as being in the folder and not found there was
    // taken out by the seller, and is not to come back
    returnIds: keptIds.filter((id) => movedOutIds.has(id) && getHasPeerKey(global, id)),
    limit: selectCurrentLimit(global, 'dialogFiltersChats'),
  });

  const evictedIds = new Set(plan.evictIds);
  // A pinned chat is never moved out, so it needs no place among the others. The dialogs just answered in
  // are reported below, in the order of the answers.
  const notedIds = new Set([...pinnedIds, ...keptIds, ...newIds]);
  const marks: GbFolderChatUpdate[] = [
    ...kept.chats
      .filter(({ chat_id: chatId, in_telegram: isInTelegram }) => (
        !isInTelegram && namedIds.has(String(chatId)) && !evictedIds.has(String(chatId))
      ))
      .map((chat) => ({ chat_id: chat.chat_id, in_telegram: true })),
    // A chat the seller has put into the folder in another app. From now on it has a place among the
    // others: the newest today, and the one to make way once all the others have come after it.
    ...Array.from(new Set(includedIds))
      .filter((id) => !notedIds.has(id) && !evictedIds.has(id))
      .map((id) => ({ chat_id: Number(id), in_telegram: true, fresh: true })),
    // A dialog is marked as moved out before it is: if the tab closes in between, the dialog is found in the
    // folder of Telegram the next time and marked back. Marked after, it would look like one the seller removed.
    ...plan.evictIds.map((id) => ({ chat_id: Number(id), in_telegram: false })),
  ];
  if (missing.length || marks.length) {
    kept = await report({
      missing: missing.length ? missing : undefined,
      chats: marks.length ? marks : undefined,
    });
    if (currentRunId !== runId) return;
  }

  if (plan.addIds.length || plan.evictIds.length) {
    const addPeers = plan.addIds.map((id) => ({ id, accessHash: selectPeerKey(global, id) }));
    let updatedFolder;
    try {
      updatedFolder = await callApi('editGbChatFolder', { id: folderId, addPeers, evictIds: plan.evictIds });
    } catch (err) {
      if (currentRunId !== runId) return;

      // The dialogs are in the folder as this client shows it, and the next look tries again. The seller is
      // told: a refusal that repeats looks like a folder that waits for something.
      showFolder(currentUserId);
      setFailure(currentUserId, 'notSaved', getErrorText(err));
      return;
    }
    if (currentRunId !== runId) return;

    if (!updatedFolder) {
      // Removed while this sync was on its way
      isSyncRequested = true;
      return;
    }

    showFolderChange(folderId, updatedFolder);
  }

  const inTelegramIds = new Set([...plan.addIds, ...plan.presentIds]);
  const placedMarks: GbFolderChatUpdate[] = [
    // A chat that has come back keeps the time the server has for it: what made it newer is a message,
    // and the server keeps no times of those
    ...plan.addIds
      .filter((id) => !newIds.includes(id))
      .map((id) => ({ chat_id: Number(id), in_telegram: true })),
    ...newIds.map((id) => ({ chat_id: Number(id), in_telegram: inTelegramIds.has(id), fresh: true as const })),
  ];
  if (placedMarks.length) {
    kept = await report({ chats: placedMarks });
    if (currentRunId !== runId) return;

    newIds.forEach((id) => pendingIds.delete(id));
  }

  showFolder(currentUserId);
  setState({ status: 'ready' });
}

// Answers with the folder to use, or with nothing after it has said why there is none
async function makeFolder(foldersById: Record<number, ApiChatFolder>, userId: string): Promise<MadeFolder | undefined> {
  const chat = await fetchChatByUsername(getGlobal(), GB_BOT_USERNAMES[0]);
  const bot = chat && selectBot(getGlobal(), chat.id);
  if (!bot) {
    setState({ status: 'noBot' });
    return undefined;
  }

  // A folder made before, when the server was not told about it: the request to Telegram went through and
  // the one to the server did not. Without this look every such failure would leave one more folder.
  const madeBefore = Object.values(foldersById).find((item) => (
    !item.isChatList && item.title.text === FOLDER_TITLE && item.pinnedChatIds?.includes(bot.id)
  ));
  if (madeBefore) return { id: madeBefore.id, folder: madeBefore, isNew: false };

  // As the app itself counts before it makes a folder. Whether Telegram counts "all chats" too is for
  // Telegram to say: its refusal is told apart below.
  if (Object.keys(foldersById).length >= selectCurrentLimit(getGlobal(), 'dialogFilters')) {
    setFailure(userId, 'noRoom');
    return undefined;
  }

  let created;
  try {
    created = await callApi('createGbChatFolder', {
      title: FOLDER_TITLE,
      emoticon: FOLDER_EMOTICON,
      pinnedPeer: { id: bot.id, accessHash: bot.accessHash },
    });
  } catch (err) {
    const detail = getErrorText(err);
    setFailure(userId, detail.includes(TOO_MANY_FOLDERS_ERROR) ? 'noRoom' : 'failed', detail);
    return undefined;
  }

  if (!created) {
    setFailure(userId, 'failed');
    return undefined;
  }

  const { id, folder, orderedIds } = created;
  showFolderChange(id, folder);
  // Telegram tells the other apps of the account and not the one that made the change
  if (orderedIds) getActions().apiUpdate({ '@type': 'updateChatFoldersOrder', orderedIds });

  return { id, folder, isNew: true };
}

// Whether the making of the folder is put off: it could not be made a while ago, and nothing says that
// it can be now. The seller has made room for it when he has fewer folders than he had then.
function getIsMakingHeld(folderCount: number, isSwitchedOn: boolean) {
  if (!makeRefusal || isSwitchedOn || folderCount < makeRefusal.folderCount) return false;

  const delay = makeRefusal.status === 'noRoom'
    ? NO_ROOM_RETRY_MS
    : MAKE_RETRY_DELAYS_MS[Math.min(makeRefusal.tries, MAKE_RETRY_DELAYS_MS.length) - 1];

  return getElapsed(makeRefusal.date) < delay;
}

// Whether the folder Telegram has under the kept id is still the one of the answers, and not a folder
// the seller has made since he removed that one. The id itself tells it, whatever became of the name and the
// chats: the client takes one that the apps of Telegram do not come to (`folderId.ts`).
//
// The rest is for the folders made before it did, under the first free id, which the apps give to the next
// folder once it is free.
//
// The name tells it: the folder is made with it, and never had another. A folder the seller has renamed
// is known by its chats. The server marks the chats the folder named when this client looked at it
// last, and the folder is the same one while at least half of them are still in it, and the chats the
// server keeps are no fewer in it than the chats it has not heard of. A pinned chat the server does not
// keep counts for neither side: the service does not report the pinned ones.
//
// So is a folder with the bot pinned in it, as this client pins it, and no chat the server has not heard
// of beside it, however few of the marked chats are left. A seller who clears most of his folder in one
// go, on its own screen here or in any other app, leaves it so, and so does one who takes out the only
// dialog there was. By the count alone that folder was taken for removed: the server forgot it with its
// whole list and switched the folder off, while it stood in Telegram with the bot on top.
//
// It used to be enough that a bot of the module was anywhere in the folder, or that the chats the
// server keeps, the ones moved out long ago included, were the most of it. A seller's own folder of bots,
// or of the buyers he deals with, passed for the folder of the answers: every dialog answered in was put
// there, and its oldest chats were moved out when it was full. The bot tells the folder only when the
// server has no chat to know it by, and only pinned, as this client pins it.
function getIsAnswersFolder(folder: ApiChatFolder, keptFolder: GbFolder) {
  if (keptFolder.folder_id !== undefined && getIsKnownById(keptFolder.folder_id)) return true;
  if (folder.title.text === FOLDER_TITLE) return true;

  const global = getGlobal();
  const pinnedIds = new Set(folder.pinnedChatIds);
  const namedIds = new Set([...pinnedIds, ...folder.includedChatIds]);
  const markedIds = keptFolder.chats.filter((chat) => chat.in_telegram).map((chat) => String(chat.chat_id));
  if (!markedIds.length) return Array.from(pinnedIds).some((id) => selectIsGbBot(global, id));

  const keptIds = new Set(keptFolder.chats.map((chat) => String(chat.chat_id)));
  const stayedCount = markedIds.filter((id) => namedIds.has(id)).length;
  const keptCount = Array.from(namedIds).filter((id) => keptIds.has(id)).length;
  const unknownCount = Array.from(namedIds).filter((id) => !keptIds.has(id) && !pinnedIds.has(id)).length;
  if (!unknownCount && Array.from(pinnedIds).some((id) => selectIsGbBot(global, id))) return true;

  return stayedCount * 2 >= markedIds.length && keptCount >= unknownCount;
}

function selectPeerKey(global: GlobalState, chatId: string) {
  return selectChat(global, chatId)?.accessHash ?? selectUser(global, chatId)?.accessHash;
}

// Telegram takes a chat into a folder only with its key, a basic group apart: it has none
function getHasPeerKey(global: GlobalState, chatId: string) {
  return Boolean(selectPeerKey(global, chatId)) || !(isUserId(chatId) || isChannelId(chatId));
}

function report(update: GbFolderUpdate) {
  const answer = reportQueue.then(() => updateFolder(update));
  reportQueue = answer.catch(() => undefined);

  return answer;
}

function showFolder(userId: string) {
  setGbFolderView(userId, buildFolderView(kept));
}

// A failure is tried again every few minutes, and written to the journal once
function setFailure(userId: string, status: 'noRoom' | 'failed' | 'notSaved', detail?: string) {
  if (state.status !== status) {
    void addJournalEntry(userId, {
      date: Date.now(), type: 'folder', status, detail,
    });
  }

  setState({ status, detail });
}

function setState(newState: FolderState) {
  if (newState.status === state.status && newState.detail === state.detail) return;

  state = newState;
  listeners.forEach((listener) => listener());
}
