import { getServerTime } from '../util/serverTime';
import { getCachedClockOffset, setCachedClockOffset } from './storage';

// The clock the hours of the answers are counted by on the page: the one of the server, which checks them
// for every answer. The clock of the device will not do. A laptop whose zone was picked by hand, with the
// time typed in to match the wall, is hours away from the real time, and a page that went by it said
// "out of the hours" while the answers went out.

const SECOND_MS = 1000;
// The clock of a device does not drift by this much between two reads of the config, and a write that
// changes nothing wakes no other tab
const KEEP_STEP_MS = 5 * SECOND_MS;

// How far the server is ahead of the device, in milliseconds, as this tab has measured it
let offsetMs: number | undefined;
// The same as the tab before this one left it: a device is as wrong after a reload as it was before
let keptOffsetMs: number | undefined;
let isKeptRead = false;

// Called with every config the server sends. `serverTime` is its clock in seconds; a server that tells
// none leaves the question to the clock Telegram gives the app.
export function noteServerTime(serverTime: number | undefined) {
  const kept = getKeptOffset();

  if (serverTime === undefined) {
    offsetMs = undefined;
    if (kept !== undefined) keepOffset(undefined);
    return;
  }

  // The answer took a moment to arrive, and the server tells whole seconds: the clock of the page runs
  // behind the server's by that much, which no hours open or close by
  offsetMs = serverTime * SECOND_MS - Date.now();
  if (kept === undefined || Math.abs(kept - offsetMs) > KEEP_STEP_MS) keepOffset(offsetMs);
}

// The moment by the clock of the server, in milliseconds
export function getServerNow() {
  const offset = offsetMs ?? getKeptOffset();
  // The app corrects its own clock by Telegram's, in the tab that holds the connection and once it is up
  if (offset === undefined) return getServerTime() * SECOND_MS;

  return Date.now() + offset;
}

// How far the clock of the device is ahead of the real time, in milliseconds; behind when negative
export function getDeviceClockLead() {
  return Date.now() - getServerNow();
}

function getKeptOffset() {
  if (!isKeptRead) {
    keptOffsetMs = getCachedClockOffset();
    isKeptRead = true;
  }

  return keptOffsetMs;
}

function keepOffset(value: number | undefined) {
  keptOffsetMs = value;
  isKeptRead = true;
  setCachedClockOffset(value);
}
