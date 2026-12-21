import { getGlobal } from '../global';

import { type ApiChat, type ApiMessage, MAIN_THREAD_ID } from '../api/types';

import { fetchChatByUsername } from '../global/actions/api/chats';
import { selectBot, selectUser } from '../global/selectors';
import { pause } from '../util/schedulers';
import { callApi } from '../api/gramjs';
import { getServerNow } from './clock';
import { getErrorText } from './errors';
import { logGb } from './log';
import { parseSpamBotAnswer, type SpamBotVerdict } from './spamBotAnswer';
import { sendText } from './telegram';

// Asking @SpamBot of Telegram what has become of the account.
//
// When Telegram refuses the answers one after another, only its own bot knows why and for how long. The
// seller would open it and press Start, and the client does the same: it writes `/start` from the seller's
// account and reads what the bot says. The chat with the bot stays in the seller's list like any other.
//
// Every `/start` counts with Telegram. For an account with Telegram Premium it lifts the limit a few times
// a day whatever the bot answers, and then stops doing so. So the bot is never written to twice for one
// question: an answer of its own that is still fresh is read again instead. And it is written to anew for
// every question: an answer the server has been told is not read for the next one.

const SPAM_BOT_USERNAME = 'SpamBot';
const START_COMMAND = '/start';
const SECOND_MS = 1000;
const REPLY_TIMEOUT_MS = 20000;
const REPLY_POLL_MS = 2000;
const HISTORY_LIMIT = 6;
// An answer of the bot this fresh is the answer to the question that is being asked: the page was
// reloaded, the server did not hear it, or the seller has just pressed Start himself
const FRESH_ANSWER_MS = 2 * 60 * SECOND_MS;

export type SpamBotAnswer = (SpamBotVerdict & {
  // What the bot said, as it said it
  text: string;
  // The message of the bot that said it
  replyId: number;
}) | {
  // The bot could not be asked, or did not answer
  status: 'failed';
  detail: string;
};

// `toldReplyId` is the answer of the bot the last question ended with. Never throws: whatever goes wrong
// is an answer that could not be had.
export async function askSpamBot(toldReplyId?: number): Promise<SpamBotAnswer> {
  try {
    const chat = await fetchChatByUsername(getGlobal(), SPAM_BOT_USERNAME);
    // Nothing is written to whoever has the name, should it ever be somebody other than a bot
    if (!chat || !selectBot(getGlobal(), chat.id)) return { status: 'failed', detail: 'BOT_NOT_FOUND' };

    const freshFrom = getServerNow() - FRESH_ANSWER_MS;
    let reply = await findReply(chat, ({ id, date }) => id !== toldReplyId && date * SECOND_MS > freshFrom);
    if (!reply) {
      const sent = await sendText(chat, START_COMMAND);
      if (sent.status !== 'sent') {
        return { status: 'failed', detail: sent.status === 'failed' ? sent.error : 'SEND_RESULT_UNKNOWN' };
      }

      reply = await waitForReply(chat, sent.message.id);
    }
    if (!reply) return { status: 'failed', detail: 'NO_ANSWER' };

    const text = reply.content.text?.text || '';

    return { ...parseSpamBotAnswer(text, getServerNow()), text, replyId: reply.id };
  } catch (err) {
    logGb('SpamBot not asked', err);
    return { status: 'failed', detail: getErrorText(err) };
  }
}

// Whether the account has Telegram Premium, as Telegram tells this client
export function getHasPremium() {
  const global = getGlobal();
  const { currentUserId } = global;

  return Boolean(currentUserId && selectUser(global, currentUserId)?.isPremium);
}

// The answer comes as an update, which reaches the page in its own time. The chat is read instead, until
// the answer is there: a few requests, and no place in the page that has to pass the update on.
async function waitForReply(chat: ApiChat, sentMessageId: number) {
  for (let waited = 0; waited < REPLY_TIMEOUT_MS; waited += REPLY_POLL_MS) {
    await pause(REPLY_POLL_MS);

    const reply = await findReply(chat, ({ id }) => id > sentMessageId);
    if (reply) return reply;
  }

  return undefined;
}

// The newest message of the bot that fits
async function findReply(chat: ApiChat, isWanted: (message: ApiMessage) => boolean) {
  const result = await callApi('fetchMessages', { chat, threadId: MAIN_THREAD_ID, limit: HISTORY_LIMIT });
  const replies = (result?.messages || []).filter((message) => !message.isOutgoing && isWanted(message));

  return replies.reduce<ApiMessage | undefined>((newest, message) => (
    newest && newest.id >= message.id ? newest : message
  ), undefined);
}
