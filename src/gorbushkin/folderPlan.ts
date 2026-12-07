import type { GbFolderView } from './storage';
import type { GbFolder } from './types';

// What to change in the folder of Telegram so that the dialogs just answered in get into it.
// Telegram limits how many chats a folder names. When there is no room, the oldest dialogs this client put
// there make way. Pinned chats and chats the seller added themselves are never taken out.

export type FolderPlanInput = {
  // What the folder of Telegram names now
  pinnedIds: string[];
  includedIds: string[];
  excludedIds: string[];
  // The dialogs the client has answered in, the oldest first. The ones of them the folder names are
  // the only chats that can be taken out of it.
  ownIds: string[];
  // The dialogs to add, in the order they were answered in
  newIds: string[];
  // How many chats one folder may name, the pinned ones counted
  limit: number;
};

export type FolderPlan = {
  // To put into the folder of Telegram
  addIds: string[];
  // To take out of it
  evictIds: string[];
  // New dialogs the folder of Telegram names already
  presentIds: string[];
  // New dialogs that found no room there. This client shows them in the folder all the same.
  overflowIds: string[];
};

export function planFolderChange({
  pinnedIds, includedIds, excludedIds, ownIds, newIds, limit,
}: FolderPlanInput): FolderPlan {
  const pinned = new Set(pinnedIds);
  const included = new Set(includedIds);
  const excluded = new Set(excludedIds);
  const uniqueNewIds = Array.from(new Set(newIds));

  const presentIds = uniqueNewIds.filter((id) => pinned.has(id) || included.has(id));
  // A chat the seller has excluded from the folder stays out of it
  const refusedIds = uniqueNewIds.filter((id) => excluded.has(id) && !pinned.has(id) && !included.has(id));
  const candidateIds = uniqueNewIds.filter((id) => !pinned.has(id) && !included.has(id) && !excluded.has(id));
  if (!candidateIds.length) {
    return {
      addIds: [], evictIds: [], presentIds, overflowIds: refusedIds,
    };
  }

  const namedCount = new Set([...pinnedIds, ...includedIds]).size;
  const isNew = new Set(uniqueNewIds);
  // A dialog answered in again is among the new ones and is not the one to go
  const evictableIds = ownIds.filter((id) => included.has(id) && !pinned.has(id) && !isNew.has(id));

  // With a limit that got lower than the folder is, as after the end of Premium, Telegram takes no change
  // that leaves the folder over it, so the dialogs over the limit go out with the first change
  const neededCount = namedCount + candidateIds.length - limit;
  const evictIds = neededCount > 0 ? evictableIds.slice(0, neededCount) : [];
  const roomCount = limit - (namedCount - evictIds.length);
  if (roomCount <= 0) {
    // Taking dialogs out would make no room for a new one, so the folder is left as it is
    return {
      addIds: [], evictIds: [], presentIds, overflowIds: [...refusedIds, ...candidateIds],
    };
  }

  // When not all of them fit, the latest ones do
  const addIds = candidateIds.slice(-roomCount);
  const overflowIds = candidateIds.slice(0, candidateIds.length - addIds.length);

  return {
    addIds, evictIds, presentIds, overflowIds: [...refusedIds, ...overflowIds],
  };
}

// The folder as a tab shows it, by what the server keeps: the dialogs the folder of Telegram does not name
// are the ones this client adds to it
export function buildFolderView(folder?: GbFolder): GbFolderView {
  return {
    folderId: folder?.folder_id,
    extraChatIds: (folder?.chats || []).filter((chat) => !chat.in_telegram).map((chat) => String(chat.chat_id)),
  };
}
