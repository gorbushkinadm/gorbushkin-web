import { Api as GramJs } from '../../../lib/gramjs';
import { RPCError } from '../../../lib/gramjs/errors';

import type { NewFolderEntry } from '../../../gorbushkin/folderLists';
import type { ApiChat, ApiChatFolder, ApiUser } from '../../types';

import { ALL_FOLDER_ID, WEB_APP_PLATFORM } from '../../../config';
import { changeFolderLists } from '../../../gorbushkin/folderLists';
import { buildApiChatFolder, buildApiChatFromPreview } from '../apiBuilders/chats';
import { buildApiMessage } from '../apiBuilders/messages';
import { buildApiPeerId, getApiChatIdFromMtpPeer } from '../apiBuilders/peers';
import { buildApiUser } from '../apiBuilders/users';
import {
  buildFilterFromApiFolder,
  buildInputChannel,
  buildInputPeer,
  buildInputPeerFromLocalDb,
  buildInputUser,
  buildMtpPeerId,
  DEFAULT_PRIMITIVES,
  getEntityTypeById,
} from '../gramjsBuilders';
import { addUserToLocalDb } from '../helpers/localDb';
import { isChatFolder } from '../helpers/misc';
import { sendApiUpdate } from '../updates/apiUpdateEmitter';
import { invokeRequest } from './client';

const UNKNOWN_USERNAME_ERRORS = new Set(['USERNAME_NOT_OCCUPIED', 'USERNAME_INVALID']);
// 0 is "all chats" and 1 the archive
const FIRST_CHAT_FOLDER_ID = 2;
// `saveGbChatFolder` saves what a screen read when it was opened. A chat put into the folder since then
// is not on that screen, so for this long a save that does not name such a chat keeps it.
const RECENT_ADD_MS = 600000;

// A chat with the key Telegram wants to see with it
type GbFolderPeer = {
  id: string;
  accessHash?: string;
};

type ChatFolderFilter = GramJs.DialogFilter | GramJs.DialogFilterChatlist;

// A change of a folder reads it from Telegram and saves it whole. Two of them at once, from two tabs or from
// the service and the seller, would each save what it has read, and the first change would be lost.
let folderChangeQueue: Promise<unknown> = Promise.resolve();
// When `editGbChatFolder` has put a chat into a folder, by the folder and the chat
const recentAddTimes = new Map<string, number>();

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

// A new chat folder with one pinned chat, put right after "all chats". An account without Premium cannot
// move "all chats" from the first place, so there the folder is the second one in every app of the account.
export async function createGbChatFolder({
  title, emoticon, pinnedPeer,
}: {
  title: string;
  // The emoji the apps draw the icon of the folder by
  emoticon?: string;
  pinnedPeer: GbFolderPeer;
}) {
  const result = await invokeRequest(new GramJs.messages.GetDialogFilters(), { shouldThrow: true });
  if (!result) return undefined;

  const usedIds = new Set(result.filters.filter(isChatFolder).map(({ id }) => id));
  let id = FIRST_CHAT_FOLDER_ID;
  while (usedIds.has(id)) id++;

  const filter = new GramJs.DialogFilter({
    id,
    title: new GramJs.TextWithEntities({ text: title, entities: [] }),
    emoticon,
    pinnedPeers: [buildInputPeer(pinnedPeer.id, pinnedPeer.accessHash)],
    includePeers: [],
    excludePeers: [],
  });
  await invokeRequest(new GramJs.messages.UpdateDialogFilter({ id, filter }), { shouldThrow: true });

  const orderedIds = result.filters.map((item) => (isChatFolder(item) ? item.id : ALL_FOLDER_ID));
  // Without "all chats" in the list the index is -1, and the folder goes first
  orderedIds.splice(orderedIds.indexOf(ALL_FOLDER_ID) + 1, 0, id);

  let isOrdered = false;
  try {
    isOrdered = Boolean(await invokeRequest(
      new GramJs.messages.UpdateDialogFiltersOrder({ order: orderedIds }), { shouldThrow: true },
    ));
  } catch {
    // The folder is made and stands last, which is not worth failing for
  }

  return { id, folder: buildApiChatFolder(filter), orderedIds: isOrdered ? orderedIds : undefined };
}

// Changes the chats of a folder: adds, takes out, pins, unpins. Telegram has no such request: a folder is
// saved whole. The regular `editChatFolder` builds the whole from the chats this session happens to know and
// silently drops the rest, a chat the seller added in another app among them. This one reads the folder from
// Telegram, with every chat as Telegram names it, changes its lists of chats alone and saves that.
// Answers with `undefined` when there is no such folder anymore.
export function editGbChatFolder({
  id, addPeers = [], pinPeers = [], unpinIds, evictIds, removeIds,
}: {
  id: number;
  // To name among the included chats
  addPeers?: GbFolderPeer[];
  // To make the first of the pinned chats
  pinPeers?: GbFolderPeer[];
  // To move from the pinned chats to the included ones
  unpinIds?: string[];
  // To take out of the included chats; a chat that got pinned meanwhile stays
  evictIds?: string[];
  // To take out of the folder wherever it names them
  removeIds?: string[];
}) {
  return queueFolderChange(async () => {
    const filter = await fetchFilter(id, true);
    if (!filter) return undefined;

    const namedIds = new Set([...filter.pinnedPeers, ...filter.includePeers].map(getApiChatIdFromMtpPeer));
    const lists = changeFolderLists({
      pinned: filter.pinnedPeers.map(buildFolderEntry),
      included: filter.includePeers.map(buildFolderEntry),
      excluded: getExcludePeers(filter).map(buildFolderEntry),
    }, {
      add: addPeers.map(buildNewFolderEntry),
      pin: pinPeers.map(buildNewFolderEntry),
      unpinIds,
      evictIds,
      removeIds,
    });

    filter.pinnedPeers = lists.pinned.map(({ peer }) => peer);
    filter.includePeers = lists.included.map(({ peer }) => peer);
    if (filter instanceof GramJs.DialogFilter) filter.excludePeers = lists.excluded.map(({ peer }) => peer);

    await invokeRequest(new GramJs.messages.UpdateDialogFilter({ id, filter }), { shouldThrow: true });
    noteRecentAdds(id, [...lists.pinned, ...lists.included].filter((entry) => !namedIds.has(entry.id)));

    return buildApiChatFolder(filter);
  });
}

