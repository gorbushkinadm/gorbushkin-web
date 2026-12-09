import { getGlobal } from '../global';

import type { ApiMessage } from '../api/types';
import type { GbAutoreplyTask, GbClaimReason, GbClaimRequest } from './types';

import { pause } from '../util/schedulers';
import { getServerTime } from '../util/serverTime';
import { findNotification, markAnswered, resetAnswerMarks } from './answerMark';
import { claimAutoreply } from './backend';
import { parseBotMessage } from './botMessage';
import { selectIsGbBot } from './bots';
import { getErrorText } from './errors';
import { noteAnsweredChat } from './folder';
import { addJournalEntry } from './journal';
import { addOnlineListener, getIsOnline } from './lifecycle';
import { logGb } from './log';
import { flushPendingReports, reportResult } from './reports';
import { type BuyerHint, findBuyer, resetBuyerSearch } from './resolve';
import { classifySendError, type TaskOutcome } from './sendOutcome';
import { addServerStateListener, getServerConfig, getServerSettings } from './serverState';
import { getJwt } from './storage';
import { sendText } from './telegram';
import { splitText } from './text';

const SECOND_MS = 1000;
const QUEUE_LIMIT = 50;
// The message of the bot can arrive before the server has stored the notification
const NOT_FOUND_RETRY_DELAY_MS = 2000;
// After an answer that will not change soon, messages of the bot are not worth a request each
const CLAIM_COOLDOWN_MS = 60000;
// A longer wait ends the queue instead of holding it
const MAX_FLOOD_WAIT_SECONDS = 300;
// How long a taken task may wait when the server has not said it, as when its config got lost with the token
const DEFAULT_MAX_AGE_SECONDS = 15 * 60;
// How many messages of the bot are kept while Telegram is out of reach
const PENDING_MESSAGE_LIMIT = 20;
// How often the server is asked for the requests no message of the bot has brought to this tab
const SWEEP_INTERVAL_MS = 60000;
// Several reasons to ask can come at once: a reconnect, the settings read again, the minute that has passed
const SWEEP_MIN_GAP_MS = 30000;

type QueueItem = {
  task: GbAutoreplyTask;
  hint: BuyerHint;
  // Device clock in milliseconds. It goes on while the computer sleeps, which is when a task gets old.
  claimedAt: number;
};

// A message of the bot the server has not been asked about yet
type PendingMessage = {
  request: GbClaimRequest;
  hint: BuyerHint;
  // Server time in seconds, as Telegram dates the message
  date: number;
};

export type AutoReplyState = {
  // Turned on both by the seller and by the server
  isEnabled: boolean;
  queueLength: number;
  // Why the last claim brought nothing
  lastEmptyReason?: GbClaimReason;
  // Server time in milliseconds, while a pause after `PEER_FLOOD` lasts
  pausedUntil?: number;
};

export type CheckResult = {
  taskCount: number;
  reason?: GbClaimReason;
  error?: string;
};

const listeners = new Set<NoneToVoidFunction>();

let isRunning = false;
// Changes on every stop, so that whatever was waiting notices it
let runId = 0;
let queue: QueueItem[] = [];
let isProcessing = false;
let pendingMessages: PendingMessage[] = [];
let isClaimingPending = false;
let lastTaskAt: number | undefined;
let cooldownUntil: number | undefined;
let pausedUntil: number | undefined;
let lastEmptyReason: GbClaimReason | undefined;
let sweepInterval: number | undefined;
let lastSweepAt: number | undefined;
let isSweeping = false;

// The server state is read every few minutes, which is also when the reports that did not get through go again
addServerStateListener(() => {
  if (isRunning) {
    void flushPendingReports();
    // The settings come after the start, and with them the answers may have just been turned on
    void sweep();
  }
  notifyListeners();
});
// What waited for the connection goes on when it is back: the tasks taken before it was lost,
// and the messages of the bot that came without it
addOnlineListener(() => {
  if (!getIsOnline()) return;

  void processQueue();
  // The messages kept without the connection go first: they tell more about their requests than the server
  void claimPendingMessages().then(sweep);
});

