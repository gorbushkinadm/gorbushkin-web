import { addCallback } from '../lib/teact/teactn';
import { getGlobal } from '../global';

import type { GlobalState } from '../global/types';

import { selectTabState } from '../global/selectors';
import Deferred from '../util/Deferred';
import { getCurrentTabId } from '../util/establishMultitabRole';
import { logGb } from './log';

// A fresh tab considers itself the master one for about 100 ms before it hears from the real master,
// so the service waits for the roles to settle
const START_DELAY_MS = 1500;
// One service per browser profile: the lock covers the moments when two tabs both believe they are the master
const LOCK_NAME = 'gb-service';

const listeners = new Set<NoneToVoidFunction>();

let isEligible = false;
let isActive = false;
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

export function addServiceListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function handleGlobalChange(global: GlobalState) {
  const isNowEligible = selectIsServiceEligible(global);
  if (isNowEligible === isEligible) return;

  isEligible = isNowEligible;
  if (isEligible) {
    startTimeout = window.setTimeout(requestLock, START_DELAY_MS);
  } else {
    stopService();
  }
}

function selectIsServiceEligible(global: GlobalState) {
  return Boolean(
    selectTabState(global, getCurrentTabId())?.isMasterTab
    && global.auth.state === 'authorizationStateReady'
    && global.isSynced
    && global.connectionState === 'connectionStateReady',
  );
}

async function requestLock() {
  startTimeout = undefined;

  const controller = new AbortController();
  lockRequestController = controller;

  try {
    await navigator.locks.request(LOCK_NAME, { signal: controller.signal }, async () => {
      lockRequestController = undefined;
      // The conditions may have lapsed while another tab was holding the lock
      if (!isEligible) return;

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
  listeners.forEach((listener) => listener());
}
