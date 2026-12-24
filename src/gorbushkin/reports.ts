import { getGlobal } from '../global';

import type { GbAutoreplyResult, GbKeptReport } from './types';

import { GbApiError, reportAutoreplyResult } from './backend';
import { logGb } from './log';
import { noteAutoReplyReported } from './stats';
import { getPendingReports, setPendingReports } from './storage';

const SECOND_MS = 1000;
// The server keeps this much of the free text
const DETAIL_LIMIT = 500;
const PENDING_LIMIT = 200;
// The answers after which a report will never be accepted: an unknown status, a notification this seller never took
const REJECTION_STATUSES = new Set([400, 404]);
// How soon the reports that did not get through go again, one failure after another; after the last of
// them, every `RETRY_MAX_DELAY_MS`. They used to wait for the next report that got through or for the
// settings to be read, which is every five minutes: a wait Telegram has asked for is over by then, and
// the server, which holds the answers of every device for it and has the bot tell the seller, never
// heard of it.
const RETRY_DELAYS_MS = [15000, 30000, 60000, 120000];
const RETRY_MAX_DELAY_MS = 300000;

let isFlushing = false;
let retryTimeout: number | undefined;
let retryCount = 0;

// The end of every taken task is told to the server. A report that did not get through is kept in the browser
// and sent again later, a reload included: the server answers a repeated report the same way.
export async function reportResult(result: GbAutoreplyResult) {
  const report: GbKeptReport = {
    ...result,
    detail: result.detail?.slice(0, DETAIL_LIMIT),
    // The wait has begun already, and the report may take a while to fail
    ...(result.wait_seconds && { wait_until: Date.now() + result.wait_seconds * SECOND_MS }),
  };

  if (await sendReport(report)) {
    void flushPendingReports();
    return;
  }

  const { currentUserId } = getGlobal();
  if (!currentUserId) return;

  const otherReports = getPendingReports(currentUserId)
    .filter((item) => item.notification_id !== report.notification_id);
  setPendingReports(currentUserId, [...otherReports, report].slice(-PENDING_LIMIT));
  planRetry();
}

export async function flushPendingReports() {
  const { currentUserId } = getGlobal();
  if (isFlushing || !currentUserId) return;

  isFlushing = true;
  try {
    while (true) {
      const report = getPendingReports(currentUserId)[0];
      if (!report) {
        retryCount = 0;
        break;
      }
      if (!await sendReport(report)) {
        planRetry();
        break;
      }

      // Read again: a new report may have been kept while this one was on its way
      const restReports = getPendingReports(currentUserId)
        .filter((item) => item.notification_id !== report.notification_id);
      setPendingReports(currentUserId, restReports);
    }
  } finally {
    isFlushing = false;
  }
}

// The tab that could not send a report goes on trying, whether or not it still runs the service. An
// answer that was on its way when another tab took the service over runs to its end here, and its report
// may fail after that tab has sent, at its start, all that was kept by then: left to that tab alone, the
// report waited for its next read of the settings, and a wait Telegram had asked for was over before the
// server heard of it. Two tabs that send the same report do no harm, the server takes the first, and the
// tries end when nothing is kept: sent from here, or by the other tab.
function planRetry() {
  if (retryTimeout !== undefined) return;

  const delay = RETRY_DELAYS_MS[retryCount] ?? RETRY_MAX_DELAY_MS;
  retryCount++;
  retryTimeout = window.setTimeout(() => {
    retryTimeout = undefined;
    void flushPendingReports();
  }, delay);
}

// `true` when the report needs no further attempts
async function sendReport(report: GbKeptReport) {
  try {
    await reportAutoreplyResult(buildSentReport(report));
    // The server has just counted one more answer
    if (report.status === 'sent') noteAutoReplyReported();

    return true;
  } catch (err) {
    if (err instanceof GbApiError && REJECTION_STATUSES.has(err.status)) {
      logGb('Report rejected', report, err.message);
      return true;
    }

    return false;
  }
}

// The report as the server takes it. The server counts a wait from the moment it hears of it, so it is
// told what is left of the wait at the moment the report leaves, and of a wait that is over nothing.
// Never more than Telegram has named: the clock of the device may have been put back meanwhile.
function buildSentReport({ wait_until: waitUntil, wait_seconds: waitSeconds, ...report }: GbKeptReport) {
  if (!waitSeconds || waitUntil === undefined) return report;

  const leftSeconds = Math.min(waitSeconds, Math.ceil((waitUntil - Date.now()) / SECOND_MS));

  return leftSeconds > 0 ? { ...report, wait_seconds: leftSeconds } : report;
}
