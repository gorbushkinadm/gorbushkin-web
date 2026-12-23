import { getGlobal } from '../global';

import type { ApiMessage } from '../api/types';
import type { BuyerHint } from './resolve';
import type { GbAutoreplyTask } from './types';

import {
  type AnswerMarkResult, getMessageLinkKey, markAnswered, markMessage,
} from './answerMark';
import { parseBotMessage } from './botMessage';
import { addJournalEntry } from './journal';
import { logGb } from './log';
import { type GbAnsweredRequest, getAnsweredRequests, setAnsweredRequests } from './storage';

// Which notifications of the bot bear the mark of an answered request.
//
// The mark says "this request has got an automatic answer", so it is put for an answer that has gone
// whole and for nothing else: `noteAnswered` is the only way into the list below, and it is called after
// the last part of an answer was taken by Telegram.
//
// And a request that was answered is not to stay without it. The reaction may not get through at once.
// The notification may come after the answer, as when the server was asked without a message of the bot,
// and one request can have several notifications. So the answered requests are remembered for a while,
// in the browser, where a reload does not lose them: a mark that was not put is tried again, and a
// notification that arrives later gets it on arrival.

const MINUTE_MS = 60000;
// How long an answered request is remembered. Its notifications come within seconds of the request, and
// the request is minutes old at most when it is answered.
const KEEP_MS = 30 * MINUTE_MS;
const KEEP_LIMIT = 200;
// How long a mark that could not be put is tried again before the journal is told
const TRY_MS = 5 * MINUTE_MS;
// A refusal of Telegram is spelled in capitals and would be repeated word for word, unless it is a request
// to wait. Anything else is a request that did not get through: a lost connection, a timeout.
const REFUSAL_RE = /^[A-Z][A-Z0-9_]*$/;
const WAIT_RE = /^(FLOOD_(PREMIUM_)?WAIT|NOT_SENT$)/;

let userId: string | undefined;
let requests: GbAnsweredRequest[] = [];
// By the key of the link to the message of the buyer
let notificationIdsByKey = new Map<string, number>();
let isRetrying = false;
const marking = new Set<number>();

export function startMarks() {
  userId = getGlobal().currentUserId;
  setRequests(userId ? getAnsweredRequests(userId) : []);
  retryMarks();
}

// The list stays in the browser for the next start
export function stopMarks() {
  userId = undefined;
  requests = [];
  notificationIdsByKey = new Map();
}

// The whole answer to the request has gone. `claimedAt` is the device clock at the claim of its task.
export function noteAnswered(task: GbAutoreplyTask, hint: BuyerHint, claimedAt: number) {
  const request: GbAnsweredRequest = {
    notificationId: task.notification_id,
    authorLink: task.author_link,
    messageLink: task.message_link,
    // A request with a link of its own is known by the link alone
    sourceText: getMessageLinkKey(task.message_link) ? undefined : task.source_text,
    botChatId: hint.botChatId,
    botMessageId: hint.botMessageId,
    claimedAt,
    answeredAt: Date.now(),
  };

  if (!userId) {
    // The service has stopped while the answer was going. The mark is put when it starts again.
    const { currentUserId } = getGlobal();
    if (currentUserId) setAnsweredRequests(currentUserId, [...getAnsweredRequests(currentUserId), request]);
    return;
  }

  setRequests([...requests.filter(({ notificationId }) => notificationId !== request.notificationId), request]);

  void mark(request.notificationId);
}

// Fed with every new message of the bot. `true` when it is a notification of a request that has its answer,
// which is then marked: a second notification of the request, or one that comes after the answer.
export function handleMarkMessage(message: ApiMessage) {
  if (!notificationIdsByKey.size) return false;

  const notificationId = parseBotMessage(message).links
    .map((link) => notificationIdsByKey.get(getMessageLinkKey(link)))
    .find((id) => id !== undefined);
  if (notificationId === undefined) return false;

  void markArrived(notificationId, message);

  return true;
}

