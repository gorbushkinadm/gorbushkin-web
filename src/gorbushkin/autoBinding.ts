import { getGlobal } from '../global';

import { bindToBot, CAN_BIND_SILENTLY } from './binding';
import { addOnlineListener, getIsOnline } from './lifecycle';
import { getJwt } from './storage';

const listeners = new Set<NoneToVoidFunction>();

// The attempt has not had its try yet: it waits for the connection or is running
let isAhead = false;
let isRunning = false;
// Changes on every stop, so that an attempt which was on its way notices it
let runId = 0;
let removeOnlineListener: NoneToVoidFunction | undefined;

// An account that has logged in is bound by itself as soon as the service runs for it, when that takes no
// message to the bot. Binding turns nothing on: the answers stay off until the seller turns them on.
// Once per start of the service: a server that refuses is not asked again until the window is opened.
export function startAutoBinding() {
  if (!CAN_BIND_SILENTLY || getIsBound()) return;

  setIsAhead(true);
  removeOnlineListener = addOnlineListener(tryBinding);
  void tryBinding();
}

export function stopAutoBinding() {
  runId++;
  isRunning = false;
  finish();
}

// Whether the client is about to bind the account without the seller, or is at it. The bar asks to wait
// then, and offers no button.
export function getIsAutoBindingAhead() {
  return isAhead;
}

export function addAutoBindingListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

async function tryBinding() {
  // Telegram is asked for the launch data, so the attempt waits for the connection
  if (!isAhead || isRunning || !getIsOnline()) return;

  // The window of the module or another tab has bound the account meanwhile
  if (getIsBound()) {
    finish();
    return;
  }

  const currentRunId = runId;
  isRunning = true;
  const result = await bindToBot({ canSendLogin: false }).catch(() => undefined);
  if (currentRunId !== runId) return;

  isRunning = false;
  // The connection was lost under the attempt, so it has not had its try: it goes again once Telegram is back
  if (result && !result.isBound && result.error === 'notReady' && !getIsOnline()) return;

  finish();
}

function getIsBound() {
  const { currentUserId } = getGlobal();

  return Boolean(currentUserId && getJwt(currentUserId));
}

function finish() {
  removeOnlineListener?.();
  removeOnlineListener = undefined;
  setIsAhead(false);
}

function setIsAhead(isNowAhead: boolean) {
  if (isAhead === isNowAhead) return;

  isAhead = isNowAhead;
  listeners.forEach((listener) => listener());
}
