import { getGlobal, setGlobal } from '../global';

import type { ApiChat, ApiUser } from '../api/types';
import type { GlobalState } from '../global/types';
import type { GbAutoreplyTask } from './types';

import { updateChat, updateUser } from '../global/reducers';
import { selectChat, selectChatByUsername, selectUser } from '../global/selectors';
import { tryParseDeepLink } from '../util/deepLinkParser';
import { isUserId } from '../util/entities/ids';
import { callApi } from '../api/gramjs';
import { getErrorText } from './errors';
import { computeAuthorFingerprint, getFingerprintKey } from './fingerprint';
import { logGb } from './log';
import { getWaitSeconds } from './sendOutcome';
import { buildSearchQuery, normalizeText } from './text';

const SECOND_MS = 1000;
const SEARCH_LIMIT = 20;
const FINGERPRINT_MISMATCH = 'fingerprint_mismatch';

export type Buyer = {
  user: ApiUser;
  // The private chat with the user, with the key a message needs
  chat: ApiChat;
};

// What the message of the bot itself tells about the author
export type BuyerHint = {
  botChatId?: string;
  botMessageId?: number;
  authorUserId?: string;
};

// Why nobody is found, when there is more to tell than that
export type BuyerSearchFailure = {
  // Telegram asking to wait is not the same as "not found"
  status: 'flood_wait' | 'buyer_not_found';
  detail: string;
  // How long everything has to wait. Absent when Telegram limits only one way of the search.
  waitSeconds?: number;
};

export type BuyerSearch = {
  buyer: Buyer;
} | BuyerSearchFailure | undefined;

type MessageLink = {
  messageId: number;
  chatId?: string;
  username?: string;
};

type Finder = (task: GbAutoreplyTask, hint: BuyerHint) => Promise<Buyer | undefined>;

// Telegram has asked to wait with questions about usernames, and the search goes on without them
class UsernameFloodError extends Error {}

// Telegram lets an account ask about few usernames, so the ways that need no such question go first,
// and the least certain one goes last
const FINDERS: [string, Finder][] = [
  ['author id', findByAuthorId],
  ['message of a known chat', findByKnownChatMessage],
  ['username', findByUsername],
  ['message of a public chat', findByPublicChatMessage],
  ['search', findBySearch],
];

// Until when Telegram asked not to be asked about usernames, and how it put it. Counted by the clock of
// the page (`performance.now()`), which nobody moves: by the clock of the device, a clock set back an hour
// would make the wait an hour longer.
let usernameFloodUntil = 0;
let usernameFloodDetail = '';

// What the search remembers belongs to the account it was learned for
export function resetBuyerSearch() {
  usernameFloodUntil = 0;
  usernameFloodDetail = '';
}

export async function findBuyer(task: GbAutoreplyTask, hint: BuyerHint): Promise<BuyerSearch> {
  let hasMismatch = false;
  let floodDetail: string | undefined;

  for (const [name, find] of FINDERS) {
    try {
      const buyer = await find(task, hint);
      if (!buyer) continue;

      if (await getIsAuthor(task, buyer.user)) {
        logGb('Buyer found by', name);
        return { buyer };
      }

      // Writing to somebody else is the worst this client can do, so a way that brings another person has failed
      logGb('Buyer found by', name, 'is not the author');
      hasMismatch = true;
    } catch (err) {
      if (err instanceof UsernameFloodError) {
        // One method is limited, not the account: the other ways go on, and so does the queue
        floodDetail = err.message;
        continue;
      }

      const detail = getErrorText(err);
      const waitSeconds = getWaitSeconds(detail);
      if (waitSeconds !== undefined) return { status: 'flood_wait', detail, waitSeconds };

      logGb('Buyer search failed by', name, detail);
    }
  }

  // A way that could not be tried might have brought the buyer, which "not found" would hide
  if (floodDetail) return { status: 'flood_wait', detail: floodDetail };

  return hasMismatch ? { status: 'buyer_not_found', detail: FINGERPRINT_MISMATCH } : undefined;
}

