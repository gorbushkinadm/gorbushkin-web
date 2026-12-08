import { getActions, getGlobal } from '../global';

import type { ApiChatFolder } from '../api/types';
import type { GbFolder } from './types';

import { selectChat, selectChatFolder, selectUser } from '../global/selectors';
import { selectCurrentLimit } from '../global/selectors/limits';
import { isChannelId, isUserId } from '../util/entities/ids';
import { callApi } from '../api/gramjs';
import { FOLDER_EDIT_FAILED, FOLDER_LAST_CHAT } from './ui/labels';
import { fetchFolder, updateFolder } from './backend';
import { selectChatListDate } from './chatDate';
import { getErrorText } from './errors';
import { noteFolderEdited } from './folder';
import { buildFolderView, orderChatsByListDate, planFolderChange } from './folderPlan';
import { getGbFolderId, getIsGbFolderExtraChat, setGbFolderView } from './folderView';
import { logGb } from './log';

// What the seller does to the folder of the answers by hand, through the regular menus of the app: puts a
// chat into it, takes one out, pins one. The app's own handlers are not fit for this folder:
//
// - they save a folder whole, built from the chats this tab happens to know, and the folder of the answers is
//   full of old dialogs a fresh session has not seen;
// - they know nothing of the dialogs the folder is shown with that the folder of Telegram does not name;
// - a full folder is a refusal for them, and here the oldest chat that is not pinned makes way.
//
// So the handlers of the app hand this folder over to the functions below. Unlike the service (`folder.ts`)
// these work in any tab, the one the seller clicks in: all they need is the folder as the tab shows it.

// Telegram does not save a folder that names no chat
const EMPTY_FOLDER_ERROR = 'FILTER_INCLUDE_EMPTY';
// This tab has no key for the chat, and without one Telegram takes no chat into a folder
const NO_KEY_ERROR = 'NO_ACCESS_HASH';

type FolderEdits = {
  chatId: string;
  idsToRemove: number[];
  idsToAdd: number[];
};

// The window "add to folder" of a chat, which names the folders to put the chat into and to take it out of.
// The folder of the answers is dealt with here, and the lists come back without it.
export function takeGbFolderEdits({ chatId, idsToRemove, idsToAdd }: FolderEdits, tabId: number) {
  const folderId = getGbFolderId();
  if (folderId === undefined) return { idsToRemove, idsToAdd };

  const otherIdsToAdd = idsToAdd.filter((id) => id !== folderId);
  const global = getGlobal();
  const limit = selectCurrentLimit(global, 'dialogFiltersChats');
  // The app changes no folder at all when one of those the chat is to get into is full, and says so
  const isRefusedByApp = otherIdsToAdd.some((id) => (
    (selectChatFolder(global, id)?.includedChatIds.length ?? 0) >= limit
  ));

  if (!isRefusedByApp && idsToRemove.includes(folderId)) {
    run(takeOut(folderId, chatId), tabId);
  } else if (!isRefusedByApp && idsToAdd.includes(folderId)) {
    run(takeIn(folderId, chatId, false, tabId), tabId);
  }

  return {
    idsToRemove: idsToRemove.filter((id) => id !== folderId),
    idsToAdd: otherIdsToAdd,
  };
}

// "Pin" and "unpin" of a chat inside a folder. Answers whether the folder is the one of the answers, in
// which case the chat is being dealt with here.
export function toggleGbFolderChatPinned(folderId: number, chatId: string, tabId: number) {
  if (folderId !== getGbFolderId()) return false;

  const folder = selectChatFolder(getGlobal(), folderId);
  if (folder?.pinnedChatIds?.includes(chatId)) {
    run(unpin(folderId, chatId), tabId);
  } else {
    run(takeIn(folderId, chatId, true, tabId), tabId);
  }

  return true;
}

// The request that saves a folder whole, as the screen of a folder in the settings does. For the folder of
// the answers it is the one that keeps the chats this session does not know.
export function getGbFolderSaveMethod(folderId: number) {
  return folderId === getGbFolderId() ? 'saveGbChatFolder' : 'editChatFolder';
}

// A chat the seller deletes leaves every folder. The folder of the answers lets it go here, and the rest of
// the folders come back for the app to deal with.
export function takeChatOutOfGbFolder(foldersById: Record<number, ApiChatFolder>, chatId: string) {
  const folderId = getGbFolderId();
  if (folderId === undefined || !foldersById[folderId]) return foldersById;

  const { [folderId]: gbFolder, ...otherFoldersById } = foldersById;
  const isInFolder = gbFolder.includedChatIds.includes(chatId) || gbFolder.pinnedChatIds?.includes(chatId)
    || getIsGbFolderExtraChat(chatId);
  // The seller has asked for no change of a folder, so a failure is not theirs to read about
  if (isInFolder) run(takeOut(folderId, chatId));

  return otherFoldersById;
}