export function startAutoReply() {
  isRunning = true;
  void flushPendingReports();
  clearInterval(sweepInterval);
  sweepInterval = window.setInterval(sweep, SWEEP_INTERVAL_MS);
  void sweep();
  notifyListeners();
}

// The task being sent runs to its end. The ones still waiting are given back as not sent.
export function stopAutoReply() {
  isRunning = false;
  runId++;
  skipQueue({ status: 'failed', detail: 'skipped: stopped' });
  pendingMessages = [];
  cooldownUntil = undefined;
  clearInterval(sweepInterval);
  sweepInterval = undefined;
  lastSweepAt = undefined;
  // An answer of the server that is still on its way belongs to the run that has ended
  isSweeping = false;
  // The next start may be for another account
  resetBuyerSearch();
  resetAnswerMarks();
  notifyListeners();
}

export function getAutoReplyState(): AutoReplyState {
  return {
    isEnabled: getIsEnabled(),
    queueLength: queue.length,
    lastEmptyReason,
    // A pause that has run out is over, even while no claim has confirmed it yet
    pausedUntil: getIsPaused() ? pausedUntil : undefined,
  };
}

export function addAutoReplyListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

// Fed by the `apiUpdate` router with every new incoming message
export function handleAutoReplyMessage(message: ApiMessage) {
  // The cheapest checks go first: this runs for every message of every chat
  if (!isRunning || message.isOutgoing || !selectIsGbBot(getGlobal(), message.chatId)) return;

  const isOnline = getIsOnline();
  // Without the connection the question is put off, and whether answers are on is looked at when it is asked
  if (isOnline && !getCanClaim()) return;

  const { botMessageId, links, authorUserId } = parseBotMessage(message);
  // Without links the server would hand out every waiting notification, which is the manual check
  if (!links.length) return;

  const request: GbClaimRequest = { bot_message_id: botMessageId, links };
  const hint: BuyerHint = { botChatId: message.chatId, botMessageId, authorUserId };

  if (isOnline) {
    void claim(request, hint);
  } else {
    rememberMessage({ request, hint, date: message.date });
  }
}

// A task taken without the connection would only wait and get old, so the server is asked once it is back.
// These are the messages Telegram sends right after a reconnect, before the account has caught up.
function rememberMessage(pending: PendingMessage) {
  const otherMessages = pendingMessages.filter(({ hint }) => (
    hint.botMessageId !== pending.hint.botMessageId || hint.botChatId !== pending.hint.botChatId
  ));

  pendingMessages = [...otherMessages, pending].slice(-PENDING_MESSAGE_LIMIT);
}

// One question at a time, in the order the messages came: an answer of the server may put the rest off
async function claimPendingMessages() {
  if (isClaimingPending) return;

  isClaimingPending = true;
  try {
    // A stop empties the list, which ends the loop as well
    while (pendingMessages.length && getIsOnline()) {
      const [{ request, hint, date }, ...restMessages] = pendingMessages;
      pendingMessages = restMessages;

      // The buyer asked too long ago, and a message that comes while answers are off or paused is not asked about
      if (getIsOutdated(date) || !getCanClaim()) continue;

      await claim(request, hint);
    }
  } finally {
    isClaimingPending = false;
  }
}

// A claim without links: every fresh notification of the seller that nobody has taken
export async function checkNow(): Promise<CheckResult> {
  if (!isRunning) return { taskCount: 0, error: 'NOT_RUNNING' };
  if (!getIsOnline()) return { taskCount: 0, error: 'OFFLINE' };

  return claim({}, {});
}

// The same claim, made by the service itself. A request is answered when its notification comes to the tab
// that answers, and some never do: the client was closed, another tab was taking the connection over,
// Telegram did not deliver the message, or the server stored the notification later than it was asked.
// The server gives each of them once and only while it is fresh, so asking again and again brings
// what was missed and nothing twice. Asked when the service starts, when the connection or the settings
// return, and every minute.
async function sweep() {
  if (!isRunning || isSweeping || !getIsOnline() || !getCanClaim()) return;
  if (lastSweepAt !== undefined && performance.now() - lastSweepAt < SWEEP_MIN_GAP_MS) return;

  isSweeping = true;
  lastSweepAt = performance.now();
  try {
    // Nothing found is the usual answer here and not a notification that is late, so it is not asked twice
    await claim({}, {}, true);
  } finally {
    isSweeping = false;
  }
}

