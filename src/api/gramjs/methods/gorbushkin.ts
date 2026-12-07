import { Api as GramJs } from '../../../lib/gramjs';
import { RPCError } from '../../../lib/gramjs/errors';

import type { ApiChat, ApiUser } from '../../types';

import { WEB_APP_PLATFORM } from '../../../config';
import { buildApiChatFromPreview } from '../apiBuilders/chats';
import { buildApiMessage } from '../apiBuilders/messages';
import { buildApiPeerId } from '../apiBuilders/peers';
import { buildApiUser } from '../apiBuilders/users';
import {
  buildInputChannel, buildInputPeer, buildInputUser, buildMtpPeerId, DEFAULT_PRIMITIVES, getEntityTypeById,
} from '../gramjsBuilders';
import { addUserToLocalDb } from '../helpers/localDb';
import { invokeRequest } from './client';

const UNKNOWN_USERNAME_ERRORS = new Set(['USERNAME_NOT_OCCUPIED', 'USERNAME_INVALID']);

// Methods of the Gorbushkin auto-reply (`src/gorbushkin`). The regular ones show a dialog on an error and
// answer with `undefined`. These throw instead, so the caller tells "not found" from a request to wait.

// A user seen only inside a message comes with a key that works in the context of that message alone.
// Naming the message gives the full key, which is what a new dialog needs.
export async function fetchGbUserFromMessage({
  chat, messageId, userId,
}: {
  chat: ApiChat;
  messageId: number;
  userId: string;
}) {
  const result = await invokeRequest(new GramJs.users.GetUsers({
    id: [new GramJs.InputUserFromMessage({
      peer: buildInputPeer(chat.id, chat.accessHash),
      msgId: messageId,
      userId: buildMtpPeerId(userId, 'user'),
    })],
  }), { shouldThrow: true });

  return buildUserWithChat(result?.[0]);
}

export async function fetchGbPeerByUsername(username: string) {
  let result;
  try {
    result = await invokeRequest(new GramJs.contacts.ResolveUsername({ username }), { shouldThrow: true });
  } catch (err) {
    if (err instanceof RPCError && UNKNOWN_USERNAME_ERRORS.has(err.errorMessage)) return undefined;

    throw err;
  }

  if (!result) return undefined;

  const mtpUser = result.users[0];
  const chat = buildApiChatFromPreview(result.chats[0] || mtpUser);
  if (!chat) return undefined;

  return {
    chat,
    user: mtpUser ? buildApiUser(mtpUser) : undefined,
  };
}

export async function fetchGbMessageSender({ chat, messageId }: { chat: ApiChat; messageId: number }) {
  // Only channels and supergroups number their messages on their own. In any other chat the number from a link
  // would name an unrelated message of the account, and its sender would get the answer.
  if (getEntityTypeById(chat.id) !== 'channel') return undefined;

  const result = await invokeRequest(new GramJs.channels.GetMessages({
    channel: buildInputChannel(chat.id, chat.accessHash),
    id: [new GramJs.InputMessageID({ id: messageId })],
  }), { shouldThrow: true });

  if (!result || result instanceof GramJs.messages.MessagesNotModified) return undefined;

  const message = result.messages[0];
  if (!(message instanceof GramJs.Message) || message.id !== messageId) return undefined;
  // Posts of channels and of anonymous admins have no user behind them
  if (!(message.fromId instanceof GramJs.PeerUser)) return undefined;

  const { userId } = message.fromId;
  const sender = buildUserWithChat(result.users.find((user) => user.id === userId));
  if (sender) return sender;

  return fetchGbUserFromMessage({ chat, messageId, userId: buildApiPeerId(userId, 'user') });
}

export async function searchGbMessages({ query, limit }: { query: string; limit: number }) {
  const result = await invokeRequest(new GramJs.messages.SearchGlobal({
    q: query,
    filter: new GramJs.InputMessagesFilterEmpty(),
    groupsOnly: true,
    minDate: DEFAULT_PRIMITIVES.INT,
    maxDate: DEFAULT_PRIMITIVES.INT,
    offsetRate: DEFAULT_PRIMITIVES.INT,
    offsetPeer: new GramJs.InputPeerEmpty(),
    offsetId: DEFAULT_PRIMITIVES.INT,
    limit,
  }), { shouldThrow: true });

  if (!result || result instanceof GramJs.messages.MessagesNotModified) return undefined;

  return {
    messages: result.messages.map(buildApiMessage).filter((message) => message !== undefined),
    users: result.users.map(buildApiUser).filter((user) => user !== undefined),
    chats: result.chats.map((chat) => buildApiChatFromPreview(chat)).filter((chat) => chat !== undefined),
  };
}

// The address Telegram would open a Mini App of the bot at. Nothing is opened: the address carries the launch
// data Telegram signed for this account, which is what the caller is after. The app is named by its short
// name, so it need not be looked up first, and the bot is not given the right to write: it is not asked for.
export async function fetchGbBotAppLaunchUrl({ bot, appName }: { bot: ApiUser; appName: string }) {
  const result = await invokeRequest(new GramJs.messages.RequestAppWebView({
    peer: buildInputPeer(bot.id, bot.accessHash),
    app: new GramJs.InputBotAppShortName({
      botId: buildInputUser(bot.id, bot.accessHash),
      shortName: appName,
    }),
    platform: WEB_APP_PLATFORM,
  }), { shouldThrow: true });

  return result instanceof GramJs.WebViewResultUrl ? result.url : undefined;
}

function buildUserWithChat(mtpUser?: GramJs.TypeUser) {
  // A "min" key is enough to show the user, not to write to them
  if (!(mtpUser instanceof GramJs.User) || mtpUser.min || !mtpUser.accessHash) return undefined;

  // `users.GetUsers` answers with a bare list, which `invokeRequest` does not put into the local database
  addUserToLocalDb(mtpUser);

  const user = buildApiUser(mtpUser);
  const chat = buildApiChatFromPreview(mtpUser);

  return user && chat ? { user, chat } : undefined;
}
