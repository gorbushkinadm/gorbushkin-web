import { getActions, getGlobal, setGlobal } from '../global';

import type { ApiChatFolder } from '../api/types';

import { updateTabState } from '../global/reducers/tabs';

// The tab the app opens with
const FIRST_FOLDER_INDEX = 0;

// A folder this client has changed is shown to the app, in every tab.
//
// Telegram tells the other apps of the account about a change of a folder and not the one that made it,
// so the app is told here, the way Telegram would. The app takes such news as coming from another app,
// where the folder may have been removed, and brings every tab that has the folder open back to all the
// chats. A change made here removes nothing, and the folder of the answers is changed after every
// answer: a seller who keeps it open would be thrown out of it all day. So the tabs are put back to the
// folders they had open.
export function showFolderChange(folderId: number, folder: ApiChatFolder) {
  const openFolders = Object.values(getGlobal().byTabId).map(({ id, activeChatFolder }) => ({ id, activeChatFolder }));

  const restore = () => {
    let global = getGlobal();
    // Only what the app has done is undone: a tab moved to all the chats. A tab that was closed
    // meanwhile has no state to put back.
    const movedTabs = openFolders.filter(({ id, activeChatFolder }) => (
      activeChatFolder !== FIRST_FOLDER_INDEX && global.byTabId[id]?.activeChatFolder === FIRST_FOLDER_INDEX
    ));
    if (!movedTabs.length) return;

    movedTabs.forEach(({ id, activeChatFolder }) => {
      global = updateTabState(global, { activeChatFolder }, id);
    });
    setGlobal(global);
  };

  // The app is told at once, so that no screen is drawn between its move and the way back. A call made
  // while another action runs is put off by the app until that one ends, and the way back waits with it.
  const told = getActions().apiUpdate(
    { '@type': 'updateChatFolder', id: folderId, folder }, { forceSyncOnIOs: true },
  ) as Promise<void> | undefined;
  restore();
  void told?.then(restore, restore);
}