// The user the server names by the id and by a username. The username is only the way to them, and may be an
// old one: Telegram lets go of a username the moment its owner drops it, and somebody else may have taken it
// since. Whoever has another id is not the one that was meant, and nobody is found then.
export async function findNamedUser(userId: string, username: string): Promise<Buyer | undefined> {
  const knownUser = selectKnownBuyer(getGlobal(), userId);
  if (knownUser) return knownUser;

  const result = await resolveUsername(username);
  if (!result?.user || result.user.id !== userId) return undefined;

  return { user: result.user, chat: result.chat };
}

// The server names the author by a fingerprint of their id. A task without one leaves nothing to compare with.
async function getIsAuthor(task: GbAutoreplyTask, user: ApiUser) {
  if (!task.author_fingerprint) return true;

  return await computeAuthorFingerprint(getFingerprintKey(task), user.id) === task.author_fingerprint;
}

async function findByAuthorId(task: GbAutoreplyTask, { botChatId, botMessageId, authorUserId }: BuyerHint) {
  if (!botChatId || !botMessageId || !authorUserId) return undefined;

  const knownBuyer = selectKnownBuyer(getGlobal(), authorUserId);
  if (knownBuyer) return knownBuyer;

  const botChat = selectChat(getGlobal(), botChatId);
  if (!botChat) return undefined;

  const result = await callApi('fetchGbUserFromMessage', {
    chat: botChat,
    messageId: botMessageId,
    userId: authorUserId,
  });

  return result && saveBuyer(result);
}

async function findByUsername(task: GbAutoreplyTask) {
  const link = tryParseDeepLink(task.author_link);
  if (link?.type !== 'publicUsernameOrBotLink') return undefined;

  const knownUser = selectUserByUsername(getGlobal(), link.username);
  const knownBuyer = knownUser && selectKnownBuyer(getGlobal(), knownUser.id);
  if (knownBuyer) return knownBuyer;

  // A username can also belong to a group or a channel. When the account knows that already,
  // there is nobody to write to and nothing to ask.
  const knownChat = selectChatByUsername(getGlobal(), link.username);
  if (knownChat?.accessHash && !isUserId(knownChat.id)) return undefined;

  const result = await resolveUsername(link.username);
  if (!result?.user || !isUserId(result.chat.id)) return undefined;

  return { user: result.user, chat: result.chat };
}

// The author's own message in a chat the account can open without asking about a username
async function findByKnownChatMessage(task: GbAutoreplyTask) {
  const link = getMessageLink(task);
  const chat = link && selectMessageChat(getGlobal(), link);

  return chat ? findMessageSender(chat, link.messageId) : undefined;
}

// The same message in a public chat that has to be found by its username first
async function findByPublicChatMessage(task: GbAutoreplyTask) {
  const link = getMessageLink(task);
  // Whoever is known to hold the username has been tried as the chat of the message, or is a user
  if (!link?.username || selectChatByUsername(getGlobal(), link.username)?.accessHash) return undefined;

  const result = await resolveUsername(link.username);
  if (!result || isUserId(result.chat.id)) return undefined;

  return findMessageSender(result.chat, link.messageId);
}

async function findMessageSender(chat: ApiChat, messageId: number) {
  const result = await callApi('fetchGbMessageSender', { chat, messageId });

  return result && saveBuyer(result);
}

