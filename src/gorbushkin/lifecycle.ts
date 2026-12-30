import { addCallback } from '../lib/teact/teactn';
import { getGlobal } from '../global';

import type { GlobalState } from '../global/types';

import { selectTabState } from '../global/selectors';
import Deferred from '../util/Deferred';
import { getCurrentTabId } from '../util/establishMultitabRole';
import { logGb } from './log';

// The master tab changes when one is closed or takes the connection over from another, and a tab can be
// the master one for a moment only. The service waits for the roles to settle.
const START_DELAY_MS = 1500;
// One service per account: the lock covers the moments when two tabs both believe they are the master.
// The name of the lock ends with the account, as the app has one master tab per account: a browser holds
// several of them, each in tabs of its own, and each has its own answers to send.
const LOCK_PREFIX = 'gb-service:';

const serviceListeners = new Set<NoneToVoidFunction>();
const onlineListeners = new Set<NoneToVoidFunction>();

// The account the service is starting or running for in this tab
let serviceUserId: string | undefined;
// Changes on every stop, so that a start which was on its way notices it
let startId = 0;
let isActive = false;
let isOnline = false;
let startTimeout: number | undefined;
let lockRequestController: AbortController | undefined;
let releaseLock: NoneToVoidFunction | undefined;

export function initLifecycle() {
  addCallback(handleGlobalChange);
  handleGlobalChange(getGlobal());
}

// The service acts on behalf of the account, so it runs in a single tab that owns the Telegram connection
export function getIsServiceActive() {
  return isActive;
}

// Telegram is within reach: the connection is up and the account has caught up with what it missed.
// Both lapse on every reconnect, so they hold the work back and never stop the service.
export function getIsOnline() {
  return isOnline;
}

export function addServiceListener(listener: NoneToVoidFunction) {
  serviceListeners.add(listener);

  return () => {
    serviceListeners.delete(listener);
  };
}

export function addOnlineListener(listener: NoneToVoidFunction) {
  onlineListeners.add(listener);

  return () => {
    onlineListeners.delete(listener);
  };
}

function handleGlobalChange(global: GlobalState) {
  const userId = selectServiceUserId(global);
  const isNowOnline = Boolean(global.isSynced && global.connectionState === 'connectionStateReady');

  // The reasons to stop: another tab has become the master, the account has signed out or is another
  // one, or the app has been locked with its passcode. A lock empties the state of the app down to the
  // lock screen, so there is no account to act for until it is unlocked, and the service starts anew then.
  if (serviceUserId !== undefined && userId !== serviceUserId) stopService();

  // A start needs everything at once, the connection included
  if (serviceUserId === undefined && userId !== undefined && isNowOnline) {
    serviceUserId = userId;
    startTimeout = window.setTimeout(() => requestLock(userId), START_DELAY_MS);
  }

  if (isNowOnline !== isOnline) {
    isOnline = isNowOnline;
    onlineListeners.forEach((listener) => listener());
  }
}

// The account this tab may act for, if any
function selectServiceUserId(global: GlobalState) {
  // The state is empty until the app has loaded it, and there is no tab to ask about yet
  if (!('byTabId' in global)) return undefined;

  const isMasterTab = selectTabState(global, getCurrentTabId())?.isMasterTab;

  return isMasterTab && global.auth.state === 'authorizationStateReady' ? global.currentUserId : undefined;
}

async function requestLock(userId: string) {
  startTimeout = undefined;

  const currentStartId = startId;
  const controller = new AbortController();
  lockRequestController = controller;

  try {
    await navigator.locks.request(`${LOCK_PREFIX}${userId}`, { signal: controller.signal }, async () => {
      // The right to run may have lapsed at the very moment another tab let the lock go
      if (currentStartId !== startId) return;

      lockRequestController = undefined;

      const released = new Deferred();
      releaseLock = released.resolve;
      setIsActive(true);

      await released.promise;

      setIsActive(false);
    });
  } catch (err) {
    // `stopService` aborts a request that is still waiting for the lock
    if (!controller.signal.aborted) logGb('Lock request failed', err);
  }
}

function stopService() {
  serviceUserId = undefined;
  startId++;

  clearTimeout(startTimeout);
  startTimeout = undefined;

  lockRequestController?.abort();
  lockRequestController = undefined;

  releaseLock?.();
  releaseLock = undefined;
}

function setIsActive(isNowActive: boolean) {
  isActive = isNowActive;
  logGb(isActive ? 'Service started' : 'Service stopped');
  serviceListeners.forEach((listener) => listener());
}
