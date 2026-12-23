import { getGlobal, setGlobal } from '../global';

import type { ApiMessage, ApiReaction, ApiReactionEmoji } from '../api/types';
import type { GlobalState } from '../global/types';
import type { BuyerHint } from './resolve';
import type { GbAutoreplyTask } from './types';
import { MAIN_THREAD_ID } from '../api/types';

import { getUserReactions, isSameReaction } from '../global/helpers';
import { addMessageReaction } from '../global/reducers/reactions';
import {
  selectChat, selectChatMessage, selectChatMessages, selectMaxUserReactions,
} from '../global/selectors';
import { callApi } from '../api/gramjs';
import { parseBotMessage } from './botMessage';
import { selectIsGbBot } from './bots';
import { getElapsed } from './elapsed';
import { getErrorText } from './errors';
import { normalizeText } from './text';

// One of the reactions any account may put, so that the mark needs no Telegram Premium
const MARK_EMOTICON = '\u270D';
const VARIATION_SELECTOR_RE = /\uFE0F/g;
const TELEGRAM_HOSTS = new Set(['t.me', 'www.t.me', 'telegram.me', 'telegram.dog']);
const SCHEME_RE = /^[a-z][a-z\d+.-]*:\/\//i;
const EDGE_SLASHES_RE = /^\/+|\/+$/g;
const CHAT_ID_PREFIX = 'c/';
const NOT_MODIFIED_ERROR = 'MESSAGE_NOT_MODIFIED';
// A task is minutes old at most, so the notification it came from is among the latest messages of the bot
const STATE_SEARCH_LIMIT = 200;
// As many as Telegram gives in one request
const HISTORY_LIMIT = 100;
// The answers that go one after another share a history read this lately
const HISTORY_FRESH_MS = 60000;

type MarkTask = Pick<GbAutoreplyTask, 'author_link' | 'message_link' | 'source_text'>;
type BotMessage = Pick<ApiMessage, 'id' | 'content' | 'inlineButtons'>;

export type AnswerMarkResult = {
  // `kept`: the mark was already there
  status: 'set' | 'kept' | 'noMessage';
} | {
  status: 'failed';
  // Raw Telegram error text
  error: string;
};

// Which outcome of several notifications is told
const MARK_WEIGHTS: Record<AnswerMarkResult['status'], number> = {
  noMessage: 0,
  kept: 1,
  set: 2,
  failed: 3,
};

type History = {
  // Device clock in milliseconds
  fetchedAt: number;
  messages: ApiMessage[];
};

// The latest messages of a bot as Telegram gave them, by the account and the chat
const histories = new Map<string, History>();

