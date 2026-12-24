import { getGlobal } from '../global';

import type { ApiMessage } from '../api/types';
import type {
  GbAutoreplyTask, GbClaimReason, GbClaimRequest, GbMissedRequests, GbPauseCause, GbSpamCheckReport,
  GbStartOutcome,
} from './types';
import { GB_MANUAL_CHECK_PROTOCOL } from './types';

import { IS_MOBILE } from '../util/browser/windowEnvironment';
import { pause } from '../util/schedulers';
import { getServerTime } from '../util/serverTime';
import { findNotification, resetAnswerMarks } from './answerMark';
import { getIsAuthLink } from './authLink';
import {
  claimAutoreply, dismissMissed, keepWatch, reportSpamCheck, startAutoreply,
} from './backend';
import { parseBotMessage } from './botMessage';
import { selectIsGbBot } from './bots';
import { getServerNow } from './clock';
import {
  getElapsed, getElapsedSince, getMoment, type Moment,
} from './elapsed';
import { getErrorText } from './errors';
import { noteAnsweredChat } from './folder';
import { addJournalEntry } from './journal';
import { addOnlineListener, getIsOnline } from './lifecycle';
import { logGb } from './log';
import {
  handleMarkMessage, noteAnswered, retryMarks, startMarks, stopMarks,
} from './marks';
import { flushPendingReports, reportResult } from './reports';
import { type BuyerHint, findBuyer, resetBuyerSearch } from './resolve';
import { getIsScheduleOpen, SCHEDULE_TIMEZONE } from './schedule';
import { classifySendError, type TaskOutcome } from './sendOutcome';
import {
  addServerStateListener, getServerConfig, getServerSettings, refreshServerState,
} from './serverState';
import { askSpamBot, getHasPremium, noteSpamAnswerTold } from './spamBot';
import { getJwt } from './storage';
import { SEND_TIMEOUT_MS, sendText } from './telegram';
import { splitText } from './text';

// How the answers go out.
//
// A request is answered when it comes: the message of the bot about it reaches this tab, the server is
// asked what to write back, and the buyer is written to. Nothing is taken ahead: the server gives one
// answer at a time, and the client asks for it at the moment it can write. So a tab that is closed, put
// to sleep or cut off holds nothing that somebody else could have written.
//
// What came while nobody was answering is another matter. The client was closed, the phone was in the
// pocket, the browser put the tab to sleep: the requests of that time are minutes old, and their buyers
// may have been answered by hand or have bought elsewhere. They are never answered behind the seller's
// back. The server tells how many there are, the seller is asked, and they go only on a yes.
//
// The server tells the two apart by the watch the client keeps: a sign of life once a minute while it can
// answer. A silence longer than the server allows ends the watch, and the next sign begins a new one.

const SECOND_MS = 1000;
// How many messages of the bot wait for their turn. What does not fit is not lost: the server counts it
// among the requests that wait, and the client asks for those.
const MESSAGE_LIMIT = 50;
// The message of the bot can arrive before the server has stored the notification
const NOT_FOUND_RETRY_DELAY_MS = 2000;
// After an answer that will not change soon, messages of the bot are not worth a request each
const CLAIM_COOLDOWN_MS = 60000;
// After a request the server did not answer, or an answer of whose end the server has to hear first
const FAILURE_HOLD_MS = 15000;
// A wait is made of steps this long, so that a stop or a new reason to wait is noticed while it lasts
const WAIT_STEP_MS = 1000;
// How old a request may be when the server has not said it, as when its config got lost with the token
const DEFAULT_MAX_AGE_SECONDS = 15 * 60;
// How often the server hears that this client can answer. It ends the watch after three such silences.
const WATCH_INTERVAL_MS = 60000;
// Several reasons to say it can come at once: a reconnect, the settings read again, the minute that has passed
const WATCH_MIN_GAP_MS = 30000;
// A sign of life the server did not get is sent once more after this long
const WATCH_RETRY_MS = 10000;
// The first way of asking in which the server keeps a watch
const WATCH_PROTOCOL = 2;
// How long the word of @SpamBot is kept for a server that could not be told it. Every `/start` counts
// with Telegram, so the bot is not asked again while its answer waits to be passed on.
const SPAM_REPORT_KEEP_MS = 10 * 60 * 1000;
const START_TRIES = 2;
const START_RETRY_DELAY_MS = 2000;
// How soon the seller may have the bot asked again by the button of the bar. Every `/start` counts with
// Telegram, and a button pressed over and over would spend them.
const MANUAL_CHECK_GAP_MS = 60000;
// How long after the first "I am writing this answer now" the answer may still be written. The server
// holds an answer for the device that took it only for a while, and gives it to another one after that:
// a tab that fell asleep over the request, or over a part of a long text, would write what somebody
// else is writing by then.
const START_LEASE_MS = 60000;
// How long after one part of a long text began to go the next one may still be written. A part that has
// not been heard of within `SEND_TIMEOUT_MS` ends the answer by itself, so a part that took longer than
// that and a minute over it was slept through, and the rest is hours late. Counted from the start of
// the whole answer, as it used to be, a first part that Telegram held for a minute, which it does to an
// account that writes a lot, left the buyer with the beginning of the prices and no end.
const PART_LEASE_MS = SEND_TIMEOUT_MS + START_LEASE_MS;
const LATE_DETAIL = 'skipped: late';
const MINUTE_MS = 60000;
// The client reckons the clock of the server from its answers, to the second. A moment the server has
// named is looked at this much later, when it has passed by the server's own clock as well.
const RESUME_MARGIN_MS = 1000;
// The server has refused for a pause or for hours that are over by this client's reckoning: the two
// clocks are a moment apart. It is asked again this much later, and so many times at most.
const EARLY_RETRY_MS = 2000;
const EARLY_RETRY_LIMIT = 5;
// The longest the end of a pause is waited for by one timer. A browser keeps the delay of a timer in 32
// bits: one of more than 24.8 days fires at once, and the timer that looks at a pause of a month set
// itself anew hundreds of times a second for as long as the page was open.
const RESUME_MAX_DELAY_MS = 24 * 60 * 60 * 1000;
// While another device of the seller is at @SpamBot the server tells this one to ask again in seconds,
// 15 at a time (`clientSpamCheckWait` of the server), as a pause without a cause that ends that soon:
// nothing else in the answer tells it from the pause after the refusals of Telegram. It is none. The
// server keeps the watch through it and tells the seller of no pause, as while this device itself is at
// the bot, so the client keeps the question about what was missed and tells of no pause either. A pause
// after the refusals that ends this soon is as good as over, and loses nothing by being taken for one.
const BOT_WAIT_MS = 20000;