// Called every minute and when the service starts
export function retryMarks() {
  void retry();
}

// One after another: the marks that wait share what is read from Telegram for the first of them
async function retry() {
  if (isRetrying) return;

  isRetrying = true;
  try {
    const currentUserId = userId;
    setRequests(requests);

    const waitingIds = requests
      .filter(({ isMarked, isGivenUp }) => !isMarked && !isGivenUp)
      .map(({ notificationId }) => notificationId);
    for (const notificationId of waitingIds) {
      if (userId !== currentUserId) return;

      await mark(notificationId);
    }
  } finally {
    isRetrying = false;
  }
}

async function mark(notificationId: number) {
  const request = requests.find((item) => item.notificationId === notificationId);
  if (!request || marking.has(notificationId)) return;

  const currentUserId = userId;
  marking.add(notificationId);
  let result;
  try {
    result = await markAnswered({
      author_link: request.authorLink,
      message_link: request.messageLink,
      source_text: request.sourceText || '',
    }, { botChatId: request.botChatId, botMessageId: request.botMessageId }, request.claimedAt);
  } finally {
    marking.delete(notificationId);
  }
  // The service has stopped meanwhile. The browser keeps the request for the next start.
  if (userId !== currentUserId) return;

  logGb('Answer mark', notificationId, result.status);
  settle(notificationId, result);
}

async function markArrived(notificationId: number, message: ApiMessage) {
  const currentUserId = userId;
  const result = await markMessage(message);
  if (userId !== currentUserId) return;

  logGb('Answer mark of a late notification', notificationId, result.status);
  if (result.status === 'set' || result.status === 'kept') {
    update(notificationId, { isMarked: true });
  } else if (result.status === 'failed' && getIsPassing(result.error)) {
    // The request is looked at again, with all its notifications, while it is still tried
    update(notificationId, { isMarked: false });
  }
}

function settle(notificationId: number, result: AnswerMarkResult) {
  const request = requests.find((item) => item.notificationId === notificationId);
  if (!request) return;

  if (result.status === 'set' || result.status === 'kept') {
    update(notificationId, { isMarked: true });
    return;
  }
  if (request.isGivenUp) return;

  const isInTime = Date.now() - request.answeredAt < TRY_MS;
  const isWorthTrying = result.status === 'failed'
    ? getIsPassing(result.error)
    // A request without a link of its own is marked on the message it was claimed by, or not at all
    : Boolean(getMessageLinkKey(request.messageLink));
  if (isInTime && isWorthTrying) return;

  // The answer itself is not in question. A notification that comes later gets the mark all the same.
  update(notificationId, { isGivenUp: true });
  void addJournalEntry(userId, {
    date: Date.now(),
    type: 'mark',
    status: result.status,
    notificationId,
    detail: result.status === 'failed' ? result.error : undefined,
  });
}

function getIsPassing(error: string) {
  return WAIT_RE.test(error) || !REFUSAL_RE.test(error);
}

function update(notificationId: number, change: Partial<GbAnsweredRequest>) {
  setRequests(requests.map((request) => (
    request.notificationId === notificationId ? { ...request, ...change } : request
  )));
}

function setRequests(nextRequests: GbAnsweredRequest[]) {
  const now = Date.now();
  requests = nextRequests
    // An answer "from the future" was noted before the clock of the device was set back. It is counted
    // from now: as it stood, its mark would be tried and the request kept for as long as the clock was
    // moved by, hours when the clock had been hours ahead.
    .map((request) => (request.answeredAt > now ? { ...request, answeredAt: now } : request))
    .filter(({ answeredAt }) => now - answeredAt <= KEEP_MS)
    .slice(-KEEP_LIMIT);

  notificationIdsByKey = new Map();
  requests.forEach(({ messageLink, notificationId }) => {
    const key = getMessageLinkKey(messageLink);
    if (key) notificationIdsByKey.set(key, notificationId);
  });

  if (userId) setAnsweredRequests(userId, requests);
}
