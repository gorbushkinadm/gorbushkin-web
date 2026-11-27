import { getGlobal } from '../global';

import { type ApiChat, type ApiMessage, MAIN_THREAD_ID } from '../api/types';

import { GB_BOT_USERNAMES, IS_GB_CONFIGURED } from './config';
import { fetchChatByUsername } from '../global/actions/api/chats';
import { selectBot } from '../global/selectors';
import { callApi } from '../api/gramjs';
import { findAuthToken } from './authLink';
import { exchangeAuthToken, GbApiError } from './backend';
import { addJournalEntry } from './journal';
import { getIsOnline, getIsServiceActive } from './lifecycle';
import { logGb } from './log';
import { refreshServerState } from './serverState';
import { setJwt } from './storage';
import { sendText } from './telegram';

const LOGIN_COMMAND = '/login';
const REPLY_TIMEOUT_MS = 15000;
const HISTORY_FALLBACK_LIMIT = 5;
const STATUS_NOT_FOUND = 404;

export type BindingError =
  'notConfigured' | 'notReady' | 'botNotFound' | 'sendFailed' | 'noLink' | 'linkExpired' | 'serverUnavailable'
  | 'accountMismatch' | 'unexpected';

export type BindingResult = {
  isBound: true;
} | {
  isBound: false;
  error: BindingError;
  detail?: string;
};

type ReplyCollector = {
  chatId: string;
  messages: ApiMessage[];
  onMessage?: NoneToVoidFunction;
};

let collector: ReplyCollector | undefined;
let bindingPromise: Promise<BindingResult> | undefined;

// Binding is a single flow per tab: a button click and an automatic rebind share the same attempt
export function bindToBot() {
  bindingPromise ||= runBinding().finally(() => {
    bindingPromise = undefined;
  });

  return bindingPromise;
}

// The same exchange and the same account check as for a link of the bot, for a token that came another way
export async function bindWithToken(token: string): Promise<BindingResult> {
  const { currentUserId } = getGlobal();
  if (!IS_GB_CONFIGURED || !currentUserId) return { isBound: false, error: 'notReady' };

  const result = await exchangeToken(token, currentUserId);
  if (result.isBound) void refreshServerState();

  return result;
}

// Fed by the `apiUpdate` router with every new incoming message
export function handleBindingMessage(message: ApiMessage) {
  if (!collector || message.chatId !== collector.chatId || message.isOutgoing) return;

  collector.messages.push(message);
  collector.onMessage?.();
}

async function runBinding(): Promise<BindingResult> {
  const result = await requestJwt().catch((err: unknown): BindingResult => ({
    isBound: false,
    error: 'unexpected',
    detail: err instanceof Error ? err.message : undefined,
  }));

  logGb('Binding finished', result);
  // The auto-reply and the forwarding wait for what the server allows this account
  if (result.isBound) void refreshServerState();
  void addJournalEntry(getGlobal().currentUserId, {
    date: Date.now(),
    type: result.isBound ? 'bound' : 'bindingFailed',
    detail: result.isBound ? undefined : [result.error, result.detail].filter(Boolean).join(': '),
  });

  return result;
}

async function requestJwt(): Promise<BindingResult> {
  if (!IS_GB_CONFIGURED) return { isBound: false, error: 'notConfigured' };
  // Replies of the bot arrive as updates, and those reach only the tab that runs the service, while it is connected
  if (!getIsServiceActive() || !getIsOnline()) return { isBound: false, error: 'notReady' };

  const { currentUserId } = getGlobal();
  const chat = await fetchChatByUsername(getGlobal(), GB_BOT_USERNAMES[0]);
  // A misconfigured username must not make the client write `/login` to a person or a group
  if (!currentUserId || !chat || !selectBot(getGlobal(), chat.id)) return { isBound: false, error: 'botNotFound' };

  const activeCollector: ReplyCollector = { chatId: chat.id, messages: [] };
  collector = activeCollector;
  try {
    const sendResult = await sendText(chat, LOGIN_COMMAND);
    if (sendResult.status !== 'sent') {
      return {
        isBound: false,
        error: 'sendFailed',
        detail: sendResult.status === 'failed' ? sendResult.error : undefined,
      };
    }

    const token = await waitForAuthToken(activeCollector, sendResult.message.id)
      || await fetchAuthTokenFromHistory(chat, sendResult.message.id);
    if (!token) return { isBound: false, error: 'noLink' };

    return await exchangeToken(token, currentUserId);
  } finally {
    collector = undefined;
  }
}

async function exchangeToken(token: string, userId: string): Promise<BindingResult> {
  try {
    const auth = await exchangeAuthToken(token);
    // The link must belong to the account that is open here, and that account must still be the current one
    if (String(auth.telegram_user_id) !== userId || getGlobal().currentUserId !== userId) {
      return { isBound: false, error: 'accountMismatch' };
    }

    setJwt(userId, auth.token);
    return { isBound: true };
  } catch (err) {
    if (!(err instanceof GbApiError)) throw err;

    return {
      isBound: false,
      error: err.status === STATUS_NOT_FOUND ? 'linkExpired' : 'serverUnavailable',
      detail: err.message,
    };
  }
}

// Only messages that come after `/login` count: older ones may hold links that are used or expired
function waitForAuthToken(activeCollector: ReplyCollector, sentMessageId: number) {
  return new Promise<string | undefined>((resolve) => {
    const timeout = window.setTimeout(finish, REPLY_TIMEOUT_MS);
    activeCollector.onMessage = check;
    check();

    function check() {
      const token = findTokenAfter(activeCollector.messages, sentMessageId);
      if (token) finish(token);
    }

    function finish(token?: string) {
      clearTimeout(timeout);
      activeCollector.onMessage = undefined;
      resolve(token);
    }
  });
}

// Covers a reply whose update was lost or delayed
async function fetchAuthTokenFromHistory(chat: ApiChat, sentMessageId: number) {
  const result = await callApi('fetchMessages', {
    chat,
    threadId: MAIN_THREAD_ID,
    limit: HISTORY_FALLBACK_LIMIT,
  });

  return result && findTokenAfter(result.messages.filter(({ isOutgoing }) => !isOutgoing), sentMessageId);
}

function findTokenAfter(messages: ApiMessage[], sentMessageId: number) {
  for (const message of messages) {
    const token = message.id > sentMessageId ? findAuthToken(message) : undefined;
    if (token) return token;
  }

  return undefined;
}