// Puts the chat into the folder of Telegram, pinned or not. A dialog the folder was only shown with gets
// into the folder of Telegram this way too.
async function takeIn(folderId: number, chatId: string, shouldPin: boolean, tabId: number) {
  const global = getGlobal();
  const { currentUserId } = global;
  const folder = selectChatFolder(global, folderId);
  if (!folder || !currentUserId) return;

  const pinnedIds = folder.pinnedChatIds || [];
  const includedIds = folder.includedChatIds;
  const isExtra = getIsGbFolderExtraChat(chatId);
  const isNamed = pinnedIds.includes(chatId) || includedIds.includes(chatId);
  const accessHash = selectChat(global, chatId)?.accessHash ?? selectUser(global, chatId)?.accessHash;
  let evictIds: string[] = [];

  // Telegram takes a chat into a folder only with its key, a basic group apart: it has none. Looked at
  // first, so that no dialog is moved out for a chat that cannot come in.
  if (!isNamed && !accessHash && (isUserId(chatId) || isChannelId(chatId))) throw new Error(NO_KEY_ERROR);

  if (!isNamed) {
    const limit = selectCurrentLimit(global, 'dialogFiltersChats');

    if (new Set([...pinnedIds, ...includedIds]).size >= limit) {
      // When the chats got into the folder and were answered in only the server knows
      const kept = await fetchFolder();
      const currentGlobal = getGlobal();
      const plan = planFolderChange({
        pinnedIds,
        includedIds,
        // The seller is asking for this very chat, whatever the folder excluded before
        excludedIds: [],
        keptIds: orderChatsByListDate(kept.chats, (id) => selectChatListDate(currentGlobal, id)),
        newIds: [chatId],
        limit,
      });

      if (!plan.addIds.length) {
        // Every chat of the folder is pinned, and a pinned chat is never moved out
        getActions().openLimitReachedModal({ limit: 'dialogFiltersChats', tabId });
        return;
      }

      evictIds = plan.evictIds;
      if (evictIds.length) {
        // As the service does: marked as moved out before they are, so that a tab closed in between does
        // not make them look like chats the seller took out. Shown at once, they never leave the screen.
        show(currentUserId, await updateFolder({
          chats: evictIds.map((id) => ({ chat_id: Number(id), in_telegram: false })),
        }));
      }
    }
  }

  const peer = { id: chatId, accessHash };
  const updatedFolder = await callApi('editGbChatFolder', {
    id: folderId,
    evictIds,
    pinPeers: shouldPin ? [peer] : undefined,
    addPeers: shouldPin ? undefined : [peer],
  });
  // The folder is gone, which the service notices by itself
  if (!updatedFolder) return;

  showInTelegram(folderId, updatedFolder);

  const isPinned = Boolean(updatedFolder.pinnedChatIds?.includes(chatId));
  if (shouldPin ? !isPinned : !isPinned && !updatedFolder.includedChatIds.includes(chatId)) {
    throw new Error(NO_KEY_ERROR);
  }

  // The service would tell the server the same at its next look, which is minutes away
  if (!isNamed && !shouldPin) {
    // The chat the seller has just put in is the newest of the folder, and the last one to make way
    await tellServer(currentUserId, { chats: [{ chat_id: Number(chatId), in_telegram: true, fresh: true }] });
  } else if (isExtra) {
    // A pinned chat never makes way, so only the mark changes
    await tellServer(currentUserId, { chats: [{ chat_id: Number(chatId), in_telegram: true }] });
  }
}

async function unpin(folderId: number, chatId: string) {
  const updatedFolder = await callApi('editGbChatFolder', { id: folderId, unpinIds: [chatId] });
  if (updatedFolder) showInTelegram(folderId, updatedFolder);
}

// Takes the chat out of the folder for good: out of the folder of Telegram and out of what the server
// remembers. A dialog the auto-reply answers in again comes back as a new one.
async function takeOut(folderId: number, chatId: string) {
  const global = getGlobal();
  const { currentUserId } = global;
  const folder = selectChatFolder(global, folderId);
  if (!folder || !currentUserId) return;

  const isExtra = getIsGbFolderExtraChat(chatId);
  const isNamed = folder.includedChatIds.includes(chatId) || Boolean(folder.pinnedChatIds?.includes(chatId));
  // Not a chat of the folder: any chat the seller deletes is asked about here
  if (!isNamed && !isExtra) return;

  if (isNamed) {
    const updatedFolder = await callApi('editGbChatFolder', { id: folderId, removeIds: [chatId] });
    if (updatedFolder) showInTelegram(folderId, updatedFolder);
  }

  const update = { removed: [Number(chatId)] };
  if (isExtra) {
    // Only the server holds this dialog in the folder, so an answer that has not come is a failure
    show(currentUserId, await updateFolder(update));
  } else {
    await tellServer(currentUserId, update);
  }
}

// A report the folder is right without: the service compares what the server remembers with the folder of
// Telegram at every look and puts the difference right
async function tellServer(userId: string, update: Parameters<typeof updateFolder>[0]) {
  try {
    show(userId, await updateFolder(update));
  } catch (err) {
    logGb('Folder report failed', err);
  }
}

function show(userId: string, folder: GbFolder) {
  setGbFolderView(userId, buildFolderView(folder));
}

// Telegram tells the other apps of the account and not the one that made the change
function showInTelegram(folderId: number, folder: ApiChatFolder) {
  getActions().apiUpdate({ '@type': 'updateChatFolder', id: folderId, folder });
}

// Without a tab the failure is only logged
function run(edit: Promise<void>, tabId?: number) {
  void edit.catch((err) => {
    logGb('Folder edit failed', err);
    if (tabId === undefined) return;

    getActions().showNotification({
      message: getErrorText(err).includes(EMPTY_FOLDER_ERROR) ? FOLDER_LAST_CHAT : FOLDER_EDIT_FAILED,
      tabId,
    });
  }).finally(noteFolderEdited);
}
