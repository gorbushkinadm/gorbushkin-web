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

const SEARCH_LIMIT = 20;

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

export type BuyerSearch = {
  buyer: Buyer;
} | {
  // Telegram asked to wait, which is not the same as "not found"
  waitSeconds: number;
  detail: string;
} | undefined;

type MessageLink = {
  messageId: number;
  chatId?: string;
  username?: string;
};

type Finder = (task: GbAutoreplyTask, hint: BuyerHint) => Promise<Buyer | undefined>;

// From the cheapest way to the least certain one. The id from the message of the bot needs no question
// about a username, and Telegram limits how many of those an account may ask.
const FINDERS: [string, Finder][] = [
  ['author id', findByAuthorId],
  ['username', findByUsername],
  ['message', findByMessage],
  ['search', findBySearch],
];

export async function findBuyer(task: GbAutoreplyTask, hint: BuyerHint): Promise<BuyerSearch> {
  for (const [name, find] of FINDERS) {
    try {
      const buyer = await find(task, hint);
      if (buyer) {
        logGb('Buyer found by', name);
        return { buyer };
      }
    } catch (err) {
      const detail = getErrorText(err);
      const waitSeconds = getWaitSeconds(detail);
      if (waitSeconds !== undefined) return { waitSeconds, detail };

      logGb('Buyer search failed by', name, detail);
    }
  }

  return undefined;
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

  const result = await callApi('fetchGbPeerByUsername', link.username);
  // A username can also belong to a group or a channel
  if (!result?.user || !isUserId(result.chat.id)) return undefined;

  return saveBuyer({ user: result.user, chat: result.chat });
}

async function findByMessage(task: GbAutoreplyTask) {
  const link = parseMessageLink(task.message_link) || parseMessageLink(task.author_link);
  if (!link) return undefined;

  const chat = await findMessageChat(link);
  if (!chat) return undefined;

  const result = await callApi('fetchGbMessageSender', { chat, messageId: link.messageId });

  return result && saveBuyer(result);
}

// A text alone may be anybody's repost, so the sender of a found message has to match the fingerprint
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

function parseMessageLink(url: string): MessageLink | undefined {
  const link = url ? tryParseDeepLink(url) : undefined;
  if (link?.type === 'privateMessageLink') return { messageId: link.messageId, chatId: link.channelId };
  if (link?.type === 'publicMessageLink') return { messageId: link.messageId, username: link.username };

  return undefined;
}

async function findMessageChat({ chatId, username }: MessageLink) {
  if (chatId) {
    // A chat without a username opens only for its members
    return selectIsInChatList(getGlobal(), chatId) ? selectChat(getGlobal(), chatId) : undefined;
  }

  const knownChat = selectChatByUsername(getGlobal(), username!);
  // A user can hold the username as well, and a link to a message never leads into a private chat
  if (knownChat?.accessHash && !isUserId(knownChat.id)) return knownChat;

  const result = await callApi('fetchGbPeerByUsername', username!);
  if (!result || isUserId(result.chat.id)) return undefined;

  return saveChat(result.chat);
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

// Kept at once, so that the next task finds the chat in the state. Telegram lets an account ask about
// few usernames, and no chat is worth asking about twice.
function saveChat(chat: ApiChat) {
  let global = getGlobal();
  global = updateChat(global, chat.id, chat);
  setGlobal(global);

  return chat;
}