// The same form the server compares links in (`telegramLinkKey` of `notification_api`): no scheme, one name
// for every domain of Telegram, no `c/` before a chat id, no draft, lower case. Empty for anything else.
export function getLinkKey(link: string) {
  const trimmed = link.trim();
  if (!trimmed) return '';

  let url: URL;
  try {
    url = new URL(SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch (err) {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';

  const hostname = url.hostname.toLowerCase();
  const host = TELEGRAM_HOSTS.has(hostname) ? 't.me' : hostname;

  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch (err) {
    // A broken escape stays as it is written
  }
  path = path.replace(EDGE_SLASHES_RE, '').toLowerCase();
  if (path.startsWith(CHAT_ID_PREFIX)) path = path.slice(CHAT_ID_PREFIX.length);

  return host && path ? `${host}/${path}` : '';
}

// The key of a link that names a message (`<chat>/<message>`), empty for a link to a person
export function getMessageLinkKey(link: string) {
  const key = getLinkKey(link);

  return key.split('/').length > 2 ? key : '';
}

// Whether this message of the bot is the notification the task was made from.
// The claim alone does not say it: when the server has not stored the notification of a message yet,
// or the seller asks for everything at once, it hands out another waiting request of the same author.
export function getIsTaskOfMessage(task: MarkTask, message: BotMessage) {
  const keys = new Set(parseBotMessage(message).links.map(getLinkKey));

  const messageKey = getMessageLinkKey(task.message_link);
  // Every request has a link of its own, and the notification carries it
  if (messageKey) return keys.has(messageKey);

  // Without it the author is all the links tell, and one author can have several requests waiting.
  // The text of the request, which the notification shows, tells them apart.
  const authorKey = getLinkKey(task.author_link);
  const sourceText = normalizeText(task.source_text);
  if (!authorKey || !keys.has(authorKey) || !sourceText) return false;

  return normalizeText(message.content.text?.text || '').includes(sourceText);
}

// Puts the mark of an answered request on the notifications of the bot about it, on the seller's behalf:
// a reaction shows in every Telegram client of the seller. Called only after the whole answer has gone.
// One request can have several notifications, as when two searches of the seller have found the same
// message of a buyer: the buyer is answered once, and each of them tells of a request that has its answer.
// Never throws: the answer is sent and reported whatever becomes of its mark.
export async function markAnswered(task: MarkTask, hint: BuyerHint, claimedAt: number): Promise<AnswerMarkResult> {
  let messages;
  try {
    messages = await findNotifications(task, hint, claimedAt);
  } catch (err) {
    return { status: 'failed', error: getErrorText(err) };
  }
  if (!messages.length) return { status: 'noMessage' };

  // A mark that could not be put is what the caller has to know about first, then one that was put
  let result: AnswerMarkResult | undefined;
  for (const message of messages) {
    const next = await markMessage(message);
    if (!result || MARK_WEIGHTS[next.status] > MARK_WEIGHTS[result.status]) result = next;
  }

  return result!;
}

// The same for one notification, which is known to be about a request that has its answer
export async function markMessage(message: ApiMessage): Promise<AnswerMarkResult> {
  try {
    let global = getGlobal();
    const chat = selectChat(global, message.chatId);
    if (!chat) return { status: 'noMessage' };

    const mark = selectMark(global);
    // The message as the app has it now: it may have got a reaction since it was found
    const known = selectChatMessage(global, message.chatId, message.id) || message;
    const ownReactions = getUserReactions(known).filter((reaction): reaction is ApiReaction => (
      reaction.type !== 'paid'
    ));
    // Sending it again would change nothing, and the regular action of the client would even take it off
    if (ownReactions.some((reaction) => isSameReaction(reaction, mark))) return { status: 'kept' };

    // Telegram takes the whole set of the account's reactions at once. What the seller has put stays
    // as far as the limit of the account lets it, the way a reaction added by hand pushes out the oldest.
    const limit = Math.max(selectMaxUserReactions(global), 1);
    const reactions = [...ownReactions, mark].slice(-limit);

    const isTaken = await callApi('sendReaction', { chat, messageId: message.id, reactions });
    // A request that never left comes back empty instead of failing
    if (!isTaken) return { status: 'failed', error: 'NOT_SENT' };

    // Telegram answers with the new reactions of the message. Until that answer is applied, and for
    // the case it brings none, the mark is drawn here, only now that Telegram has taken it.
    global = getGlobal();
    const current = selectChatMessage(global, message.chatId, message.id);
    if (current && !getUserReactions(current).some((reaction) => isSameReaction(reaction, mark))) {
      global = addMessageReaction(global, current, reactions);
      setGlobal(global);
    }

    return { status: 'set' };
  } catch (err) {
    const error = getErrorText(err);
    // Telegram's way of saying that the message bears these reactions already
    if (error.includes(NOT_MODIFIED_ERROR)) return { status: 'kept' };

    return { status: 'failed', error };
  }
}

// The notification of the bot a task was made from. `claimedAt` is the device clock at the claim of the task.
export async function findNotification(task: MarkTask, hint: BuyerHint, claimedAt: number) {
  return (await findNotifications(task, hint, claimedAt))[0];
}

// All of them: the one the claim came from first, then the newest
export async function findNotifications(
  task: MarkTask, { botChatId, botMessageId }: BuyerHint, claimedAt: number,
) {
  const global = getGlobal();
  const found = new Map<string, ApiMessage>();
  const add = (message: ApiMessage) => {
    const key = `${message.chatId}:${message.id}`;
    if (!found.has(key)) found.set(key, message);
  };

  // The message the claim came from, which is the notification of the task in all but rare cases
  const claimMessage = botChatId && botMessageId ? selectChatMessage(global, botChatId, botMessageId) : undefined;
  if (claimMessage && getIsTaskOfMessage(task, claimMessage)) add(claimMessage);

  // A request without a link of its own is told from its author's other requests by the text alone, and two
  // of them can read the same. So it is marked on the message it was claimed by, or not at all.
  if (!getMessageLinkKey(task.message_link)) return [...found.values()];

  const chatIds = selectBotChatIds(global, botChatId);

  for (const chatId of chatIds) {
    filterOfTask(selectLatestMessages(global, chatId), task).forEach(add);
  }
  if (found.size) return [...found.values()];

  // A notification that came while the client was closed is not in the state. The first bot that has it
  // ends the search: every further chat is a request to Telegram.
  for (const chatId of chatIds) {
    filterOfTask(await fetchHistory(chatId, claimedAt), task).forEach(add);
    if (found.size) break;
  }

  return [...found.values()];
}

function filterOfTask(messages: ApiMessage[], task: MarkTask) {
  return messages.filter((message) => !message.isOutgoing && getIsTaskOfMessage(task, message));
}

// The chat the claim came from goes first
function selectBotChatIds(global: GlobalState, claimChatId?: string) {
  const otherChatIds = Object.keys(global.chats.byId).filter((chatId) => (
    chatId !== claimChatId && selectIsGbBot(global, chatId)
  ));

  return claimChatId ? [claimChatId, ...otherChatIds] : otherChatIds;
}

// The newest first
function selectLatestMessages(global: GlobalState, chatId: string) {
  const byId = selectChatMessages(global, chatId);
  if (!byId) return [];

  return Object.values(byId).sort((first, second) => second.id - first.id).slice(0, STATE_SEARCH_LIMIT);
}

async function fetchHistory(chatId: string, claimedAt: number) {
  const global = getGlobal();
  const key = `${global.currentUserId}:${chatId}`;

  // A notification is older than the claim of its task, so a history read after the claim has it. One
  // read a moment before has it too, unless the notification has come since, and then it is in the state.
  const known = histories.get(key);
  // A read "from the future" was made before the clock of the device was set back. How it stands to the
  // claim cannot be told any more, and trusting it would leave the answers without marks for as long as
  // the clock was moved by: the history is read again.
  const sinceRead = known ? getElapsed(known.fetchedAt) : Infinity;
  if (known && Number.isFinite(sinceRead) && (known.fetchedAt >= claimedAt || sinceRead < HISTORY_FRESH_MS)) {
    return known.messages;
  }

  const chat = selectChat(global, chatId);
  if (!chat) return [];

  const fetchedAt = Date.now();
  const result = await callApi('fetchMessages', { chat, threadId: MAIN_THREAD_ID, limit: HISTORY_LIMIT });
  if (!result) return [];

  histories.set(key, { fetchedAt, messages: result.messages });

  return result.messages;
}

// Telegram names its reactions by exact strings, and the same sign can be spelled with a variation
// selector. The spelling of the list Telegram has sent is the one it accepts.
function selectMark(global: GlobalState): ApiReactionEmoji {
  const known = global.reactions.availableReactions?.find(({ reaction }) => (
    reaction.emoticon.replace(VARIATION_SELECTOR_RE, '') === MARK_EMOTICON
  ));

  return known ? known.reaction : { type: 'emoji', emoticon: MARK_EMOTICON };
}

export function resetAnswerMarks() {
  histories.clear();
}