async function claim(request: GbClaimRequest, hint: BuyerHint, isRetry = false): Promise<CheckResult> {
  const currentRunId = runId;

  let response;
  try {
    response = await claimAutoreply(request);
  } catch (err) {
    logGb('Claim failed', err);
    return { taskCount: 0, error: getErrorText(err) };
  }

  const { tasks, reason } = response;
  if (reason !== 'paused') pausedUntil = undefined;

  if (tasks.length) {
    lastEmptyReason = undefined;
    // The tasks are this device's from now on, so even a stopped service has to account for them
    enqueue(tasks.map((task) => ({ task, hint, claimedAt: Date.now() })), currentRunId);
    return { taskCount: tasks.length };
  }

  lastEmptyReason = reason;
  if (reason === 'disabled' || reason === 'server_disabled' || reason === 'schedule') {
    cooldownUntil = performance.now() + CLAIM_COOLDOWN_MS;
  } else if (reason === 'paused') {
    const until = response.paused_until ? Date.parse(response.paused_until) : NaN;
    pausedUntil = Number.isNaN(until) ? undefined : until;
    if (!pausedUntil) cooldownUntil = performance.now() + CLAIM_COOLDOWN_MS;
  }
  notifyListeners();

  if (reason === 'not_found' && !isRetry) {
    await pause(NOT_FOUND_RETRY_DELAY_MS);
    if (currentRunId === runId) return claim(request, hint, true);
  }

  return { taskCount: 0, reason };
}

function enqueue(items: QueueItem[], claimRunId: number) {
  const freeSlots = claimRunId === runId ? Math.max(QUEUE_LIMIT - queue.length, 0) : 0;
  queue.push(...items.slice(0, freeSlots));
  items.slice(freeSlots).forEach(({ task }) => {
    finishTask(task, { status: 'failed', detail: claimRunId === runId ? 'skipped: queue_full' : 'skipped: stopped' });
  });

  notifyListeners();
  void processQueue();
}

// Strictly one task at a time, with the pause the server asks for between two answers
async function processQueue() {
  if (isProcessing) return;

  isProcessing = true;
  try {
    // Without the connection the tasks wait, and its return starts the queue again.
    // A stop empties the queue, which ends the loop as well.
    while (queue.length && getIsOnline()) {
      const intervalMs = (getServerConfig()?.autoreply.min_interval_seconds || 0) * SECOND_MS;
      const waitMs = lastTaskAt === undefined ? 0 : lastTaskAt + intervalMs - performance.now();
      if (waitMs > 0) {
        await pause(waitMs);
        continue;
      }

      const item = queue.shift()!;
      notifyListeners();

      if (getIsStale(item)) {
        // The buyer asked too long ago for an answer to be of use
        finishTask(item.task, { status: 'failed', detail: 'skipped: stale' });
        continue;
      }

      await completeHint(item);
      const outcome = await runTask(item);
      lastTaskAt = performance.now();
      finishTask(item.task, outcome);
      // Only an answer that has gone whole is marked, and its mark holds neither the report nor the queue
      if (outcome.status === 'sent') void markTask(item);

      if (outcome.status === 'spam_limited') {
        // Telegram has limited the account: every further message would only make it worse
        skipQueue({ status: 'failed', detail: 'skipped: spam_limited' });
      } else if (outcome.status === 'flood_wait' && outcome.waitSeconds !== undefined) {
        // A limit on one way of the search comes without a time and holds nothing back
        if (outcome.waitSeconds > MAX_FLOOD_WAIT_SECONDS) {
          skipQueue({ status: 'flood_wait', detail: outcome.detail });
        } else {
          await pause(outcome.waitSeconds * SECOND_MS);
        }
      }
    }
  } finally {
    isProcessing = false;
    notifyListeners();
  }
}

function getIsStale({ claimedAt }: QueueItem) {
  return Date.now() - claimedAt > getMaxAgeSeconds() * SECOND_MS;
}

// For a message of the bot, by the clock of Telegram that has dated it
function getIsOutdated(date: number) {
  return getServerTime() - date > getMaxAgeSeconds();
}

