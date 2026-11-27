import { addActionHandler } from '../global';

import type { ApiMessage } from '../api/types';
import type { ActionReturnType } from '../global/types';

import { initActivityTracking } from './activity';
import { handleAutoReplyMessage, startAutoReply, stopAutoReply } from './autoReply';
import { setRebindHandler } from './backend';
import { bindToBot, handleBindingMessage } from './binding';
import { exchangeDevAuthToken } from './devAuth';
import { handleIngestMessage, startIngest, stopIngest } from './ingest';
import { addServiceListener, getIsServiceActive, initLifecycle } from './lifecycle';
import { startServerState, stopServerState } from './serverState';
import { handleSendUpdate } from './telegram';

// Telegram updates reach only the master tab, and every `apiUpdate` handler runs for every update,
// so this single handler only routes them and never returns a new global
addActionHandler('apiUpdate', (global, actions, update): ActionReturnType => {
  switch (update['@type']) {
    case 'updateMessageSendSucceeded':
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
  }
});

setRebindHandler(async () => (await bindToBot()).isBound);
initActivityTracking();
addServiceListener(handleServiceChange);
initLifecycle();

function handleServiceChange() {
  if (getIsServiceActive()) {
    startServerState();
    startAutoReply();
    startIngest();
    void exchangeDevAuthToken();
  } else {
    stopIngest();
    stopAutoReply();
    stopServerState();
  }
}

// The single entry point for server messages while the service runs
function handleNewMessage(message: ApiMessage) {
  handleBindingMessage(message);
  handleAutoReplyMessage(message);
  handleIngestMessage(message);
}
