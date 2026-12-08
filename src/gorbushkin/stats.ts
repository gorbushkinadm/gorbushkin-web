import { getGlobal } from '../global';

import type { GbAutoreplyStats } from './types';

import { fetchAutoreplyStats, GbApiError } from './backend';
import { logGb } from './log';
import { addServerStateListener } from './serverState';
import { getJwt } from './storage';

// How many answers went out: within the last hour and since the start of the seller's day. The server
// counts them from what every browser of the seller has reported, so the numbers are the seller's and not
// this tab's. They are asked for only while something shows them.

const REFRESH_INTERVAL_MS = 60000;
const STATUS_NOT_FOUND = 404;

const listeners = new Set<NoneToVoidFunction>();

let stats: GbAutoreplyStats | undefined;
// A server that is older than the numbers answers that there is no such route
let isUnsupported = false;
let watcherCount = 0;
let refreshInterval: number | undefined;
let refreshId = 0;
// The request that is on its way, if any
let pendingRefreshId: number | undefined;

// A token that has just been received shows as a change of what the server has told, and there is no need
// to wait a minute for the numbers then
addServerStateListener(() => {
  if (watcherCount && !stats && pendingRefreshId === undefined) void refreshAutoReplyStats();
});

export function getAutoReplyStats() {
  return stats;
}

export function addAutoReplyStatsListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

// Called by what shows the numbers; the answer stops the watch
export function watchAutoReplyStats() {
  watcherCount++;
  if (watcherCount === 1) {
    void refreshAutoReplyStats();
    // The last hour moves on even when nothing is answered
    refreshInterval = window.setInterval(refreshAutoReplyStats, REFRESH_INTERVAL_MS);
  }

  return () => {
    watcherCount--;
    if (watcherCount) return;

    clearInterval(refreshInterval);
    refreshInterval = undefined;
    // Nobody looks, and the next one to look may be another account
    refreshId++;
    pendingRefreshId = undefined;
    setStats(undefined);
  };
}

// Called when an answer of this tab has been reported: the numbers have just changed
export function noteAutoReplyReported() {
  if (watcherCount) void refreshAutoReplyStats();
}

export async function refreshAutoReplyStats() {
  const currentRefreshId = ++refreshId;
  const { currentUserId } = getGlobal();
  if (isUnsupported || !currentUserId || !getJwt(currentUserId)) {
    pendingRefreshId = undefined;
    setStats(undefined);
    return;
  }

  pendingRefreshId = currentRefreshId;
  try {
    const newStats = await fetchAutoreplyStats();
    // A newer request has replaced this one
    if (currentRefreshId !== refreshId) return;

    setStats(newStats);
  } catch (err) {
    if (currentRefreshId !== refreshId) return;

    logGb('Stats refresh failed', err);
    if (err instanceof GbApiError && err.status === STATUS_NOT_FOUND) {
      isUnsupported = true;
      setStats(undefined);
    } else if (!getJwt(currentUserId)) {
      // A rejected token leaves nobody to count for. Any other failure keeps the last numbers.
      setStats(undefined);
    }
  } finally {
    if (pendingRefreshId === currentRefreshId) pendingRefreshId = undefined;
  }
}

function setStats(newStats?: GbAutoreplyStats) {
  if (newStats?.sent_last_hour === stats?.sent_last_hour && newStats?.sent_today === stats?.sent_today) return;

  stats = newStats;
  listeners.forEach((listener) => listener());
}
