import { getGlobal } from '../global';

import type { GbClientConfig, GbClientSettings } from './types';

import { fetchClientConfig, fetchClientSettings } from './backend';
import { noteServerTime } from './clock';
import { logGb } from './log';
import { renewSession } from './session';
import {
  addJwtListener, addSharedStorageListener, getIsJwtLost, getJwt, setCachedConfig, setCachedSettings,
} from './storage';

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
// While the seller keeps the answers switched off, the settings are read this often. The switch is also
// turned outside the client, by the button under a message of the bot, and a client that is switched off
// asks the server for nothing that would tell it so: it would start answering minutes after the press.
// So is the config of a seller the answers wait for payment of: he pays in the bot as well.
// A client on a pause of Telegram is as silent, and hears of a switch turned off within the five minutes.
const OFF_REFRESH_INTERVAL_MS = 60 * 1000;
// How long the first answer of the server is waited for before the page says that it has none. Until
// then the bar says what the server said last (`getServerSnapshot`), so a reload does not flash "no
// settings" in between; a server that does not answer is not covered up for longer than this.
const AWAIT_MS = 5000;
// How soon the server is asked again after a read that failed while nothing is known of the account, one
// failure after another; after the last of them, every `RETRY_MAX_DELAY_MS`. With nothing known the client
// does nothing at all: it answers nobody, and the bar has no switch to show. The next read used to come
// with the interval, five minutes later, and in a tab that does not run the service not at all: one lost
// request at the start of the page cost the seller the answers of those minutes.
const RETRY_DELAYS_MS = [3000, 6000, 12000, 24000, 48000];
const RETRY_MAX_DELAY_MS = 60 * 1000;

const listeners = new Set<NoneToVoidFunction>();

let config: GbClientConfig | undefined;
let settings: GbClientSettings | undefined;
// The account `config` and `settings` are of
let stateUserId: string | undefined;
let refreshInterval: number | undefined;
let offRefreshInterval: number | undefined;
let refreshId = 0;
// `performance.now()` since which nothing is known and an answer is waited for
let awaitedSince: number | undefined = performance.now();
let giveUpTimeout: number | undefined;
// What shows the settings in a tab, whether or not the service runs there
let watcherCount = 0;
let watchInterval: number | undefined;
// The read that is made again after a failure, and how many failures in a row it follows
let retryTimeout: number | undefined;
let retryCount = 0;

// The settings are changed in any tab. What is saved there, or a token that is received there, has to
// reach the tab that runs the service, and every tab that shows the settings, without waiting for the
// next refresh. The tab of the service keeps a copy of the settings in the storage, so what it learns
// from the server reaches the other tabs the same way.
//
// A tab that is woken this way reads the server and writes nothing back unless it has learned something
// (`refreshServerState`). The copies of two tabs do not have to be the same text: a tab of an older or a
// newer build keeps other fields of the same answer. Were every read written down, the two would replace
// each other's copy and wake each other with it for as long as both stayed open, two requests a turn.
addSharedStorageListener((userId) => {
  // Another account of this browser has its own tabs
  if (userId && userId !== getGlobal().currentUserId) return;

  if (refreshInterval !== undefined || watcherCount) void refreshServerState();
});

