import { getGlobal } from '../global';

import type { GbClientConfig, GbClientSettings } from './types';

import { fetchClientConfig, fetchClientSettings } from './backend';
import { logGb } from './log';
import { addSharedStorageListener, getJwt, setCachedSettings } from './storage';

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

const listeners = new Set<NoneToVoidFunction>();

let config: GbClientConfig | undefined;
let settings: GbClientSettings | undefined;
let refreshInterval: number | undefined;
let refreshId = 0;
// What shows the settings in a tab, whether or not the service runs there
let watcherCount = 0;

// The settings are changed in any tab. What is saved there, or a token that is received there, has to
// reach the tab that runs the service, and every tab that shows the settings, without waiting for the
// next refresh. The tab of the service keeps a copy of the settings in the storage, so what it learns
// from the server reaches the other tabs the same way.
addSharedStorageListener(() => {
  if (refreshInterval !== undefined || watcherCount) void refreshServerState();
});

// What the server allows and what the seller has turned on. Both are read when the service starts and then
// every few minutes, so a message of the bot costs no extra request.
export function getServerConfig() {
  return config;
}

export function getServerSettings() {
  return settings;
}

export function addServerStateListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

// Called by what keeps the settings on the screen; the answer stops the watch. The settings are read by
// the caller, this only keeps them fresh in a tab where the service does not run.
export function watchServerState() {
  watcherCount++;

  return () => {
    watcherCount--;
  };
}

export function startServerState() {
  // The window of the module may have read the settings for itself while the service was not running here.
  // The service acts only on what the server tells after its start.
  resetServerState();
  void refreshServerState();
  refreshInterval = window.setInterval(refreshServerState, REFRESH_INTERVAL_MS);
}

export function stopServerState() {
  clearInterval(refreshInterval);
  refreshInterval = undefined;
  resetServerState();
}

export async function refreshServerState() {
  const currentRefreshId = ++refreshId;
  const { currentUserId } = getGlobal();
  if (!currentUserId || !getJwt(currentUserId)) {
    resetServerState();
    return;
  }

  try {
    const [newConfig, newSettings] = await Promise.all([fetchClientConfig(), fetchClientSettings()]);
    // A stop or a newer refresh has replaced this one
    if (currentRefreshId !== refreshId) return;

    config = newConfig;
    settings = newSettings;
    setCachedSettings(currentUserId, newSettings);
  } catch (err) {
    if (currentRefreshId !== refreshId) return;

    logGb('Server state refresh failed', err);
    // A rejected token leaves nothing to act on. Any other failure keeps the last known answers.
    if (!getJwt(currentUserId)) {
      config = undefined;
      settings = undefined;
    }
  }

  notifyListeners();
}

function resetServerState() {
  refreshId++;
  config = undefined;
  settings = undefined;
  notifyListeners();
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}
