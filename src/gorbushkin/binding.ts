import { getGlobal } from '../global';

import type { GbAuthResponse } from './types';
import {
  type ApiChat, type ApiMessage, type ApiUser, MAIN_THREAD_ID,
} from '../api/types';

import {
  GB_BOT_APP, GB_BOT_APP_BOT, GB_BOT_USERNAMES, IS_GB_CONFIGURED,
} from './config';
import { fetchChatByUsername } from '../global/actions/api/chats';
import { selectBot } from '../global/selectors';
import { callApi } from '../api/gramjs';
import { findAuthToken } from './authLink';
import {
  exchangeAuthToken, exchangeLaunchData, GbApiError, REASON_ACCOUNT_DELETED,
} from './backend';
import { getErrorText } from './errors';
import { addJournalEntry } from './journal';
import { extractLaunchData } from './launchData';
import { getIsOnline, getIsServiceActive } from './lifecycle';
import { logGb } from './log';
import { refreshServerState } from './serverState';
import { setJwt } from './storage';
import { sendText } from './telegram';

const LOGIN_COMMAND = '/login';
const REPLY_TIMEOUT_MS = 15000;
const HISTORY_FALLBACK_LIMIT = 5;
const STATUS_FORBIDDEN = 403;
const STATUS_NOT_FOUND = 404;
const APP_BOT_NOT_FOUND = 'the bot of the Mini App is not found';

// Whether this build can sign in without a message to the bot at all
export const CAN_BIND_SILENTLY = Boolean(GB_BOT_APP);

// `accountDeleted`: the seller has deleted the account on the site. Only an attempt nobody asked for
// ends with it: one the seller asks for goes by `/login`, which brings the account back.
export type BindingError =
  'notConfigured' | 'notReady' | 'botNotFound' | 'noLaunchData' | 'sendFailed' | 'noLink' | 'linkExpired'
  | 'serverUnavailable' | 'accountMismatch' | 'accountDeleted' | 'unexpected';

export type BindingResult = {
  isBound: true;
} | {
  isBound: false;
  error: BindingError;
  detail?: string;
};

type BindingOptions = {
  // The seller's account writes `/login` to the bot when the launch data of the Mini App gave no token.
  // An attempt nobody asked for must not write anything, so it says `false`.
  canSendLogin: boolean;
  // The client makes the attempt by itself, to get back a binding the server has refused. Such a one
  // may write `/login` once, as the seller would, and must not do what only the seller may: a link of
  // `/login` brings back an account that was deleted on the site, and the client used to bring it
  // back this way within the hour, without a word from the seller who had deleted it.
  isUnasked?: boolean;
};

type ReplyCollector = {
  chatId: string;
  messages: ApiMessage[];
  onMessage?: NoneToVoidFunction;
};

let collector: ReplyCollector | undefined;
let bindingPromise: Promise<BindingResult> | undefined;
let canBindingSendLogin = false;
let isBindingUnasked = false;

// Binding is a single flow per tab: a button click and an automatic rebind share the same attempt.
// An attempt that may do more does not settle for a running one that may do less, and goes after it:
// one that may send `/login` after one that may not, and one the seller has asked for after one nobody
// has. Who has asked matters only for a link of `/login`, so an attempt that sends none settles for
// either.
export function bindToBot({ canSendLogin, isUnasked = false }: BindingOptions = { canSendLogin: true }) {
  const isEnough = !canSendLogin || (canBindingSendLogin && (!isBindingUnasked || isUnasked));
  if (bindingPromise && isEnough) return bindingPromise;

  const previous = bindingPromise;
  const promise: Promise<BindingResult> = (async () => {
    const earlier = await previous;

    return earlier?.isBound ? earlier : runBinding(canSendLogin, isUnasked);
  })().finally(() => {
    if (bindingPromise === promise) bindingPromise = undefined;
  });

  bindingPromise = promise;
  canBindingSendLogin = canSendLogin;
  isBindingUnasked = isUnasked;

  return promise;
}

// The same exchange and the same account check as for a link of the bot, for a token that came another way
export async function bindWithToken(token: string): Promise<BindingResult> {
  const { currentUserId } = getGlobal();
  if (!IS_GB_CONFIGURED || !currentUserId) return { isBound: false, error: 'notReady' };

  const result = await exchangeForJwt(() => exchangeAuthToken(token), currentUserId, 'linkExpired', true);
  if (result.isBound) void refreshServerState();

  return result;
}

// Fed by the `apiUpdate` router with every new incoming message
export function handleBindingMessage(message: ApiMessage) {
  if (!collector || message.chatId !== collector.chatId || message.isOutgoing) return;

  collector.messages.push(message);
  collector.onMessage?.();
}