// A message of the bot the server has not been asked about yet
type WaitingMessage = {
  request: GbClaimRequest;
  hint: BuyerHint;
  // Server time in seconds, as Telegram dates the message
  date: number;
  // The server did not know the notification of the message, and is asked once more
  isAskedAgain?: boolean;
  // `performance.now()` before which it is not asked
  readyAt?: number;
};

// What the server is asked for: the answer to a message of the bot, one of the requests the seller has
// agreed to, or, with neither, any request that waits since the watch began. Or what the server has
// asked for itself: the word of @SpamBot about the account.
type Job = {
  message?: WaitingMessage;
  missedWatch?: number;
  isSpamCheck?: true;
};

// What @SpamBot said, as the server is told it
type SpamReport = {
  report: GbSpamCheckReport;
  // The message of the bot that said it, when it said anything
  replyId?: number;
  // Device clock in milliseconds: when the bot was asked
  askedAt: number;
};

type TakenTask = {
  task: GbAutoreplyTask;
  hint: BuyerHint;
  // Device clock in milliseconds. It goes on while the computer sleeps, which is when a task gets old.
  claimedAt: number;
  // The same moment by the clock that is never moved back
  claimedTick: number;
};

export type AutoReplyState = {
  // Turned on both by the seller and by the server
  isEnabled: boolean;
  // The messages of the bot that wait for their turn
  queueLength: number;
  // Why the last claim brought nothing
  lastEmptyReason?: GbClaimReason;
  // Server time in milliseconds, while a pause lasts: the one after the refusals of Telegram, or, with
  // `pausedBy`, the wait Telegram has asked for as the server keeps it
  pausedUntil?: number;
  pausedBy?: GbPauseCause;
  // Server time in milliseconds, while this client itself waits out what Telegram has asked for
  waitUntil?: number;
  // What came while nobody was answering, while the seller has not said what to do with it
  missed?: GbMissedRequests;
  // @SpamBot is being asked right now
  isCheckingSpam: boolean;
};

// What became of "Check" of the bar: the word of @SpamBot the seller sent for during a pause
export type SpamCheckOutcome =
  // The bot found no limit, or the one it named is over: nothing is held back for it any more
  { status: 'open' }
  // The bot named a limit. `until` is its end, in milliseconds. `isProbing`: the answers go out all the
  // same, since for an account with Telegram Premium the asking itself may have lifted the limit, and
  // the next answers show whether it has.
  | { status: 'limited'; until: number; isProbing: boolean }
  // The bot could not be asked
  | { status: 'failed'; detail?: string }
  // The bot has answered, and the server could not be told what it said
  | { status: 'unreported' }
  // Asked a moment ago
  | { status: 'tooSoon' }
  // There is no pause to ask about, or the bot is being asked as it is
  | { status: 'idle' };

export type CheckResult = {
  // The requests that wait for an answer
  taskCount: number;
  reason?: GbClaimReason;
  error?: string;
};

const listeners = new Set<NoneToVoidFunction>();

let isRunning = false;
// Changes on every stop, so that whatever was waiting notices it
let runId = 0;
let messages: WaitingMessage[] = [];
// A message that waited was about a request that came while nobody was answering. The newest goes next:
// if it is one of those too, so is everything between them, and the server is not asked about each.
let isCatchingUp = false;
// The server has said that requests wait which no message of the bot has brought to this tab
let isSweepWanted = false;
// The seller's yes to what came while nobody was answering: the watch the question was put in
let agreedWatch: number | undefined;
// The seller's no, until the server is seen to have it
let declinedWatch: number | undefined;
let missed: GbMissedRequests | undefined;
// The server waits to be told what @SpamBot says about the account
let isSpamCheckWanted = false;
let isCheckingSpam = false;
// What the bot said, until the server has it
let spamReport: SpamReport | undefined;
// Device clock: when the seller last had the bot asked by the button of the bar
let lastManualCheckAt: number | undefined;
// Answers Telegram has refused wait to be tried again, and go before anything new
let isRetryFirst = false;
let isWorking = false;
let wakeTimeout: number | undefined;
// `performance.now()` of the last answer, and the time before which nothing is asked for
let lastTaskAt: number | undefined;
let holdUntil: number | undefined;
let cooldownUntil: number | undefined;
let pausedUntil: number | undefined;
let pausedBy: GbPauseCause | undefined;
// The pause the server has named last is the wait for another device that is at @SpamBot (`BOT_WAIT_MS`)
let isBotWait = false;
// Server time in milliseconds until which Telegram has told this account to wait. Kept by the clock that
// goes on while the computer sleeps: the bar names the moment, and a wait that was slept through is over.
let floodWaitUntil: number | undefined;
// The answers were held back when it was looked at last: by a pause, or by the seller's hours
let wasHeld = false;
let resumeTimeout: number | undefined;
// How many times in a row the server was asked again after a refusal that came a moment early
let earlyRetries = 0;
// The server went on refusing through all of them, and its config and settings were read anew for it
let isStateReread = false;
let lastEmptyReason: GbClaimReason | undefined;
let watchInterval: number | undefined;
// Device clock: the one that goes on while the tab sleeps
let lastWatchAt: number | undefined;
let watchRequest: Promise<CheckResult | undefined> | undefined;
// A page in a phone has left the screen or come back while a sign of life was on its way: the next one is owed
let isPageUntold = false;
let watchRetryTimeout: number | undefined;
// The sign of life sent again has failed as well: the next one goes with the minute
let isWatchRetried = false;
let wasEnabled = false;

// The server state is read every few minutes, which is also when the reports that did not get through go again
addServerStateListener(() => {
  if (isRunning) {
    void flushPendingReports();

    const isEnabled = getIsEnabled();
    if (!isEnabled) {
      // The server has ended the watch, and with it the question and the seller's answer to it
      forgetMissed();
    } else if (!wasEnabled) {
      // The seller has just turned the answers on, however lately the server was told of this client
      lastWatchAt = undefined;
    }
    wasEnabled = isEnabled;

    // The settings come after the start, and with them the answers may have just been turned on
    void keepWatching();
    // The hours may have been changed, or the answers turned on outside them
    checkResume();
  }
  notifyListeners();
});
// What waited for the connection goes on when it is back
addOnlineListener(() => {
  if (!getIsOnline()) return;

  void work();
  void keepWatching();
});

