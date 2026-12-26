import { addActionHandler } from '../global';

import type { ApiMessage } from '../api/types';
import type { ActionReturnType } from '../global/types';

import { awaitRebinding, startAutoBinding, stopAutoBinding } from './autoBinding';
import { handleAutoReplyMessage, startAutoReply, stopAutoReply } from './autoReply';
import { setRebindHandler } from './backend';
import { handleBindingMessage } from './binding';
import { startCloseGuard, stopCloseGuard } from './closeGuard';
import { exchangeDevAuthToken } from './devAuth';
import {
  handleFolderUpdate, noteNewMessage, startFolder, stopFolder,
} from './folder';
import { initFolderDefault } from './folderDefault';
import { handleIngestMessage, startIngest, stopIngest } from './ingest';
import { addServiceListener, getIsServiceActive, initLifecycle } from './lifecycle';
import { startServerState, stopServerState } from './serverState';
import {
  forgetOrphanJournal, handleServiceStart, handleServiceStop, handleSignOut, handleSignOutAll,
} from './signOut';
import { handleSendUpdate } from './telegram';

// Telegram updates reach only the master tab, and every `apiUpdate` handler runs for every update,
// so this single handler only routes them and never returns a new global
addActionHandler('apiUpdate', (global, actions, update): ActionReturnType => {
  switch (update['@type']) {
    case 'updateMessageSendSucceeded':
      handleSendUpdate(update);
      // A message the seller has sent from this app is a new message of the chat too
      noteNewMessage(update.chatId);
      break;

    case 'updateMessageSendFailed':
      handleSendUpdate(update);
      break;

    case 'updateMessage':
      // Messages from the server arrive as a full `updateMessage` with `isFromNew`.
      // `newMessage` is derived from them and is also emitted for local outgoing messages.
      if (update.isFromNew && update.isFull && getIsServiceActive()) {
        handleNewMessage(update.message);
      }
      break;

    case 'updateChatFolder':
      handleFolderUpdate(update.id, Boolean(update.folder));
      break;
  }
});

// The account signs out of Telegram in this browser (`signOut.ts`). The app runs every handler of an
// action with the state as it is when the action is taken up, and its own handler changes nothing in it
// before it has asked Telegram: the account is still named here.
addActionHandler('signOut', (global): ActionReturnType => {
  handleSignOut(global.currentUserId);
});

// Every account signs out at once, by the button of the lock screen. The app's own handler clears the
// storage and reloads the page after it has asked Telegram, which leaves this one the time it needs.
addActionHandler('signOutAllAccounts', (): ActionReturnType => {
  handleSignOutAll();
});

// Before anything below writes a key of the module
forgetOrphanJournal();

setRebindHandler(awaitRebinding);
addServiceListener(handleServiceChange);
initLifecycle();
// Every tab opens with the folder of the answers, the one of the service or not
initFolderDefault();

// The bar over the page is no part of the service. It brings the components of the app with it, and those
// import the state this module is loaded from, so it is loaded apart, once the handlers above are in place.
void import('./ui/statusBarRoot').then(({ mountStatusBar }) => {
  mountStatusBar();
});

function handleServiceChange() {
  if (getIsServiceActive()) {
    handleServiceStart();
    startServerState();
    startAutoReply();
    startIngest();
    startFolder();
    startAutoBinding();
    startCloseGuard();
    void exchangeDevAuthToken();
  } else {
    stopCloseGuard();
    stopAutoBinding();
    stopFolder();
    stopIngest();
    stopAutoReply();
    stopServerState();
    handleServiceStop();
  }
}

// The single entry point for server messages while the service runs
function handleNewMessage(message: ApiMessage) {
  handleBindingMessage(message);
  handleAutoReplyMessage(message);
  handleIngestMessage(message);
  noteNewMessage(message.chatId);
}