function getMaxAgeSeconds() {
  return getServerConfig()?.autoreply.max_age_seconds || DEFAULT_MAX_AGE_SECONDS;
}

// A task no message has claimed still has a notification of the bot, and that message names the author
// in a way that saves a search by username. It is looked for among the messages of the bots.
async function completeHint(item: QueueItem) {
  if (item.hint.botMessageId) return;

  try {
    const message = await findNotification(item.task, item.hint, item.claimedAt);
    if (!message) return;

    const { botMessageId, authorUserId } = parseBotMessage(message);
    item.hint = { botChatId: message.chatId, botMessageId, authorUserId };
  } catch (err) {
    logGb('Notification search failed', err);
  }
}

async function runTask({ task, hint }: QueueItem): Promise<TaskOutcome & { peerId?: string }> {
  try {
    const search = await findBuyer(task, hint);
    if (!search) return { status: 'buyer_not_found' };
    if (!('buyer' in search)) return search;

    const { user, chat } = search.buyer;
    const peerId = user.id;
    if (peerId === getGlobal().currentUserId) return { status: 'buyer_not_found', detail: 'self', peerId };
    // The message would be sent for stars, and this client never pays
    if (user.paidMessagesStars) return { status: 'buyer_refused', detail: 'paid_messages', peerId };

    const parts = splitText(task.text);
    if (!parts.length) return { status: 'failed', detail: 'empty_text', peerId };

    // The answer goes out behind the screen: the chat the seller has open stays open, and nothing of the
    // buyer's gets marked as read. Where it went shows in the chat list, the folder and the journal.
    for (let i = 0; i < parts.length; i++) {
      const result = await sendText(chat, parts[i]);
      if (result.status === 'sent') {
        // The dialog goes into the folder of the answers, when the seller keeps one. From the first part
        // that has gone the buyer has a message of the seller, whatever becomes of the rest.
        if (i === 0) noteAnsweredChat(peerId);
        continue;
      }

      const outcome: TaskOutcome = result.status === 'unknown'
        ? { status: 'unknown' }
        : classifySendError(result.error);
      const partLabel = parts.length > 1 ? `part ${i + 1}/${parts.length}` : undefined;
      const detail = [partLabel, outcome.detail].filter(Boolean).join(': ') || undefined;

      return { ...outcome, detail, peerId };
    }

    return { status: 'sent', peerId };
  } catch (err) {
    return { status: 'failed', detail: getErrorText(err) };
  }
}

function finishTask(task: GbAutoreplyTask, { status, detail, peerId }: TaskOutcome & { peerId?: string }) {
  logGb('Task finished', task.notification_id, status, detail);

  void reportResult({ notification_id: task.notification_id, status, detail });
  void addJournalEntry(getGlobal().currentUserId, {
    date: Date.now(),
    type: 'autoreply',
    status,
    notificationId: task.notification_id,
    peerId,
    detail,
  });
}

// The seller sees which notifications were answered in any Telegram client, not only in this one.
// A mark that could not be put leaves a line in the journal: the answer itself is not in question.
async function markTask({ task, hint, claimedAt }: QueueItem) {
  const result = await markAnswered(task, hint, claimedAt);
  logGb('Answer mark', task.notification_id, result.status);
  if (result.status === 'set' || result.status === 'kept') return;

  void addJournalEntry(getGlobal().currentUserId, {
    date: Date.now(),
    type: 'mark',
    status: result.status,
    notificationId: task.notification_id,
    detail: result.status === 'failed' ? result.error : undefined,
  });
}

function skipQueue(outcome: TaskOutcome) {
  const skippedItems = queue;
  queue = [];
  skippedItems.forEach(({ task }) => finishTask(task, outcome));
}

function getIsEnabled() {
  return Boolean(getServerConfig()?.autoreply.enabled && getServerSettings()?.autoreply_enabled);
}

function getCanClaim() {
  const { currentUserId } = getGlobal();
  if (!getIsEnabled() || !currentUserId || !getJwt(currentUserId)) return false;
  if (cooldownUntil !== undefined && performance.now() < cooldownUntil) return false;

  return !getIsPaused();
}

function getIsPaused() {
  return pausedUntil !== undefined && getServerTime() * SECOND_MS < pausedUntil;
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}