// A text alone may be anybody's repost, so only a message of the author counts, and without a fingerprint
// there is no telling whose a found message is
async function findBySearch(task: GbAutoreplyTask) {
  const query = buildSearchQuery(task.source_text);
  if (!task.author_fingerprint || !query) return undefined;

  const result = await callApi('searchGbMessages', { query, limit: SEARCH_LIMIT });
  if (!result) return undefined;

  const sourceText = normalizeText(task.source_text);
  const fingerprintKey = getFingerprintKey(task);

  for (const message of result.messages) {
    const { senderId } = message;
    if (!senderId || !isUserId(senderId) || normalizeText(message.content.text?.text || '') !== sourceText) continue;
    if (await computeAuthorFingerprint(fingerprintKey, senderId) !== task.author_fingerprint) continue;

    const chat = result.chats.find(({ id }) => id === message.chatId);
    if (!chat) continue;

    const found = await callApi('fetchGbUserFromMessage', { chat, messageId: message.id, userId: senderId });
    if (found) return saveBuyer(found);
  }

  return undefined;
}

// The only place that asks Telegram whose a username is. What comes back is kept in the state at once,
// so that no username is asked about twice, and a request to wait is remembered until its time is up.
async function resolveUsername(username: string) {
  if (performance.now() < usernameFloodUntil) throw new UsernameFloodError(usernameFloodDetail);

  let result;
  try {
    result = await callApi('fetchGbPeerByUsername', username);
  } catch (err) {
    const detail = getErrorText(err);
    const waitSeconds = getWaitSeconds(detail);
    if (waitSeconds === undefined) throw err;

    usernameFloodUntil = performance.now() + waitSeconds * SECOND_MS;
    usernameFloodDetail = detail;
    throw new UsernameFloodError(detail);
  }

  if (result?.user) {
    saveBuyer({ user: result.user, chat: result.chat });
  } else if (result) {
    saveChat(result.chat);
  }

  return result;
}

// The link to the author's message: its own field, or the author link of an author without a username
function getMessageLink(task: GbAutoreplyTask) {
  return parseMessageLink(task.message_link) || parseMessageLink(task.author_link);
}

function parseMessageLink(url: string): MessageLink | undefined {
  const link = url ? tryParseDeepLink(url) : undefined;
  if (link?.type === 'privateMessageLink') return { messageId: link.messageId, chatId: link.channelId };
  if (link?.type === 'publicMessageLink') return { messageId: link.messageId, username: link.username };

  return undefined;
}

// The chat of a message link, when the account can open it without asking about a username
function selectMessageChat(global: GlobalState, { chatId, username }: MessageLink) {
  if (chatId) {
    // A chat without a username opens only for its members
    return selectIsInChatList(global, chatId) ? selectChat(global, chatId) : undefined;
  }

  const chat = selectChatByUsername(global, username!);

  // A user can hold the username as well, and a link to a message never leads into a private chat
  return chat?.accessHash && !isUserId(chat.id) ? chat : undefined;
}

// The key of a user seen only inside a message is "min": enough to show them, not enough to write to them
function selectKnownBuyer(global: GlobalState, userId: string): Buyer | undefined {
  const user = selectUser(global, userId);
  const chat = selectChat(global, userId);
  if (!user || user.isMin || !user.accessHash || !chat || chat.isMin || !chat.accessHash) return undefined;

  return { user, chat };
}

function selectUserByUsername(global: GlobalState, username: string) {
  const usernameLowered = username.toLowerCase();

  return Object.values(global.users.byId).find((user) => (
    user.usernames?.some((item) => item.username.toLowerCase() === usernameLowered)
  ));
}

function selectIsInChatList(global: GlobalState, chatId: string) {
  const { active, archived } = global.chats.listIds;

  return Boolean(active?.includes(chatId) || archived?.includes(chatId));
}

// Entities from the worker reach the state with a delay, and the dialog is opened right away
function saveBuyer(buyer: Buyer) {
  let global = getGlobal();
  global = updateUser(global, buyer.user.id, buyer.user);
  global = updateChat(global, buyer.chat.id, buyer.chat);
  setGlobal(global);

  return buyer;
}

function saveChat(chat: ApiChat) {
  let global = getGlobal();
  global = updateChat(global, chat.id, chat);
  setGlobal(global);

  return chat;
}
