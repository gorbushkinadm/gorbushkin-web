import { addCallback, removeCallback } from '../lib/teact/teactn';
import { getActions, getGlobal } from '../global';

import type { GlobalState } from '../global/types';

import { selectTabState } from '../global/selectors';
import { selectCurrentLimit } from '../global/selectors/limits';
import { getCurrentTabId } from '../util/establishMultitabRole';
import { getGbFolderId } from './folderView';
import { addFolderViewStorageListener, getCachedSettings } from './storage';

// The folder of the answers is the one a tab opens with, while the seller keeps such a folder.
//
// What a tab knows of the folder when it opens is a copy the browser keeps: the id of the folder, the
// seller's switch, and the list of folders the app itself has kept. Any of them may be out of date. The
// folder was removed in another app of the seller, and Telegram has given its id to another folder. The
// seller has switched the folder off in another browser. The folder was made anew and has another id.
// So the choice is not made once: for a short time after the tab has opened it follows what the tab
// learns, from Telegram and from the tab of the service. It goes by the id and never by the name, which
// the seller may change. A seller who never agreed to the folder, or has switched it off, gets the tab
// the app opens with.
//
// The choice is the seller's as soon as they open another folder, and after that time whatever happens.

// How long the choice follows what the tab learns. The service reads the server within seconds of
// its start, and the app reads the folders of Telegram sooner than that.
const FOLLOW_MS = 20000;
// The tab the app opens with
const FIRST_FOLDER_INDEX = 0;

let isDone = false;
let followTimeout: number | undefined;
// The tab this module has opened, which tells its own choice from the seller's
let openedIndex: number | undefined;
// The seller's switch as the copy of the settings has it, read once per account and after every write
let switchOf: { userId: string; isOn: boolean } | undefined;

export function initFolderDefault() {
  addCallback(update);
  // The tab of the service writes what it has learned from the server; this tab is told as the others are
  addFolderViewStorageListener(handleStorageChange);
  update(getGlobal());
}

function handleStorageChange(userId?: string) {
  // Another account of this browser keeps settings of its own
  if (userId && userId !== getGlobal().currentUserId) return;

  switchOf = undefined;
  update(getGlobal());
}

function update(global: GlobalState) {
  // The state is empty until the app has loaded it
  if (isDone || !('byTabId' in global)) return;

  const { currentUserId } = global;
  const { orderedIds } = global.chatFolders;
  // The folders of the account are not known yet
  if (!currentUserId || global.auth.state !== 'authorizationStateReady' || !orderedIds) return;

  followTimeout ??= window.setTimeout(finish, FOLLOW_MS);

  const { activeChatFolder } = selectTabState(global, getCurrentTabId());
  if (activeChatFolder !== (openedIndex ?? FIRST_FOLDER_INDEX)) {
    // The seller has opened another folder
    finish();
    return;
  }

  const index = selectFolderIndex(global, currentUserId, orderedIds);
  // What was opened on the word of a copy that proved wrong is closed again
  const nextIndex = index ?? FIRST_FOLDER_INDEX;
  openedIndex = index;
  if (nextIndex !== activeChatFolder) {
    getActions().setActiveChatFolder({ activeChatFolder: nextIndex });
  }
}

// Where the folder of the answers stands among the tabs of the folders, when it is to be opened
function selectFolderIndex(global: GlobalState, userId: string, orderedIds: number[]) {
  if (switchOf?.userId !== userId) {
    switchOf = { userId, isOn: getCachedSettings(userId)?.folder_enabled === true };
  }
  if (!switchOf.isOn) return undefined;

  const folderId = getGbFolderId();
  if (folderId === undefined || !global.chatFolders.byId[folderId]) return undefined;

  const index = orderedIds.indexOf(folderId);
  // A folder over the limit of the account is opened by the app with an offer of Premium in its place
  if (index < 0 || index >= selectCurrentLimit(global, 'dialogFilters')) return undefined;

  return index;
}

function finish() {
  isDone = true;
  clearTimeout(followTimeout);
  removeCallback(update);
}