export function startAutoReply() {
  isRunning = true;
  wasEnabled = getIsEnabled();
  void flushPendingReports();
  startMarks();
  clearInterval(watchInterval);
  watchInterval = window.setInterval(handleMinute, WATCH_INTERVAL_MS);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  void keepWatching();
  checkResume();
  notifyListeners();
}

// The answer being written runs to its end. An answer that was taken and not begun is left to the server,
// which gives it to whoever asks next.
export function stopAutoReply() {
  isRunning = false;
  runId++;
  messages = [];
  isCatchingUp = false;
  isSweepWanted = false;
  forgetMissed();
  forgetSpamCheck();
  // What the bot said, it said about this account
  spamReport = undefined;
  lastManualCheckAt = undefined;
  cooldownUntil = undefined;
  // A pause is the server's to tell, and the next start asks it. Kept, it would be the account's of the
  // run before, or one that another tab has had lifted since: a paused client asks for nothing until
  // the end it knows of.
  pausedUntil = undefined;
  pausedBy = undefined;
  isBotWait = false;
  // A wait Telegram has asked for is the account's, and the next start may be for another one
  holdUntil = undefined;
  floodWaitUntil = undefined;
  wasHeld = false;
  earlyRetries = 0;
  isStateReread = false;
  clearTimeout(resumeTimeout);
  resumeTimeout = undefined;
  clearInterval(watchInterval);
  watchInterval = undefined;
  clearTimeout(wakeTimeout);
  wakeTimeout = undefined;
  lastWatchAt = undefined;
  // An answer of the server that is still on its way belongs to the run that has ended
  watchRequest = undefined;
  isPageUntold = false;
  clearTimeout(watchRetryTimeout);
  watchRetryTimeout = undefined;
  isWatchRetried = false;
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  resetBuyerSearch();
  resetAnswerMarks();
  stopMarks();
  notifyListeners();
}