// The token of the account is taken away with nothing left in its place: the server has said that the
// account is deleted (`removeJwt`), or the account has signed out. Another tab hears of it by the storage,
// above. The tab that met the refusal went on showing what the server had told it before, "the answers
// work", until its next read found no token to ask with, minutes later. A token that is refused and is
// being asked for anew (`clearJwt`) is another matter: what is known stays while the account is bound again.
addJwtListener((userId) => {
  const { currentUserId } = getGlobal();
  if (!currentUserId || (userId && userId !== currentUserId)) return;
  if ((!config && !settings) || getJwt(currentUserId) || getIsJwtLost(currentUserId)) return;

  resetServerState();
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
//
// Such a tab hears of every change from the tab of the service, by the storage. Where no tab runs the
// service (Telegram is out of reach, or the tab of the service is of another browser) nothing would tell
// it that the server has switched the answers off or has taken them from the seller, so it also asks by
// itself, as often as the tab of the service does, while somebody looks at it.
export function watchServerState() {
  watcherCount++;
  if (watchInterval === undefined) {
    watchInterval = window.setInterval(() => {
      if (refreshInterval === undefined && !document.hidden) void refreshServerState();
    }, REFRESH_INTERVAL_MS);
  }

  return () => {
    watcherCount--;
    if (watcherCount) return;

    clearInterval(watchInterval);
    watchInterval = undefined;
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

// Only what the seller can turn himself is watched, his switch or his payment: answers the server has taken
// away are given back by neither, and whoever has them on hears of every change from the requests of the
// answers themselves. One thing alone is read, and nobody is told while it stays as it was: a refresh tells
// every listener, and the folder of the answers then asks the server and Telegram about itself, once a
// minute for as long as the page of a seller who answers nobody stays open.
async function refreshWhileOff() {
  if (!config || !settings) return;

  const { enabled: isAllowed, denied: isDenied, unpaid: isUnpaid } = config.autoreply;
  if (!isUnpaid && (!isAllowed || isDenied || settings.autoreply_enabled)) return;

  const currentRefreshId = refreshId;
  try {
    const isStillOff = isUnpaid
      ? (await fetchClientConfig()).autoreply.unpaid
      : !(await fetchClientSettings()).autoreply_enabled;
    // A refresh has told what there is to tell meanwhile, or the service has stopped
    if (currentRefreshId !== refreshId || isStillOff) return;
  } catch (err) {
    logGb('Server state read failed', err);
    return;
  }

  // The switch has turned, or the payment has come: everything is read anew, and everybody is told
  void refreshServerState();
}

export async function refreshServerState() {
  const currentRefreshId = ++refreshId;
  // This read stands for the one that was planned after a failure
  clearTimeout(retryTimeout);
  retryTimeout = undefined;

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

    const isSameAccount = stateUserId === currentUserId;
    const isConfigNew = !isSameAccount || !getIsSame(stripClock(config), stripClock(newConfig));
    const areSettingsNew = !isSameAccount || !getIsSame(settings, newSettings);

    config = newConfig;
    settings = newSettings;
    stateUserId = currentUserId;
    noteServerTime(newConfig.server_time);
    // Only what this tab has just learned is written: a write wakes the other tabs, and an answer that
    // says what was known is no news to them
    if (areSettingsNew) setCachedSettings(currentUserId, newSettings);
    if (isConfigNew) setCachedConfig(currentUserId, newConfig);
    retryCount = 0;
    // The token is kept fresh by the tab that works with it all day
    if (refreshInterval !== undefined) void renewSession(newConfig);
  } catch (err) {
    if (currentRefreshId !== refreshId) return;

    logGb('Server state refresh failed', err);
    // A rejected token leaves nothing to act on. Any other failure keeps the last known answers.
    if (!getJwt(currentUserId)) {
      config = undefined;
      settings = undefined;
      stateUserId = undefined;
    } else if (!config || !settings) {
      planRetry();
    }
  }

  // Answered or not, the wait is over
  awaitedSince = undefined;
  clearTimeout(giveUpTimeout);
  notifyListeners();
}

// What a save has been answered with is what the server keeps from now on. It is shown at once, and
// told to the other tabs: the read that follows a save may fail, and the page would then go on showing
// what was there before the save, with nothing to say that the save went through.
export function noteSavedSettings(savedSettings: GbClientSettings) {
  const { currentUserId } = getGlobal();
  if (!currentUserId || !getJwt(currentUserId)) return;
  if (stateUserId === currentUserId && getIsSame(settings, savedSettings)) return;

  // An answer to a read that was asked before the save tells what was there before it
  refreshId++;
  if (stateUserId !== currentUserId) config = undefined;
  settings = savedSettings;
  stateUserId = currentUserId;
  setCachedSettings(currentUserId, savedSettings);
  notifyListeners();
}

// What this client has just had the server change in the seller's settings without a save of them: a
// folder of the answers that is gone from Telegram takes the seller's switch with it. The read that
// follows such a change may fail, and the client would go on acting on the switch as it was.
export function noteSettingsChange(change: Partial<GbClientSettings>) {
  if (settings) noteSavedSettings({ ...settings, ...change });
}

// Nobody acts on the answer in a tab that neither runs the service nor shows the settings
function planRetry() {
  if (refreshInterval === undefined && !watcherCount) return;

  const delay = RETRY_DELAYS_MS[retryCount] ?? RETRY_MAX_DELAY_MS;
  retryCount++;
  retryTimeout = window.setTimeout(() => {
    retryTimeout = undefined;
    // A save has brought the settings meanwhile, and what the server allows is still not known
    if (!config || !settings) void refreshServerState();
  }, delay);
}

function resetServerState() {
  refreshId++;
  clearTimeout(retryTimeout);
  retryTimeout = undefined;
  retryCount = 0;
  // A server that was just waited for in vain is not waited for anew. The service starts a moment after
  // the bar has asked by itself, and the bar would say what the server said last, then that it has
  // nothing, and then the old again.
  const isWorthWaiting = Boolean(config && settings) || getIsServerStateAwaited();
  config = undefined;
  settings = undefined;
  stateUserId = undefined;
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

// The clock of the server is another one with every answer, and is not a thing the server has changed
function stripClock(value: GbClientConfig | undefined) {
  if (!value) return undefined;

  const { server_time: serverTime, ...rest } = value;

  return rest;
}

// Both are what the parsers of this tab have built, the keys in the same order
function getIsSame(first: unknown, second: unknown) {
  return JSON.stringify(first) === JSON.stringify(second);
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}