// The regular `editChatFolder` for a folder that has chats this session may not know: the screen of a
// folder in the settings saves the folder whole. A chat Telegram names in the folder already goes back as
// Telegram names it, and only a chat new to the folder is looked up in this session.
export function saveGbChatFolder({ id, folderUpdate }: { id: number; folderUpdate: ApiChatFolder }) {
  return queueFolderChange(async () => {
    const current = await fetchFilter(id);
    // Removed meanwhile: saving it would make it anew
    if (!current) return;

    // Telegram ignores excluded chats if they are also in the included list
    folderUpdate.excludedChatIds = folderUpdate.excludedChatIds.filter((chatId) => (
      !folderUpdate.includedChatIds.includes(chatId)
    ));

    const namedPeers = new Map<string, GramJs.TypeInputPeer>();
    [...current.pinnedPeers, ...current.includePeers, ...getExcludePeers(current)].forEach((peer) => {
      namedPeers.set(getApiChatIdFromMtpPeer(peer), peer);
    });

    // The auto-reply puts dialogs into the folder while the screen that saves it is open. Dropped by the
    // save, such a dialog would look like one the seller took out, and the server would forget it.
    const savedIds = new Set([
      ...(folderUpdate.pinnedChatIds || []), ...folderUpdate.includedChatIds, ...folderUpdate.excludedChatIds,
    ]);
    const keptIds = current.includePeers.map(getApiChatIdFromMtpPeer).filter((chatId) => (
      !savedIds.has(chatId) && getIsRecentAdd(id, chatId)
    ));
    folderUpdate.includedChatIds = [...folderUpdate.includedChatIds, ...keptIds];
    const buildPeers = (chatIds?: string[]) => (chatIds || [])
      .map((chatId) => namedPeers.get(chatId) || buildInputPeerFromLocalDb(chatId))
      .filter(Boolean);

    const filter = buildFilterFromApiFolder(folderUpdate);
    filter.pinnedPeers = buildPeers(folderUpdate.pinnedChatIds);
    filter.includePeers = buildPeers(folderUpdate.includedChatIds);
    if (filter instanceof GramJs.DialogFilter) filter.excludePeers = buildPeers(folderUpdate.excludedChatIds);

    const isSaved = await invokeRequest(new GramJs.messages.UpdateDialogFilter({ id, filter }));
    if (isSaved) sendApiUpdate({ '@type': 'updateChatFolder', id, folder: folderUpdate });
  });
}

function queueFolderChange<T>(change: () => Promise<T>) {
  const result = folderChangeQueue.then(change);
  folderChangeQueue = result.catch(() => undefined);

  return result;
}

function noteRecentAdds(folderId: number, entries: { id: string }[]) {
  const now = Date.now();

  recentAddTimes.forEach((time, key) => {
    if (now - time >= RECENT_ADD_MS) recentAddTimes.delete(key);
  });
  entries.forEach(({ id }) => recentAddTimes.set(buildRecentAddKey(folderId, id), now));
}

function getIsRecentAdd(folderId: number, chatId: string) {
  const time = recentAddTimes.get(buildRecentAddKey(folderId, chatId));

  return time !== undefined && Date.now() - time < RECENT_ADD_MS;
}

function buildRecentAddKey(folderId: number, chatId: string) {
  return `${folderId}:${chatId}`;
}

async function fetchFilter(id: number, shouldThrow?: true): Promise<ChatFolderFilter | undefined> {
  const result = await invokeRequest(new GramJs.messages.GetDialogFilters(), { shouldThrow });

  return result?.filters.filter(isChatFolder).find((item) => item.id === id);
}

// A folder shared by a link has no excluded chats
function getExcludePeers(filter: ChatFolderFilter) {
  return filter instanceof GramJs.DialogFilter ? filter.excludePeers : [];
}

function buildFolderEntry(peer: GramJs.TypeInputPeer) {
  return { id: getApiChatIdFromMtpPeer(peer), peer };
}

function buildNewFolderEntry({ id, accessHash }: GbFolderPeer): NewFolderEntry<GramJs.TypeInputPeer> {
  // Without the key the peer cannot be built, a basic group apart: it has none
  const hasPeer = Boolean(accessHash) || getEntityTypeById(id) === 'chat';

  return { id, peer: hasPeer ? buildInputPeer(id, accessHash) : undefined };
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
