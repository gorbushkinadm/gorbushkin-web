import { getGlobal, setGlobal } from '../global';

import {
  addFolderViewStorageListener, type GbFolderView, getCachedFolderView, getCachedSettings, setCachedFolderView,
} from './storage';

// The folder of the answers as a tab shows it.
//
// The folder is a chat folder of Telegram, and Telegram limits how many chats one folder names. The dialogs
// that found no room there, or were moved out to make room, are kept on the server of the module. This client
// shows the folder with them, which no other app of the seller does.
//
// The tab of the service learns the list from the server and puts it into the browser storage. Every tab
// reads it from there, so the folder looks the same in all of them. Nothing here talks to the server or to
// Telegram: the folder manager of the app asks this module on every rebuild of a folder.

type TabView = GbFolderView & {
  userId: string;
  // The seller has the folder switched on
  isEnabled: boolean;
};

const listeners = new Set<NoneToVoidFunction>();

// Read from the storage on the first question and after every write to it
let view: TabView | undefined;
let isListening = false;

// The chats a folder is shown with. Called by the folder manager for every folder it builds.
export function addGbFolderChats(folderId: number, includedChatIds: string[]) {
  const { folderId: gbFolderId, extraChatIds } = getView() || {};
  if (folderId !== gbFolderId || !extraChatIds?.length) return includedChatIds;

  return [...includedChatIds, ...extraChatIds];
}

// The folder of the answers, whether the seller has it switched on or not: a folder that is switched off
// stays where it is, with what this client shows in it
export function getGbFolderId() {
  return getView()?.folderId;
}

// A dialog the folder of the answers is shown with that the folder of Telegram does not name
export function getIsGbFolderExtraChat(chatId: string) {
  return Boolean(getView()?.extraChatIds.includes(chatId));
}

// The folder the way into the window of the module stands under: the folder of the answers, while the seller
// has it switched on
export function getGbFolderLinkId() {
  const current = getView();

  return current?.isEnabled ? current.folderId : undefined;
}

export function addGbFolderViewListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

// Called with what the server has answered: by the service, and by the tab the seller changes the folder in
export function setGbFolderView(userId: string, next: GbFolderView) {
  const stored = getCachedFolderView(userId);
  if (stored && stored.folderId === next.folderId && areSameIds(stored.extraChatIds, next.extraChatIds)) return;

  // The write comes back through the storage listener, in this tab as in the others
  listen();
  setCachedFolderView(userId, next);
}

function getView() {
  const { currentUserId } = getGlobal();
  if (!currentUserId) return undefined;

  if (view?.userId !== currentUserId) {
    listen();

    const stored = getCachedFolderView(currentUserId);
    view = {
      userId: currentUserId,
      folderId: stored?.folderId,
      extraChatIds: stored?.extraChatIds || [],
      isEnabled: getCachedSettings(currentUserId)?.folder_enabled === true,
    };
  }

  return view;
}

function listen() {
  if (isListening) return;

  isListening = true;
  addFolderViewStorageListener(handleStorageChange);
}

function handleStorageChange() {
  const previous = view;
  view = undefined;
  const current = getView();

  const isListChanged = previous?.folderId !== current?.folderId
    || !areSameIds(previous?.extraChatIds || [], current?.extraChatIds || []);
  if (isListChanged) {
    rebuildFolder(previous?.folderId);
    if (current?.folderId !== previous?.folderId) rebuildFolder(current?.folderId);
  }

  listeners.forEach((listener) => listener());
}

// The folder manager builds its list of a folder anew only when it is given another object of that folder.
// A copy with the same contents is such an object, and it changes nothing for the other tabs: they are sent
// what differs, and nothing does.
function rebuildFolder(folderId?: number) {
  if (folderId === undefined) return;

  let global = getGlobal();
  const folder = global.chatFolders?.byId[folderId];
  if (!folder) return;

  global = {
    ...global,
    chatFolders: {
      ...global.chatFolders,
      byId: { ...global.chatFolders.byId, [folderId]: { ...folder } },
    },
  };
  setGlobal(global);
}

function areSameIds(left: string[], right: string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}
