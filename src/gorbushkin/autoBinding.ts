import { getGlobal } from '../global';

import { bindToBot, CAN_BIND_SILENTLY } from './binding';
import { addOnlineListener, getIsOnline } from './lifecycle';
import {
  addJwtListener, getIsJwtLost, getJwt, removeJwt,
} from './storage';

// Keeps the account bound to the bot while the service runs for it.
//
// An account that has never been bound is bound by itself as soon as the service runs for it, when that
// takes no message to the bot. Binding turns nothing on: the answers stay off until the seller turns them
// on. It has one try per start of the service: a server that refuses is not asked again until the window
// is opened.
//
// An account that was bound and has lost its token is another matter. The server has refused the token,
// in this tab or in another one, and until there is a new one nothing is asked of the server at all: no
// request would ever bring the binding back, and the seller, who had the answers on, would learn of it by
// the answers that never went. So the binding is tried for again and again: at once, then after a minute,
// after five, after ten, and every ten minutes for as long as the service runs.
//
// Unless the server says that the account was deleted on the site. That is the seller's own doing, and no
// attempt will bring the binding back but one he asks for: the note that the account was bound is dropped,
// and with it the attempts.

const MINUTE_MS = 60000;
// How long each attempt to get a lost binding back waits; after the last of them, that long every time
const RETRY_DELAYS_MS = [0, MINUTE_MS, 5 * MINUTE_MS, 10 * MINUTE_MS];
// A binding that has held this long was a good one: when it is lost, the attempts start from the first
// again. One that was refused sooner is the same trouble going on, and the attempts go on from where they
// were: a server that refuses every token it has just given would be asked for one after another.
// `/login` is not written to the bot more often than this either, unless the seller asks for it.
const SETTLED_MS = 10 * MINUTE_MS;

const listeners = new Set<NoneToVoidFunction>();

// An attempt has not had its try yet: it waits for the connection or is running
let isAhead = false;
let isRunning = false;
// Changes on every stop, so that an attempt which was on its way notices it
let runId = 0;
// The attempt that is being made, with whether it has bound the account
let attempt: Promise<boolean> | undefined;
let isWaitingForOnline = false;
// The binding was lost, and is tried for until it is back; otherwise one try is all there is
let isSeries = false;
// How many attempts of the series were made, which tells how long the next one waits
let step = 0;
let retryTimeout: number | undefined;
let wasBound = false;
// `performance.now()` since which the account has been bound, as this run of the service has seen it
let boundSince: number | undefined;
// The token was there in this run and then was not: a request of the seller's page met the refusal
let isLossSeen = false;
// `performance.now()` of the last `/login` written without the seller asking
let lastLoginAt: number | undefined;
let removeOnlineListener: NoneToVoidFunction | undefined;
let removeJwtListener: NoneToVoidFunction | undefined;

export function startAutoBinding() {
  isRunning = true;
  removeOnlineListener = addOnlineListener(handleOnline);
  removeJwtListener = addJwtListener(handleJwtChange);

  const { currentUserId } = getGlobal();
  wasBound = getIsBound();
  if (wasBound) {
    boundSince = performance.now();
    return;
  }
  // Nobody has seen this token go, so nothing is written to the bot for it: the attempts are quiet ones
  if (!currentUserId || !CAN_BIND_SILENTLY) return;

  isSeries = getIsJwtLost(currentUserId);
  tryBinding();
}

