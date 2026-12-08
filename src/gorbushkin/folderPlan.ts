import type { GbFolderView } from './storage';
import type { GbFolder, GbFolderChat } from './types';

// What to change in the folder of Telegram so that the chats just put into it get there, and the chats
// moved out of it earlier come back when they are newer than the ones that stayed.
// Telegram limits how many chats a folder names. When there is no room, the oldest chats of the folder make
// way, whoever put them there: the client that answered in them or the seller. The oldest chat is the one
// that has had no new message for the longest time (`orderChatsByListDate`). A pinned chat is never taken
// out: pinning is how the seller keeps a chat in the folder.

export type FolderPlanInput = {
  // What the folder of Telegram names now
  pinnedIds: string[];
  includedIds: string[];
  excludedIds: string[];
  // The chats the server keeps for the folder, the dialogs the client has answered in and the chats the
  // seller has put in, the one to make way first (`orderChatsByListDate`). A chat of
  // the folder that the server does not keep got there a moment ago, in another app of the seller, and is
  // newer than all of these.
  keptIds: string[];
  // The chats to add, in the order they were answered in
  newIds: string[];
  // The chats of `keptIds` that were moved out of the folder of Telegram to make room and may come back
  returnIds?: string[];
  // How many chats one folder may name, the pinned ones counted
  limit: number;
};

export type FolderPlan = {
  // To put into the folder of Telegram: the chats that come back, then the new ones
  addIds: string[];
  // To take out of it
  evictIds: string[];
  // New dialogs the folder of Telegram names already
  presentIds: string[];
  // New dialogs that found no room there. This client shows them in the folder all the same.
  overflowIds: string[];
};

export function planFolderChange({
  pinnedIds, includedIds, excludedIds, keptIds, newIds, returnIds = [], limit,
}: FolderPlanInput): FolderPlan {
  const pinned = new Set(pinnedIds);
  const included = new Set(includedIds);
  const excluded = new Set(excludedIds);
  const uniqueNewIds = Array.from(new Set(newIds));
  const isNew = new Set(uniqueNewIds);
  const rankById = new Map(keptIds.map((id, index) => [id, index]));

  const presentIds = uniqueNewIds.filter((id) => pinned.has(id) || included.has(id));
  // A chat the seller has excluded from the folder stays out of it
  const refusedIds = uniqueNewIds.filter((id) => excluded.has(id) && !pinned.has(id) && !included.has(id));
  const candidateIds = uniqueNewIds.filter((id) => !pinned.has(id) && !included.has(id) && !excluded.has(id));
  // The newest first
  const backIds = returnIds
    .filter((id) => (
      rankById.has(id) && !pinned.has(id) && !included.has(id) && !excluded.has(id) && !isNew.has(id)
    ))
    .sort((a, b) => rankById.get(b)! - rankById.get(a)!);
  if (!candidateIds.length && !backIds.length) {
    return {
      addIds: [], evictIds: [], presentIds, overflowIds: refusedIds,
    };
  }

  const namedCount = new Set([...pinnedIds, ...includedIds]).size;
  // A dialog answered in again is among the new ones and is not the one to go
  const movableIds = new Set(includedIds.filter((id) => !pinned.has(id) && !isNew.has(id)));
  // The oldest first. Among the chats the server does not keep yet, the folder of Telegram has the ones
  // put in later closer to its end.
  const evictableIds = Array.from(new Set([
    ...keptIds.filter((id) => movableIds.has(id)),
    ...includedIds.filter((id) => movableIds.has(id) && !rankById.has(id)),
  ]));

  // With a limit that got lower than the folder is, as after the end of Premium, Telegram takes no change
  // that leaves the folder over it, so the dialogs over the limit go out with the first change
  const neededCount = namedCount + candidateIds.length - limit;
  const evictIds = neededCount > 0 ? evictableIds.slice(0, neededCount) : [];
  const roomCount = limit - (namedCount - evictIds.length);
  if (roomCount < 0 || (roomCount === 0 && candidateIds.length)) {
    // Only pinned chats are left, and taking the others out makes no room for a new one: the folder is
    // left as it is
    return {
      addIds: [], evictIds: [], presentIds, overflowIds: [...refusedIds, ...candidateIds],
    };
  }

  // When not all of them fit, the latest ones do
  const newAddIds = candidateIds.slice(candidateIds.length - Math.min(roomCount, candidateIds.length));
  const overflowIds = candidateIds.slice(0, candidateIds.length - newAddIds.length);

  // A chat moved out earlier comes back when it is not the one to go any more: when it is newer than the
  // oldest chat the folder still has. It takes a free place, or else the place of that oldest chat.
  const stayingIds = evictableIds.slice(evictIds.length);
  const backAddIds: string[] = [];
  const backEvictIds: string[] = [];
  let freeCount = roomCount - newAddIds.length;
  for (const id of backIds) {
    const oldestId = stayingIds[backEvictIds.length];
    // A chat the server does not keep yet is newer than all it keeps
    const oldestRank = oldestId !== undefined ? rankById.get(oldestId) : undefined;
    // The ones after this one are older still
    if (oldestRank === undefined || oldestRank > rankById.get(id)!) break;

    if (freeCount > 0) {
      freeCount--;
    } else {
      backEvictIds.push(oldestId);
    }
    backAddIds.push(id);
  }

  const addIds = [...backAddIds.reverse(), ...newAddIds];
  if (!addIds.length) {
    // Nothing comes in, and the folder is left as it is, over the limit as it may be
    return {
      addIds: [], evictIds: [], presentIds, overflowIds: [...refusedIds, ...overflowIds],
    };
  }

  return {
    addIds, evictIds: [...evictIds, ...backEvictIds], presentIds, overflowIds: [...refusedIds, ...overflowIds],
  };
}

// The chats the server keeps for the folder, the one to make way first.
// A chat is as new as the list of chats takes it (`selectChatListDate`): what moves a chat up the list
// keeps it in the folder, and nothing else does. The server adds what the list does not show: when the
// seller put the chat into the folder, so that a chat just put in is not the first to leave, and when
// the client answered there, for a chat the app has not loaded.
export function orderChatsByListDate(chats: GbFolderChat[], getListDate: (chatId: string) => number) {
  return chats
    .map((chat) => {
      const id = String(chat.chat_id);

      return { id, date: Math.max(chat.added_at, getListDate(id)) };
    })
    // The sort keeps the chats of one second in the order of the server
    .sort((a, b) => a.date - b.date)
    .map(({ id }) => id);
}

// The folder as a tab shows it, by what the server keeps: the dialogs the folder of Telegram does not name
// are the ones this client adds to it
export function buildFolderView(folder?: GbFolder): GbFolderView {
  return {
    folderId: folder?.folder_id,
    extraChatIds: (folder?.chats || []).filter((chat) => !chat.in_telegram).map((chat) => String(chat.chat_id)),
  };
}
