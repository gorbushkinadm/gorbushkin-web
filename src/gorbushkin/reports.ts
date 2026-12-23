import { getGlobal } from '../global';

import type { GbAutoreplyResult } from './types';

import { GbApiError, reportAutoreplyResult } from './backend';
import { logGb } from './log';
import { noteAutoReplyReported } from './stats';
import { getPendingReports, setPendingReports } from './storage';

// The server keeps this much of the free text
const DETAIL_LIMIT = 500;
const PENDING_LIMIT = 200;
// The answers after which a report will never be accepted: an unknown status, a notification this seller never took
const REJECTION_STATUSES = new Set([400, 404]);

let isFlushing = false;

// The end of every taken task is told to the server. A report that did not get through is kept in the browser
// and sent again later, a reload included: the server answers a repeated report the same way.
export async function reportResult(result: GbAutoreplyResult) {
  const report: GbAutoreplyResult = { ...result, detail: result.detail?.slice(0, DETAIL_LIMIT) };

  if (await sendReport(report)) {
    void flushPendingReports();
    return;
  }

  const { currentUserId } = getGlobal();
  if (!currentUserId) return;

  // The wait Telegram asked for is told only at once: the server counts it from the moment it hears of
  // it, and a report that gets through an hour later would start a wait that is long over
  const keptReport: GbAutoreplyResult = { ...report, wait_seconds: undefined };
  const otherReports = getPendingReports(currentUserId)
    .filter((item) => item.notification_id !== report.notification_id);
  setPendingReports(currentUserId, [...otherReports, keptReport].slice(-PENDING_LIMIT));
}

export async function flushPendingReports() {
  const { currentUserId } = getGlobal();
  if (isFlushing || !currentUserId) return;

  isFlushing = true;
  try {
    while (true) {
      const report = getPendingReports(currentUserId)[0];
      if (!report || !await sendReport(report)) break;

      // Read again: a new report may have been kept while this one was on its way
      const restReports = getPendingReports(currentUserId)
        .filter((item) => item.notification_id !== report.notification_id);
      setPendingReports(currentUserId, restReports);
    }
  } finally {
    isFlushing = false;
  }
}

// `true` when the report needs no further attempts
async function sendReport(report: GbAutoreplyResult) {
  try {
    await reportAutoreplyResult(report);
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