export function stopAutoBinding() {
  runId++;
  isRunning = false;
  attempt = undefined;
  isWaitingForOnline = false;
  isSeries = false;
  step = 0;
  boundSince = undefined;
  isLossSeen = false;
  clearTimeout(retryTimeout);
  retryTimeout = undefined;
  removeOnlineListener?.();
  removeOnlineListener = undefined;
  removeJwtListener?.();
  removeJwtListener = undefined;
  updateIsAhead();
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

// For a request the server has refused the token of: whether the attempt that the refusal has started
// brings a new one. Answers at once when no attempt is being made: the tab does not run the service, or
// the next attempt is minutes away.
export function awaitRebinding() {
  return attempt || Promise.resolve(false);
}

// The token of an account was received, refused or taken away, in this tab or in another one
function handleJwtChange(userId?: string) {
  const { currentUserId } = getGlobal();
  if (!isRunning || (userId && userId !== currentUserId)) return;

  const isBound = getIsBound();
  if (isBound === wasBound) return;
  wasBound = isBound;

  clearTimeout(retryTimeout);
  retryTimeout = undefined;
  isWaitingForOnline = false;

  // A token that is gone with nothing left in its place: the account has signed out, here or in another
  // tab. Nothing of it is kept, and nobody is bound again.
  const isLost = Boolean(currentUserId && getIsJwtLost(currentUserId));
  if (isBound || !isLost) {
    if (isBound) boundSince = performance.now();
    isSeries = false;
    updateIsAhead();
    return;
  }

  if (boundSince !== undefined && performance.now() - boundSince >= SETTLED_MS) step = 0;
  boundSince = undefined;
  isSeries = true;
  isLossSeen = true;
  planBinding();
}

function handleOnline() {
  if (getIsOnline() && isWaitingForOnline) tryBinding();
}

function planBinding() {
  clearTimeout(retryTimeout);
  retryTimeout = undefined;

  const delay = RETRY_DELAYS_MS[Math.min(step, RETRY_DELAYS_MS.length - 1)];
  if (!delay) {
    tryBinding();
    return;
  }

  retryTimeout = window.setTimeout(() => {
    retryTimeout = undefined;
    tryBinding();
  }, delay);
}

// The attempt is known as soon as this returns: a request that has just met the refusal waits for it
function tryBinding() {
  // The window of the module or another tab has bound the account meanwhile
  if (!isRunning || attempt || getIsBound()) {
    updateIsAhead();
    return;
  }
  // Telegram is asked for the launch data, so the attempt waits for the connection
  if (!getIsOnline()) {
    isWaitingForOnline = true;
    updateIsAhead();
    return;
  }
  isWaitingForOnline = false;

  // Only the first attempt after a refusal that the seller's own page has met may write to the bot, as
  // the seller would to get the answers back. Every other one is made behind his back, and writes nothing.
  const canSendLogin = isSeries && isLossSeen && step === 0
    && (lastLoginAt === undefined || performance.now() - lastLoginAt >= SETTLED_MS);
  if (!canSendLogin && !CAN_BIND_SILENTLY) {
    // Without a message to the bot this build has no way to bind: the seller does it in the window
    isSeries = false;
    updateIsAhead();
    return;
  }

  const previousLoginAt = lastLoginAt;
  if (canSendLogin) lastLoginAt = performance.now();
  // The one try of an account that was never bound is no attempt to get a binding back
  const isCounted = isSeries;
  if (isCounted) step++;

  const currentRunId = runId;
  const { currentUserId } = getGlobal();
  attempt = bindToBot({ canSendLogin, isUnasked: true }).catch(() => undefined).then((result) => {
    if (currentRunId !== runId) return false;

    attempt = undefined;
    if (result?.isBound || getIsBound()) {
      // The storage has told of the token already. Said again for the case it could not.
      handleJwtChange();
      updateIsAhead();
      return true;
    }

    if (result && !result.isBound && result.error === 'accountDeleted') {
      // Nothing is left that says the account was bound: the next start of the service makes its one
      // quiet try, as for any account that is not bound, and writes nothing to the bot
      isSeries = false;
      if (currentUserId && getGlobal().currentUserId === currentUserId && getIsJwtLost(currentUserId)) {
        removeJwt(currentUserId);
      }
    } else if (result && !result.isBound && result.error === 'notReady' && !getIsOnline()) {
      // The connection was lost under the attempt, so it has not had its try: it goes again once
      // Telegram is back, and counts for nothing
      if (isCounted) step--;
      lastLoginAt = previousLoginAt;
      isWaitingForOnline = true;
    } else if (isSeries) {
      planBinding();
    }
    updateIsAhead();

    return false;
  });
  updateIsAhead();
}

function getIsBound() {
  const { currentUserId } = getGlobal();

  return Boolean(currentUserId && getJwt(currentUserId));
}

function updateIsAhead() {
  const isNowAhead = Boolean(attempt) || isWaitingForOnline;
  if (isAhead === isNowAhead) return;

  isAhead = isNowAhead;
  listeners.forEach((listener) => listener());
}