export function getAutoReplyState(): AutoReplyState {
  return {
    isEnabled: getIsEnabled(),
    queueLength: messages.length,
    lastEmptyReason,
    // A pause that has run out is over, even while no claim has confirmed it yet. The seconds this
    // device waits for another one that is at @SpamBot are no pause to tell the seller of.
    pausedUntil: getIsPaused() && !isBotWait ? pausedUntil : undefined,
    pausedBy: getIsPaused() && !isBotWait ? pausedBy : undefined,
    waitUntil: getIsWaiting() ? floodWaitUntil : undefined,
    missed,
    isCheckingSpam,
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

  // A notification of a request that has its answer gets the mark of it, and there is nothing to ask about
  if (handleMarkMessage(message)) return;

  // Without the connection the question is put off, and whether answers are on is looked at when it is asked
  if (getIsOnline() && !getCanClaim()) return;

  const { botMessageId, links, authorUserId } = parseBotMessage(message);
  // Without links the server would hand out any request that waits
  if (!links.length) return;
  // The bot's answer to `/login` is no notification, and its link is not to be sent anywhere
  if (links.some(getIsAuthLink)) return;

  const waiting: WaitingMessage = {
    request: { bot_message_id: botMessageId, links },
    hint: { botChatId: message.chatId, botMessageId, authorUserId },
    date: message.date,
  };
  const otherMessages = messages.filter(({ hint }) => (
    hint.botMessageId !== botMessageId || hint.botChatId !== message.chatId
  ));
  messages = [...otherMessages, waiting].slice(-MESSAGE_LIMIT);
  notifyListeners();

  void work();
}

// The seller's yes to the question about what came while nobody was answering
export function answerMissed() {
  if (!missed) return;

  noteMissedAnswer('answer', missed);
  agreedWatch = missed.watch;
  missed = undefined;
  notifyListeners();

  void work();
}

// The seller's no. The requests are not offered again.
export function declineMissed() {
  if (!missed) return;

  noteMissedAnswer('decline', missed);
  declinedWatch = missed.watch;
  missed = undefined;
  notifyListeners();

  void sayNo(declinedWatch);
}

// "Check now" of the journal: the server is asked at once what waits for this client
export async function checkNow(): Promise<CheckResult> {
  if (!isRunning) return { taskCount: 0, error: 'NOT_RUNNING' };
  if (!getIsOnline()) return { taskCount: 0, error: 'OFFLINE' };
  // Such a server hands out everything fresh to a claim that names no message, with nobody asked
  if (!getKeepsWatch()) return { taskCount: 0, error: 'OLD_SERVER' };
  if (!getIsEnabled()) return { taskCount: 0, reason: 'disabled' };
  if (getIsPaused()) return { taskCount: 0, reason: 'paused' };

  return await keepWatching(true) || { taskCount: 0, error: 'NOT_RUNNING' };
}

// "Check" of the bar, while the answers are on a pause after a limit of Telegram. The seller does not
// have to wait for the end the pause was given: @SpamBot is asked now, as the server would have it asked,
// and the server is told what it said. What follows is the server's to decide, as ever: no limit ends
// the pause, a limit moves its end to the time the bot has named, and for an account with Telegram
// Premium the next answers are tried first.
export async function checkSpamNow(): Promise<SpamCheckOutcome> {
  if (!isRunning) return { status: 'failed', detail: 'NOT_RUNNING' };
  if (!getIsOnline()) return { status: 'failed', detail: 'OFFLINE' };
  if (isCheckingSpam || !getIsPaused()) return { status: 'idle' };
  // A wait Telegram has named itself is not the bot's to tell of, and no asking shortens it. And while
  // another device is at the bot, its word is on the way.
  if (pausedBy === 'flood_wait' || isBotWait) return { status: 'idle' };
  if ((getServerConfig()?.autoreply.protocol ?? 0) < GB_MANUAL_CHECK_PROTOCOL) return { status: 'idle' };
  if (lastManualCheckAt !== undefined && getElapsed(lastManualCheckAt) < MANUAL_CHECK_GAP_MS) {
    return { status: 'tooSoon' };
  }

  const currentRunId = runId;
  isCheckingSpam = true;
  notifyListeners();

  try {
    const current = await askAboutSpam();
    if (currentRunId !== runId) return { status: 'failed', detail: 'NOT_RUNNING' };

    noteSpamCheck(current.report);
    // The bot may have been written to whatever came of it, so the next asking waits
    lastManualCheckAt = Date.now();
    // A bot that could not be asked says nothing about the pause, and the server is told nothing
    if (current.report.status === 'failed') return { status: 'failed', detail: current.report.detail };

    let response;
    try {
      response = await reportSpamCheck({ ...current.report, manual: true });
    } catch (err) {
      logGb('Spam check not reported', err);
      // The answer of the bot stays in its chat. Pressed again, the button reads it there and does not
      // write to the bot once more, so there is nothing to wait for.
      lastManualCheckAt = undefined;

      return { status: 'unreported' };
    }
    if (currentRunId !== runId) return { status: 'failed', detail: 'NOT_RUNNING' };

    if (current.replyId !== undefined) noteSpamAnswerTold(current.replyId);
    if (!response) {
      // The server holds nothing back any more, whatever this tab thought: it is asked how things stand
      pausedUntil = undefined;
      pausedBy = undefined;
      lastWatchAt = undefined;
      void keepWatching(true);

      return { status: 'idle' };
    }

    const { report } = current;
    const until = report.limited_until ? Date.parse(report.limited_until) : NaN;
    const isLimited = report.status === 'limited' && !Number.isNaN(until) && until > getServerNow();

    const { reason, retry } = response;
    noteReason(reason, response.paused_until, response.paused_by);
    lastEmptyReason = reason || undefined;
    // Outside the hours the server names the hours and not the pause, which holds all the same: it
    // has taken the word of the bot, and without Premium that is a pause until the time the bot named.
    // The bar goes on telling the pause, as it did before the button was pressed, now with that time.
    if (reason === 'schedule' && isLimited && !report.premium) {
      pausedUntil = until;
      pausedBy = undefined;
    }
    if (reason) {
      isSweepWanted = false;
      // With a pause the server has ended the watch
      if (getEndsWatch(reason, response.paused_by)) forgetMissed();
    } else {
      // The pause is over, and the server ended the watch when it began: a new one starts here, and
      // with it the question about what came meanwhile
      isSweepWanted = true;
      isRetryFirst = retry > 0;
      if (retry > 0) noteSpamRetry(retry);
      lastWatchAt = undefined;
      void keepWatching(true);
    }

    if (!isLimited) return { status: 'open' };

    // With Premium the server lets the next answer through to see whether the limit holds, whatever
    // else keeps the answers back at the moment
    return {
      status: 'limited',
      until: getIsPaused() && pausedUntil ? pausedUntil : until,
      isProbing: Boolean(report.premium),
    };
  } finally {
    isCheckingSpam = false;
    notifyListeners();
    void work();
  }
}

function handleMinute() {
  // A timer that was set for the end of a pause is late in a tab the browser has put to sleep
  checkResume();
  void keepWatching();
  retryMarks();
}

// A tab the browser had put to sleep, or a phone taken out of the pocket: the seller is looking at the page
// again, and what was missed is asked about now and not when the next minute comes.
//
// A page in a phone says more: that it has left the screen, and that it is back. A phone stops the page it
// does not show, so the server waits a minute after the first and has the bot tell the seller that nobody
// answers. Both are said at once, however lately the server was told of this client: the second said late
// would let that minute run out over a seller who is looking at the page. What cannot be said at once is
// owed: it is said after the request that is on its way, whose word of the page is old by now, or when the
// connection with Telegram is back, which a phone drops for a moment as often as not while the page is away.
function handleVisibilityChange() {
  if (IS_MOBILE) {
    isPageUntold = true;
    void keepWatching();
    return;
  }
  if (document.visibilityState === 'visible') void keepWatching();
}

// The sign of life, and what the server answers to it: how many requests wait since the watch began, and
// what came while nobody was answering. Sent when the service starts, when the connection or the settings
// return, when the seller comes back to the page, and every minute. Nothing is sent while the client could
// not answer, and the server ends the watch by that silence.
function keepWatching(isForced = false): Promise<CheckResult | undefined> {
  if (watchRequest) return watchRequest;
  if (!isRunning || !getIsOnline() || !getKeepsWatch() || !getMayAnswer()) return Promise.resolve(undefined);
  if (!isForced && !isPageUntold && lastWatchAt !== undefined && getElapsed(lastWatchAt) < WATCH_MIN_GAP_MS) {
    return Promise.resolve(undefined);
  }

  // The request says where the page is as it leaves
  isPageUntold = false;
  lastWatchAt = Date.now();
  const request = askWatch().finally(() => {
    if (watchRequest !== request) return;
    watchRequest = undefined;
    if (isPageUntold) void keepWatching();
  });
  watchRequest = request;

  return request;
}

// A sign of life that is sent now whatever was sent before: after the one that is on its way, whose answer
// tells what the server knew when it left
async function watchNow() {
  await watchRequest;
  if (!isRunning) return undefined;

  lastWatchAt = undefined;

  return keepWatching(true);
}

// The answers stop for a pause and outside the seller's hours, and the server ends the watch for both:
// what comes meanwhile is put to the seller as a question when the client is heard of again. The client
// knows the moment either is over, and says that it is alive at that very moment and not when the next
// minute comes round. So a request of the first minute after a pause, or after the hours have opened,
// is answered like any other. Whatever has put the questions off goes with it: the server has refused a
// moment ago for a reason that holds no more.
//
// `isRefusedEarly`: the server has just refused for a pause or for hours that are over by this client's
// reckoning of its clock, as when the sign of life left a second before the moment. The server is asked
// again in a moment, and not at the next minute.
function checkResume(isRefusedEarly = false) {
  clearTimeout(resumeTimeout);
  resumeTimeout = undefined;
  if (!isRunning) return;

  const now = getServerNow();
  const isEnabled = getIsEnabled();
  const isInHours = getIsInHours(now);
  const isHeld = isEnabled && (getIsPaused() || !isInHours);

  if (isRefusedEarly && isEnabled && !isHeld) {
    // A server whose clock is far from what the client takes it for is not asked over and over
    if (earlyRetries >= EARLY_RETRY_LIMIT) {
      // No moment between two clocks, then. The client is wrong about the clock of the server, or goes
      // by hours that were changed in another browser since it read them, and the bar says that the
      // answers work. The config, which tells the clock, and the settings are read anew, once.
      if (!isStateReread) {
        isStateReread = true;
        void refreshServerState();
      }
      return;
    }

    earlyRetries++;
    wasHeld = true;
    resumeTimeout = window.setTimeout(checkResume, EARLY_RETRY_MS);
    return;
  }

  if (wasHeld && !isHeld && isEnabled) {
    cooldownUntil = undefined;
    void watchNow();
    void work();
    notifyListeners();
  }
  wasHeld = isHeld;
  if (!isHeld) return;

  // The hours open on a minute, and the client counts them as the server does
  const nextMinute = (Math.floor(now / MINUTE_MS) + 1) * MINUTE_MS;
  const moments = [
    ...(getIsPaused() && pausedUntil !== undefined ? [pausedUntil] : []),
    ...(isInHours ? [] : [nextMinute]),
  ];
  const delay = Math.max(Math.min(...moments) - now, 0) + RESUME_MARGIN_MS;
  // A moment further away than a timer can wait for is looked at again on the way to it
  resumeTimeout = window.setTimeout(checkResume, Math.min(delay, RESUME_MAX_DELAY_MS));
}

function getIsInHours(now: number) {
  const schedule = getServerSettings()?.schedule;

  return !schedule || getIsScheduleOpen(schedule, SCHEDULE_TIMEZONE, now);
}

// A sign of life that the server did not get is sent once more in a few seconds, and not left for the next
// minute. After three minutes of silence the server has the bot tell the seller that his client is gone,
// and in a tab the browser slows down two minutes may pass between two signs of life as it is. Once only:
// a server that is down is not asked more often for being down.
function retryWatch() {
  if (isWatchRetried) return;

  isWatchRetried = true;
  clearTimeout(watchRetryTimeout);
  watchRetryTimeout = window.setTimeout(() => {
    watchRetryTimeout = undefined;
    void keepWatching(true);
  }, WATCH_RETRY_MS);
}

async function askWatch(): Promise<CheckResult | undefined> {
  const currentRunId = runId;

  let response;
  try {
    response = await keepWatch(document.visibilityState === 'hidden');
  } catch (err) {
    logGb('Watch failed', err);
    if (currentRunId === runId) retryWatch();
    return { taskCount: 0, error: getErrorText(err) };
  }
  if (currentRunId !== runId) return undefined;
  isWatchRetried = false;

  const { reason, live } = response;
  // The sign of life the end of a pause or the opening of the hours calls for is this very request,
  // when the server has taken it
  if (reason !== 'paused' && reason !== 'schedule') wasHeld = false;
  noteReason(reason, response.paused_until, response.paused_by);
  if (reason === 'spam_check') {
    // No refusal: the server waits for the word of @SpamBot, and keeps the watch meanwhile
    lastEmptyReason = reason;
    // An asking that is under way is the one the server speaks of
    if (!isCheckingSpam) isSpamCheckWanted = true;
    notifyListeners();
    void work();

    return { taskCount: 0, reason };
  }
  if (reason) {
    lastEmptyReason = reason;
    isSweepWanted = false;
    if (getEndsWatch(reason, response.paused_by)) forgetMissed();
    notifyListeners();

    return { taskCount: 0, reason };
  }

  noteMissed(response.missed);
  if (live > 0) isSweepWanted = true;
  notifyListeners();
  void work();

  return { taskCount: live, reason: live ? undefined : 'none' };
}

function noteMissed(next?: GbMissedRequests) {
  // The seller agreed in one watch. Another one has a gap of its own, which he was not asked about.
  if (agreedWatch !== undefined && next?.watch !== agreedWatch) agreedWatch = undefined;

  if (declinedWatch !== undefined) {
    if (next?.watch === declinedWatch) {
      // The server has not heard the seller's no. It is said again, and the seller is not asked twice.
      void sayNo(declinedWatch);
      next = undefined;
    } else {
      declinedWatch = undefined;
    }
  }

  // While the seller's yes is being carried out, what is left of it is no new question
  missed = agreedWatch === undefined ? next : undefined;
}

function forgetMissed() {
  missed = undefined;
  agreedWatch = undefined;
  declinedWatch = undefined;
}

// A refusal ends the watch on the server, and with it the question about what was missed and the seller's
// answer to it. Three do not: the server waits for the word of @SpamBot, from this device or from another
// one, or for the end of a wait Telegram has named, and goes on with the same watch after each. Asked
// right after `noteReason` has taken the answer in.
//
// What a claim is told when there is nothing to give for it (`none`, `not_found`, `missed`) is no refusal.
// A reason this build does not know (`other`) is taken for one: if the watch goes on after all, the next
// sign of life brings the question back, and kept over a watch that has ended it would take the seller's
// yes and do nothing with it.
function getEndsWatch(reason: GbClaimReason, pausedByCause?: GbPauseCause) {
  if (!reason || reason === 'spam_check') return false;
  if (reason === 'none' || reason === 'not_found' || reason === 'missed') return false;

  return !(reason === 'paused' && (pausedByCause === 'flood_wait' || isBotWait));
}

function forgetSpamCheck() {
  isSpamCheckWanted = false;
  isRetryFirst = false;
}

async function sayNo(watch: number) {
  try {
    await dismissMissed(watch);
  } catch (err) {
    // Kept: the next answer of the server that still asks makes the client say it again
    logGb('Missed requests not dismissed', err);
  }
}

function noteMissedAnswer(status: 'answer' | 'decline', { recent }: GbMissedRequests) {
  void addJournalEntry(getGlobal().currentUserId, {
    date: Date.now(),
    type: 'missed',
    status,
    detail: String(recent),
  });
}

// Strictly one answer at a time, with the pause the server asks for between two of them. The server is
// asked for an answer when its turn has come and not before.
async function work() {
  if (isWorking) return;

  isWorking = true;
  try {
    // Without the connection whatever waits goes on waiting, and its return starts the work again
    while (isRunning && getIsOnline()) {
      const job = pickJob();
      if (!job) break;

      const waitMs = getWaitMs();
      if (waitMs > 0) {
        await pause(Math.min(waitMs, WAIT_STEP_MS));
        continue;
      }

      await ask(job);
    }
  } finally {
    isWorking = false;
    planWake();
    notifyListeners();
  }
}

function pickJob(): Job | undefined {
  if (!getCanClaim()) {
    // What the server would refuse is not asked for, and a message that came meanwhile is not kept for later
    const hadMessages = messages.length > 0;
    messages = [];
    isSweepWanted = false;
    // A wait Telegram has named leaves the watch as it was, and what the seller has agreed to with it.
    // So does the wait for another device that is at @SpamBot.
    const isWatchKept = getIsEnabled() && getIsPaused() && (pausedBy === 'flood_wait' || isBotWait);
    if (!isWatchKept) agreedWatch = undefined;
    forgetSpamCheck();
    if (hadMessages) notifyListeners();

    return undefined;
  }

  // Until the server has the word of the bot it gives no answer to anybody
  if (isSpamCheckWanted) return { isSpamCheck: true };
  // The answers Telegram has refused are the test of whether it lets the account write again, and they
  // get too old for an answer while new requests are served
  if (isRetryFirst && isSweepWanted) return {};

  // The oldest go first: what the seller has agreed to gets too old for an answer sooner than anything else
  if (agreedWatch !== undefined) return { missedWatch: agreedWatch };

  // A buyer who asked too long ago is not answered
  messages = messages.filter(({ date }) => !getIsOutdated(date));
  if (!messages.length) isCatchingUp = false;

  const now = performance.now();
  const readyMessages = messages.filter(({ readyAt }) => readyAt === undefined || readyAt <= now);
  const message = isCatchingUp
    ? readyMessages.reduce<WaitingMessage | undefined>((newest, item) => (
      newest && newest.date >= item.date ? newest : item
    ), undefined)
    : readyMessages[0];
  // The messages tell more about their requests than the server does
  if (message) return { message };

  return isSweepWanted ? {} : undefined;
}

// A message that waits to be asked about again has nothing to start the work when its time comes
function planWake() {
  clearTimeout(wakeTimeout);
  wakeTimeout = undefined;
  if (!isRunning || !getIsOnline()) return;

  const readyTimes = messages.map(({ readyAt }) => readyAt).filter((readyAt) => readyAt !== undefined);
  if (!readyTimes.length) return;

  wakeTimeout = window.setTimeout(work, Math.max(Math.min(...readyTimes) - performance.now(), 0));
}

function getWaitMs() {
  const intervalMs = (getServerConfig()?.autoreply.min_interval_seconds || 0) * SECOND_MS;
  const turnAt = lastTaskAt === undefined ? 0 : lastTaskAt + intervalMs;
  const holdMs = Math.max(turnAt, holdUntil ?? 0) - performance.now();
  // What Telegram has asked to wait
  const floodMs = floodWaitUntil === undefined ? 0 : floodWaitUntil - getServerNow();

  return Math.max(holdMs, floodMs);
}

function hold(ms: number) {
  holdUntil = Math.max(holdUntil ?? 0, performance.now() + ms);
}

async function ask({ message, missedWatch, isSpamCheck }: Job) {
  if (isSpamCheck) {
    await checkSpam();
    return;
  }

  const currentRunId = runId;

  let request: GbClaimRequest = {};
  if (message) {
    messages = messages.filter((item) => item !== message);
    notifyListeners();
    request = message.request;
  } else if (missedWatch !== undefined) {
    request = { missed_watch: missedWatch };
  }

  let response;
  try {
    response = await claimAutoreply(request);
  } catch (err) {
    logGb('Claim failed', err);
    if (currentRunId !== runId) return;

    // The request of the message, if it waits, is among those the server counts at the next sign of life
    isSweepWanted = false;
    hold(FAILURE_HOLD_MS);
    return;
  }

  const { tasks, reason } = response;
  if (currentRunId !== runId) {
    tasks.forEach((task) => leaveTask(task, 'skipped: stopped'));
    return;
  }

  noteReason(reason, response.paused_until, response.paused_by);

  if (tasks.length) {
    lastEmptyReason = undefined;
    const { date: claimedAt, tick: claimedTick } = getMoment();
    // A server that keeps a watch gives one answer. An older one gives all it has for the message.
    for (let i = 0; i < tasks.length; i++) {
      const taken = {
        task: tasks[i], hint: message?.hint || {}, claimedAt, claimedTick,
      };
      const isLimited = await answer(taken, currentRunId);
      if (isLimited) {
        // Only a server that pauses the answers at the first refusal gives several at once
        tasks.slice(i + 1).forEach((task) => leaveTask(task, 'skipped: spam_limited'));
        break;
      }
    }
    return;
  }

  lastEmptyReason = reason;
  if (reason === 'spam_check') {
    // The server keeps the watch while the bot is asked, so the request that was asked about waits with
    // it like any other of this watch, and what the seller has agreed to stays agreed
    isSpamCheckWanted = true;
    notifyListeners();
    return;
  }
  // A pause or a switch that the server tells of in its answer to a claim has ended the watch like one
  // it tells of at a sign of life. The question about what was missed goes with it: left on the screen,
  // it took the seller's yes, wrote it into the journal and answered nobody.
  if (getEndsWatch(reason, response.paused_by)) forgetMissed();
  if (message) {
    if (reason === 'not_found' && !message.isAskedAgain) {
      // Asked once more, and meanwhile the others are not held
      messages.push({ ...message, isAskedAgain: true, readyAt: performance.now() + NOT_FOUND_RETRY_DELAY_MS });
    } else if (reason === 'missed') {
      // The request came while nobody was answering, and so did those of every earlier message.
      // The seller is asked about them all at once.
      messages = messages.filter(({ date }) => date > message.date);
      isCatchingUp = true;
      void keepWatching();
    }
  } else if (missedWatch !== undefined) {
    // Nothing of what the seller has agreed to is left. A wait that leaves the watch as it was says no
    // such thing: what he agreed to is taken when it is over.
    const isWaitInWatch = reason === 'paused' && !getEndsWatch(reason, response.paused_by);
    if (agreedWatch === missedWatch && !isWaitInWatch) agreedWatch = undefined;
    // Another watch has begun since. What its gap has added the seller was not asked about.
    if (reason === 'missed') void keepWatching(true);
  } else {
    isSweepWanted = false;
    isRetryFirst = false;
  }
  notifyListeners();
}

// Telegram has refused several answers in a row, and the server waits to hear what @SpamBot says about the
// account. The bot is asked as the seller would ask it, and the server decides what follows: a pause until
// the time the bot has named, or, for an account with Telegram Premium, the refused answers once more.
async function checkSpam() {
  const currentRunId = runId;
  isSpamCheckWanted = false;
  isCheckingSpam = true;

  try {
    let current = spamReport && getElapsed(spamReport.askedAt) < SPAM_REPORT_KEEP_MS ? spamReport : undefined;
    if (!current) {
      current = await askAboutSpam();
      if (currentRunId !== runId) return;

      spamReport = current;
      noteSpamCheck(current.report);
    }

    let response;
    try {
      response = await reportSpamCheck(current.report);
    } catch (err) {
      logGb('Spam check not reported', err);
      if (currentRunId !== runId) return;

      // The server goes on waiting and says so to the next request, which is when it is told again
      hold(FAILURE_HOLD_MS);
      return;
    }
    if (currentRunId !== runId) return;

    spamReport = undefined;
    if (current.replyId !== undefined) noteSpamAnswerTold(current.replyId);
    if (!response) {
      // The server waits for no such word: another device has told it, or it has stopped waiting. What
      // it has decided, the next request finds out.
      hold(FAILURE_HOLD_MS);
      return;
    }

    const { reason, retry } = response;
    noteReason(reason, response.paused_until, response.paused_by);
    lastEmptyReason = reason || undefined;
    if (reason) {
      isSweepWanted = false;
      // With a pause the server has ended the watch
      if (getEndsWatch(reason, response.paused_by)) forgetMissed();
    } else {
      // What came while the bot was asked waits on the server, and so do the answers it has given back
      isSweepWanted = true;
      isRetryFirst = retry > 0;
      if (retry > 0) noteSpamRetry(retry);
    }
    notifyListeners();
  } finally {
    isCheckingSpam = false;
  }
}

async function askAboutSpam(): Promise<SpamReport> {
  const word = await askSpamBot();
  const premium = getHasPremium();
  const askedAt = Date.now();

  if (word.status === 'failed') return { report: { status: 'failed', premium, detail: word.detail }, askedAt };

  return {
    report: {
      status: word.status,
      ...(word.status === 'limited' && { limited_until: new Date(word.limitedUntil).toISOString() }),
      premium,
      detail: word.text,
    },
    replyId: word.replyId,
    askedAt,
  };
}

// The seller did not write to the bot himself, so the journal tells that it was done and what the bot said
function noteSpamCheck({ status, limited_until: limitedUntil, detail }: GbSpamCheckReport) {
  void addJournalEntry(getGlobal().currentUserId, {
    date: Date.now(),
    type: 'spamCheck',
    status,
    until: limitedUntil ? Date.parse(limitedUntil) : undefined,
    detail,
  });
}

function noteSpamRetry(count: number) {
  void addJournalEntry(getGlobal().currentUserId, {
    date: Date.now(),
    type: 'spamCheck',
    status: 'retry',
    detail: String(count),
  });
}

// `true` when Telegram has limited the account, and nothing more is to be written
async function answer(item: TakenTask, claimRunId: number) {
  const { task } = item;

  // An answer that came with others waits for its turn as well
  for (let waitMs = getWaitMs(); waitMs > 0 && claimRunId === runId; waitMs = getWaitMs()) {
    await pause(Math.min(waitMs, WAIT_STEP_MS));
  }

  if (claimRunId !== runId) {
    leaveTask(task, 'skipped: stopped');
    return false;
  }
  if (getIsStale(item)) {
    // The buyer asked too long ago for an answer to be of use
    finishTask(task, { status: 'failed', detail: 'skipped: stale' });
    return false;
  }

  await completeHint(item);
  const outcome = await runTask(item, claimRunId);
  if (!outcome) return false;

  lastTaskAt = performance.now();
  // A limit on one way of the search comes without a time and holds nothing back. A time Telegram has
  // named holds every answer of the account: nothing is asked for until it is over, and the page says so.
  const waitSeconds = outcome.status === 'flood_wait' && outcome.waitSeconds ? outcome.waitSeconds : undefined;
  if (waitSeconds) {
    floodWaitUntil = Math.max(floodWaitUntil ?? 0, getServerNow() + waitSeconds * SECOND_MS);
    notifyListeners();
  }

  const reported = finishTask(task, outcome, waitSeconds);
  // Only an answer that has gone whole is marked, and its mark holds neither the report nor the next answer
  if (outcome.status === 'sent') noteAnswered(task, item.hint, item.claimedAt);

  if (outcome.status === 'spam_limited') {
    // Telegram would not let this buyer be written to, which says little about the next one: what waits
    // goes on waiting. It is the server that counts such refusals in a row and puts the answers on pause,
    // so it is asked for nothing until it can have heard of this one.
    hold(FAILURE_HOLD_MS);
    return true;
  }
  if (waitSeconds) {
    // A server that takes the wait for a pause of its own says so to the sign of life that follows the
    // report, and has the bot tell the seller: the page then names the end the server keeps
    void reported.then(() => {
      if (claimRunId === runId) void watchNow();
    });
  }

  return false;
}

function getIsStale({ claimedAt, claimedTick }: TakenTask) {
  return getElapsedSince({ date: claimedAt, tick: claimedTick }) > getMaxAgeSeconds() * SECOND_MS;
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
async function completeHint(item: TakenTask) {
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

// Empty when the answer is not this client's to write any more, and nothing is to be reported
async function runTask(
  { task, hint }: TakenTask, claimRunId: number,
): Promise<(TaskOutcome & { peerId?: string }) | undefined> {
  try {
    const search = await findBuyer(task, hint);
    // The service has stopped here while the buyer was looked for, as when another tab has taken it
    // over, and a stop ends the search with nothing found. That is no word about the buyer: reported,
    // it would close a request that whoever answers now can still take.
    if (claimRunId !== runId) {
      leaveTask(task, 'skipped: stopped');
      return undefined;
    }
    if (!search) return { status: 'buyer_not_found' };
    if (!('buyer' in search)) return search;

    const { user, chat } = search.buyer;
    const peerId = user.id;
    if (peerId === getGlobal().currentUserId) return { status: 'buyer_not_found', detail: 'self', peerId };
    // The message would be sent for stars, and this client never pays
    if (user.paidMessagesStars) return { status: 'buyer_refused', detail: 'paid_messages', peerId };

    const parts = splitText(task.text);
    if (!parts.length) return { status: 'failed', detail: 'empty_text', peerId };

    // By the clock that goes on while the computer sleeps as well, which is when an answer gets late
    const startedAt = getMoment();
    const start = await confirmStart(task, claimRunId, peerId);
    if (start === 'repeat') noteRepeat(task, peerId);
    if (start !== 'begun') return undefined;
    // The server has heard, and too late: it may have given the answer to another device by now
    if (getIsLate(startedAt)) return { status: 'failed', detail: LATE_DETAIL, peerId };

    // The answer goes out behind the screen: the chat the seller has open stays open, and the client marks
    // nothing as read (Telegram itself counts the dialog as read up to a message the account sends there).
    // Where it went shows in the chat list, the folder and the journal.
    let partStartedAt = startedAt;
    for (let i = 0; i < parts.length; i++) {
      // The rest of a long text is not written after a sleep either. The label tells the server that
      // the parts before this one are with the buyer.
      if (i > 0 && getElapsedSince(partStartedAt) > PART_LEASE_MS) {
        return { status: 'failed', detail: `part ${i + 1}/${parts.length}: ${LATE_DETAIL}`, peerId };
      }

      partStartedAt = getMoment();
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

function getIsLate(startedAt: Moment) {
  return getElapsedSince(startedAt) > START_LEASE_MS;
}

// The last step before the buyer is written to. The server is told "I am writing this answer now", and
// to whom: until then it may give the answer to another device, as it does when this one took it and
// fell asleep, and after that it gives it to nobody. Anything but `begun` means the answer is not to be
// written here.
async function confirmStart(task: GbAutoreplyTask, claimRunId: number, peerId: string): Promise<GbStartOutcome> {
  if (claimRunId !== runId) {
    leaveTask(task, 'skipped: stopped');
    return 'left';
  }
  if (!getIsOnline()) {
    leaveTask(task, 'skipped: offline');
    return 'left';
  }
  // A server that keeps no watch gave the answer for good
  if (task.attempt === undefined) return 'begun';

  for (let i = 1; ; i++) {
    try {
      const outcome = await startAutoreply(task.notification_id, task.attempt, peerId);
      if (outcome !== 'begun') logGb('Task is not to be written', task.notification_id, outcome);

      return outcome;
    } catch (err) {
      logGb('Start failed', task.notification_id, err);
      if (i >= START_TRIES) {
        // Whether the server has heard is not known, so the buyer is not written to. An answer the server
        // has not marked as begun it gives again once the time it is held for runs out.
        hold(FAILURE_HOLD_MS);
        return 'left';
      }

      await pause(START_RETRY_DELAY_MS);
    }
  }
}

// The buyer has had the seller's one text not long enough ago. The server has closed the answer itself,
// so there is nothing to report: the journal alone tells the seller why this request got no answer.
function noteRepeat(task: GbAutoreplyTask, peerId: string) {
  void addJournalEntry(getGlobal().currentUserId, {
    date: Date.now(),
    type: 'autoreply',
    status: 'repeat',
    notificationId: task.notification_id,
    peerId,
  });
}

// An answer that was taken and will not be written here. A server that keeps a watch gives it to whoever
// asks next once the time it is held for runs out, and a report would close it for good. An older server
// gave it for good, and has to be told how it ended.
function leaveTask(task: GbAutoreplyTask, detail: string) {
  if (task.attempt !== undefined) {
    logGb('Task left', task.notification_id, detail);
    return;
  }

  finishTask(task, { status: 'failed', detail });
}

// `waitSeconds` is how long this client holds its answers because Telegram has said so. Answers with the
// moment the report has been sent, or kept to be sent later.
function finishTask(
  task: GbAutoreplyTask, { status, detail, peerId }: TaskOutcome & { peerId?: string }, waitSeconds?: number,
) {
  logGb('Task finished', task.notification_id, status, detail);

  const reported = reportResult({
    notification_id: task.notification_id,
    status,
    detail,
    ...(task.attempt !== undefined && { attempt: task.attempt }),
    ...(waitSeconds && { wait_seconds: waitSeconds }),
  });
  void addJournalEntry(getGlobal().currentUserId, {
    date: Date.now(),
    type: 'autoreply',
    status,
    notificationId: task.notification_id,
    peerId,
    detail,
  });

  return reported;
}

// What an answer of the server says about the answers to come
function noteReason(reason: GbClaimReason, pausedUntilText?: string, pausedByCause?: GbPauseCause) {
  // The server has let the request through, so whatever it refused before is over
  cooldownUntil = undefined;
  isBotWait = false;
  if (reason !== 'paused') {
    pausedUntil = undefined;
    pausedBy = undefined;
  }

  if (reason === 'disabled' || reason === 'server_disabled' || reason === 'denied' || reason === 'schedule') {
    cooldownUntil = performance.now() + CLAIM_COOLDOWN_MS;
    // The answers were switched off somewhere else since the settings were read: by the button under a
    // message of the bot, in another browser, or by the server. The settings are read again now, so the
    // bar does not go on saying that the answers work.
    if (reason !== 'schedule' && getIsEnabled()) void refreshServerState();
  } else if (reason === 'other') {
    // A refusal of a server newer than this build. Whatever it is for, it will not be over in a moment
    cooldownUntil = performance.now() + CLAIM_COOLDOWN_MS;
  } else if (reason === 'paused') {
    const until = pausedUntilText ? Date.parse(pausedUntilText) : NaN;
    pausedUntil = Number.isNaN(until) ? undefined : until;
    pausedBy = pausedUntil ? pausedByCause : undefined;
    isBotWait = pausedUntil !== undefined && !pausedBy && pausedUntil - getServerNow() <= BOT_WAIT_MS;
    if (!pausedUntil) cooldownUntil = performance.now() + CLAIM_COOLDOWN_MS;
  }

  // What the server holds the answers back for is over by this client's reckoning of its clock
  const isRefusedEarly = (reason === 'paused' && pausedUntil !== undefined && !getIsPaused())
    || (reason === 'schedule' && getIsInHours(getServerNow()));
  if (!isRefusedEarly) {
    earlyRetries = 0;
    isStateReread = false;
  }

  // The end of the pause, or of the hours the server has just named, is the next thing to wait for
  checkResume(isRefusedEarly);
}

function getIsEnabled() {
  return Boolean(getServerConfig()?.autoreply.enabled && getServerSettings()?.autoreply_enabled);
}

// A server that keeps no watch cannot tell what came while nobody was answering, so it is asked only about
// the messages of the bot that reach this tab
function getKeepsWatch() {
  return (getServerConfig()?.autoreply.protocol ?? 0) >= WATCH_PROTOCOL;
}

// Whether the client could write an answer now, as far as it knows
function getMayAnswer() {
  const { currentUserId } = getGlobal();

  return getIsEnabled() && Boolean(currentUserId && getJwt(currentUserId)) && !getIsPaused();
}

function getCanClaim() {
  if (!getMayAnswer()) return false;

  return cooldownUntil === undefined || performance.now() >= cooldownUntil;
}

// The end of a pause is told by the server, so it is waited for by the clock of the server
function getIsPaused() {
  return pausedUntil !== undefined && getServerNow() < pausedUntil;
}

function getIsWaiting() {
  return floodWaitUntil !== undefined && getServerNow() < floodWaitUntil;
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}