async function runBinding(canSendLogin: boolean, isUnasked: boolean): Promise<BindingResult> {
  const result = await requestJwt(canSendLogin, isUnasked).catch((err: unknown): BindingResult => ({
    isBound: false,
    error: 'unexpected',
    detail: err instanceof Error ? err.message : undefined,
  }));

  logGb('Binding finished', result);
  // The auto-reply and the forwarding wait for what the server allows this account
  if (result.isBound) void refreshServerState();
  // A quiet attempt that gave nothing is not the seller's failure: the window offers `/login` next
  if (result.isBound || canSendLogin) {
    void addJournalEntry(getGlobal().currentUserId, {
      date: Date.now(),
      type: result.isBound ? 'bound' : 'bindingFailed',
      detail: result.isBound ? undefined : [result.error, result.detail].filter(Boolean).join(': '),
    });
  }

  return result;
}

async function requestJwt(canSendLogin: boolean, isUnasked: boolean): Promise<BindingResult> {
  if (!IS_GB_CONFIGURED) return { isBound: false, error: 'notConfigured' };
  // Replies of the bot arrive as updates, and those reach only the tab that runs the service, while it is connected
  if (!getIsServiceActive() || !getIsOnline()) return { isBound: false, error: 'notReady' };

  const { currentUserId } = getGlobal();
  const chat = await fetchChatByUsername(getGlobal(), GB_BOT_USERNAMES[0]);
  const bot = chat && selectBot(getGlobal(), chat.id);
  // A misconfigured username must not make the client write `/login` to a person or a group
  if (!currentUserId || !chat || !bot) return { isBound: false, error: 'botNotFound' };

  if (GB_BOT_APP) {
    const result = await requestJwtByLaunchData(await findAppBot(bot), currentUserId);
    if (result.isBound || !canSendLogin) return result;
    // The server has said why there is no token, and a link of `/login` would be refused for the same
    if (isUnasked && result.error === 'accountDeleted') return result;

    // The app may be missing at the bot, or the server may not take launch data yet: `/login` works without both
    logGb('No token by the launch data, going by /login', result);
  } else if (!canSendLogin) {
    return { isBound: false, error: 'noLaunchData' };
  }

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

    // Telegram may say that `/login` went without telling which message it became. What the bot sends
    // from then on is its answer all the same; the history is not searched, since nothing in it tells a
    // link that answers this `/login` from one that is used up.
    const sentMessageId = sendResult.message?.id;
    const token = await waitForAuthToken(activeCollector, sentMessageId ?? 0)
      || (sentMessageId !== undefined ? await fetchAuthTokenFromHistory(chat, sentMessageId) : undefined);
    if (!token) return { isBound: false, error: 'noLink' };

    return await exchangeForJwt(() => exchangeAuthToken(token, isUnasked), currentUserId, 'linkExpired', true);
  } finally {
    collector = undefined;
  }
}

// The Mini App may belong to a bot of its own, one the seller has no chat with. Telegram gives the launch
// data of an app only when asked about the bot that has it, so that bot is looked up by its username.
// Nothing is written to it, and `/login` goes to the first bot as before.
async function findAppBot(firstBot: ApiUser) {
  if (!GB_BOT_APP_BOT || GB_BOT_APP_BOT === GB_BOT_USERNAMES[0]) return firstBot;

  try {
    const chat = await fetchChatByUsername(getGlobal(), GB_BOT_APP_BOT);

    return chat && selectBot(getGlobal(), chat.id);
  } catch {
    return undefined;
  }
}

// Telegram signs the launch data of the bot's Mini App for the account that asks. No page is opened and no
// message is written: the signed string alone tells the server whose account this is.
async function requestJwtByLaunchData(bot: ApiUser | undefined, userId: string): Promise<BindingResult> {
  // The username of the build settings leads to no bot
  if (!bot) return { isBound: false, error: 'noLaunchData', detail: APP_BOT_NOT_FOUND };

  let url: string | undefined;
  try {
    url = await callApi('fetchGbBotAppLaunchUrl', { bot, appName: GB_BOT_APP });
  } catch (err) {
    return { isBound: false, error: 'noLaunchData', detail: getErrorText(err) };
  }

  const launchData = url ? extractLaunchData(url) : undefined;
  if (!launchData) return { isBound: false, error: 'noLaunchData' };

  return exchangeForJwt(() => exchangeLaunchData(launchData), userId);
}

// `isOfLink` for the token of a link of `/login`, which is the site's and does not last as the client's
// own does: the storage is told, and the token is renewed at once (`session.ts`)
async function exchangeForJwt(
  exchange: () => Promise<GbAuthResponse>,
  userId: string,
  notFoundError: BindingError = 'serverUnavailable',
  isOfLink = false,
): Promise<BindingResult> {
  try {
    const auth = await exchange();
    // The token must belong to the account that is open here, and that account must still be the current one
    if (String(auth.telegram_user_id) !== userId || getGlobal().currentUserId !== userId) {
      return { isBound: false, error: 'accountMismatch' };
    }

    setJwt(userId, auth.token, isOfLink);
    return { isBound: true };
  } catch (err) {
    if (!(err instanceof GbApiError)) throw err;
    if (err.status === STATUS_FORBIDDEN && err.reason === REASON_ACCOUNT_DELETED) {
      return { isBound: false, error: 'accountDeleted' };
    }

    return {
      isBound: false,
      error: err.status === STATUS_NOT_FOUND ? notFoundError : 'serverUnavailable',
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
