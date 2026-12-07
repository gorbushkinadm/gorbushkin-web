// The lists of chats a folder of Telegram is made of, and one change of them.
//
// Telegram saves a folder whole, so every change is "read the lists, change them, save them". A chat that is
// in the folder already keeps the peer Telegram itself names it by: this session may not have the key of
// that chat, and a list built anew from what the session knows would silently lose it.

export type FolderEntry<T> = {
  id: string;
  peer: T;
};

// A chat to put into the folder. Without a peer it can only be moved between the lists it is in already.
export type NewFolderEntry<T> = {
  id: string;
  peer?: T;
};

export type FolderLists<T> = {
  pinned: FolderEntry<T>[];
  included: FolderEntry<T>[];
  excluded: FolderEntry<T>[];
};

export type FolderListsChange<T> = {
  // Named among the included chats, unless the folder names them already
  add?: NewFolderEntry<T>[];
  // Made the first of the pinned chats
  pin?: NewFolderEntry<T>[];
  // Moved from the pinned chats to the first of the included ones
  unpinIds?: string[];
  // Taken out of the included chats to make room. A chat that got pinned meanwhile stays.
  evictIds?: string[];
  // Taken out of the folder wherever it names them
  removeIds?: string[];
};

export function changeFolderLists<T>(lists: FolderLists<T>, change: FolderListsChange<T>): FolderLists<T> {
  const removedIds = new Set(change.removeIds);
  const evictedIds = new Set(change.evictIds);
  const unpinnedIds = new Set(change.unpinIds);
  const namedById = new Map([...lists.included, ...lists.pinned].map((entry) => [entry.id, entry]));

  const pinned = lists.pinned.filter(({ id }) => !removedIds.has(id) && !unpinnedIds.has(id));
  const pinnedIds = new Set(pinned.map(({ id }) => id));

  (change.pin || []).forEach(({ id, peer: newPeer }) => {
    if (pinnedIds.has(id) || removedIds.has(id)) return;

    const peer = namedById.get(id)?.peer ?? newPeer;
    if (peer === undefined) return;

    pinned.unshift({ id, peer });
    pinnedIds.add(id);
  });

  // Some apps name a pinned chat among the included ones too. Here a chat is in one list, as the apps of
  // Telegram itself keep it, so that it is not counted twice against the limit of a folder.
  const included: FolderEntry<T>[] = [];
  const includedIds = new Set<string>();
  [
    ...lists.pinned.filter(({ id }) => unpinnedIds.has(id)),
    ...lists.included.filter(({ id }) => !evictedIds.has(id)),
  ].forEach((entry) => {
    if (removedIds.has(entry.id) || pinnedIds.has(entry.id) || includedIds.has(entry.id)) return;

    included.push(entry);
    includedIds.add(entry.id);
  });

  (change.add || []).forEach(({ id, peer }) => {
    if (peer === undefined || pinnedIds.has(id) || includedIds.has(id) || removedIds.has(id)) return;

    included.push({ id, peer });
    includedIds.add(id);
  });

  // Telegram ignores an exclusion of a chat the folder names, so it is not kept either
  const excluded = lists.excluded.filter(({ id }) => !pinnedIds.has(id) && !includedIds.has(id));

  return { pinned, included, excluded };
}
