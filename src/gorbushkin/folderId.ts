// The number Telegram knows the folder of the answers by.
//
// The app that makes a folder picks the number, from 2 to 254, and Telegram keeps no other mark of a folder
// that would stay with it: no date, no key. Once the folder is removed its number is free, and the next
// folder the seller makes may get it. As the sources of the apps stood in December 2026, Android and Desktop
// take the first free number from 2, the web apps the one after the greatest, and iPhone and the apps built
// on TDLib any free one by lot.
//
// The client took the first free one as well, which is the one Android and Desktop give out again. So the
// kept number alone did not tell the folder of the answers from one the seller made after removing it, and
// its name and its chats had to. From 100 up nobody counts: an account has a few dozen folders at the very
// most. Only those that go by lot can hit such a number, once in some two hundred and fifty new folders.
//
// Not from the top of the range: the web apps go one up from the greatest number there is, and would leave
// the range with the next folder.
const FIRST_ID = 100;

// The number for a new folder, by those the account has in use
export function pickFolderId(usedIds: Iterable<number>) {
  const used = new Set(usedIds);
  let id = FIRST_ID;
  while (used.has(id)) id++;

  return id;
}

// Whether a kept number tells the folder by itself. The folders made before the numbers began at 100 stay
// where they are, and are told by their name and their chats as before.
export function getIsKnownById(id: number) {
  return id >= FIRST_ID;
}
