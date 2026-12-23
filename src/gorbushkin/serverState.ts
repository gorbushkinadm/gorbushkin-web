import { getGlobal } from '../global';

import type { GbClientConfig, GbClientSettings } from './types';

import { fetchClientConfig, fetchClientSettings } from './backend';
import { noteServerTime } from './clock';
import { logGb } from './log';
import {
  addSharedStorageListener, getJwt, setCachedConfig, setCachedSettings,
} from './storage';

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
// While the seller keeps the answers switched off, the settings are read this often. The switch is also
// turned outside the client, by the button under a message of the bot, and a client that is switched off
// asks the server for nothing that would tell it so: it would start answering minutes after the press.
// A client on a pause of Telegram is as silent, and hears of a switch turned off within the five minutes.
const OFF_REFRESH_INTERVAL_MS = 60 * 1000;
// How long the first answer of the server is waited for before the page says that it has none. Until
// then the bar says what the server said last (`getServerSnapshot`), so a reload does not flash "no
// settings" in between; a server that does not answer is not covered up for longer than this.
const AWAIT_MS = 5000;

const listeners = new Set<NoneToVoidFunction>();

let config: GbClientConfig | undefined;
let settings: GbClientSettings | undefined;
let refreshInterval: number | undefined;
let offRefreshInterval: number | undefined;
let refreshId = 0;
// `performance.now()` since which nothing is known and an answer is waited for
let awaitedSince: number | undefined = performance.now();
let giveUpTimeout: number | undefined;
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

// Whether the first answer of the server may still be on its way: nothing is known yet, and not for long
export function getIsServerStateAwaited() {
  return awaitedSince !== undefined && performance.now() - awaitedSince < AWAIT_MS;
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
  offRefreshInterval = window.setInterval(() => {
    void refreshWhileOff();
  }, OFF_REFRESH_INTERVAL_MS);
}

export function stopServerState() {
  clearInterval(refreshInterval);
  refreshInterval = undefined;
  clearInterval(offRefreshInterval);
  offRefreshInterval = undefined;
  resetServerState();
}

// Only a switch that is the seller's own is watched: answers the server has taken away are not given back
// by a button, and whoever has them on hears of every change from the requests of the answers themselves.
// The settings alone are read, and nobody is told while the switch stays off: a refresh tells every
// listener, and the folder of the answers then asks the server and Telegram about itself, once a minute
// for as long as the page of a seller who answers nobody stays open.
async function refreshWhileOff() {
  if (!config?.autoreply.enabled || config.autoreply.denied || !settings || settings.autoreply_enabled) return;

  const currentRefreshId = refreshId;
  try {
    const fresh = await fetchClientSettings();
    // A refresh has told what there is to tell meanwhile, or the service has stopped
    if (currentRefreshId !== refreshId || !fresh.autoreply_enabled) return;
  } catch (err) {
    logGb('Settings read failed', err);
    return;
  }

  // The switch has turned: everything is read anew, and everybody is told
  void refreshServerState();
}

export async function refreshServerState() {
  const currentRefreshId = ++refreshId;
  const { currentUserId } = getGlobal();
  if (!currentUserId || !getJwt(currentUserId)) {
    resetServerState();
    return;
  }

  // Whoever shows what was said last is told when the wait for this answer has been long enough
  planGiveUp();

  try {
    const [newConfig, newSettings] = await Promise.all([fetchClientConfig(), fetchClientSettings()]);
    // A stop or a newer refresh has replaced this one
    if (currentRefreshId !== refreshId) return;

    config = newConfig;
    settings = newSettings;
    noteServerTime(newConfig.server_time);
    setCachedSettings(currentUserId, newSettings);
    setCachedConfig(currentUserId, newConfig);
  } catch (err) {
    if (currentRefreshId !== refreshId) return;

    logGb('Server state refresh failed', err);
    // A rejected token leaves nothing to act on. Any other failure keeps the last known answers.
    if (!getJwt(currentUserId)) {
      config = undefined;
      settings = undefined;
    }
  }

  // Answered or not, the wait is over
  awaitedSince = undefined;
  clearTimeout(giveUpTimeout);
  notifyListeners();
}

function resetServerState() {
  refreshId++;
  // A server that was just waited for in vain is not waited for anew. The service starts a moment after
  // the bar has asked by itself, and the bar would say what the server said last, then that it has
  // nothing, and then the old again.
  const isWorthWaiting = Boolean(config && settings) || getIsServerStateAwaited();
  config = undefined;
  settings = undefined;
  awaitedSince = isWorthWaiting ? performance.now() : undefined;
  planGiveUp();
  notifyListeners();
}

function planGiveUp() {
  clearTimeout(giveUpTimeout);
  if (awaitedSince === undefined) return;

  // A moment past the end of the wait, so that whoever is told finds it over
  giveUpTimeout = window.setTimeout(notifyListeners, Math.max(awaitedSince + AWAIT_MS - performance.now(), 0) + 1);
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}
