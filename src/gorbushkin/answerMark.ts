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
import { getErrorText } from './errors';
import { normalizeText } from './text';

// One of the reactions any account may put, so that the mark needs no Telegram Premium
const MARK_EMOTICON = '\u270D';
const VARIATION_SELECTOR_RE = /\uFE0F/g;
const TELEGRAM_HOSTS = new Set(['t.me', 'www.t.me', 'telegram.me', 'telegram.dog']);
const SCHEME_RE = /^[a-z][a-z\d+.-]*:\/\//i;
const EDGE_SLASHES_RE = /^\/+|\/+$/g;
const CHAT_ID_PREFIX = 'c/';
// A task is minutes old at most, so the notification it came from is among the latest messages of the bot
const STATE_SEARCH_LIMIT = 200;
// As many as Telegram gives in one request
const HISTORY_LIMIT = 100;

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

// Puts the mark of an answered request on the notification of the bot the answer was made for, on the
// seller's behalf: a reaction shows in every Telegram client of the seller. Called only after the whole
// answer has gone. Never throws: the answer is sent and reported whatever becomes of its mark.
export async function markAnswered(task: MarkTask, hint: BuyerHint, claimedAt: number): Promise<AnswerMarkResult> {
  try {
    const message = await findNotification(task, hint, claimedAt);
    if (!message) return { status: 'noMessage' };

    let global = getGlobal();
    const chat = selectChat(global, message.chatId);
    if (!chat) return { status: 'noMessage' };

    const mark = selectMark(global);
    const ownReactions = getUserReactions(message).filter((reaction): reaction is ApiReaction => (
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
    return { status: 'failed', error: getErrorText(err) };
  }
}

// The notification of the bot a task was made from. `claimedAt` is the device clock at the claim of the task.
export async function findNotification(
  task: MarkTask, { botChatId, botMessageId }: BuyerHint, claimedAt: number,
) {
  const global = getGlobal();

  // The message the claim came from, which is the notification of the task in all but rare cases
  const claimMessage = botChatId && botMessageId ? selectChatMessage(global, botChatId, botMessageId) : undefined;
  if (claimMessage && getIsTaskOfMessage(task, claimMessage)) return claimMessage;

  // A request without a link of its own is told from its author's other requests by the text alone, and two
  // of them can read the same. So it is marked on the message it was claimed by, or not at all.
  if (!getMessageLinkKey(task.message_link)) return undefined;

  const chatIds = selectBotChatIds(global, botChatId);

  for (const chatId of chatIds) {
    const message = findLatest(selectLatestMessages(global, chatId), task);
    if (message) return message;
  }

  // A notification that came while the client was closed is not in the state, as before a manual check
  for (const chatId of chatIds) {
    const message = findLatest(await fetchHistory(chatId, claimedAt), task);
    if (message) return message;
  }

  return undefined;
}

function findLatest(messages: ApiMessage[], task: MarkTask) {
  return messages.find((message) => !message.isOutgoing && getIsTaskOfMessage(task, message));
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

  // A notification is older than the claim of its task, so a history read after the claim has it,
  // and the tasks of one manual check share a single request
  const known = histories.get(key);
  if (known && known.fetchedAt >= claimedAt) return known.messages;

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
