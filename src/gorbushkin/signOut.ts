import { clearJournal, clearWholeJournal } from './journal';
import { getIsServiceActive } from './lifecycle';
import { forgetAccount, getDeviceId, getHasStoredValues } from './storage';

// What the module keeps for an account leaves the browser with the account.
//
// The token of the bot lets whoever has it read and change the seller's settings on the server, and the
// rest tells what the seller did here: the journal, the answered requests, the folder. Before this, all of
// it stayed in the browser after the account had signed out of Telegram, for whoever opened it next.
//
// A passcode lock is another thing: the account stays signed in behind the lock screen, the app sends no
// sign-out, and everything stays as it is. The service stops there because the tab is no longer the one
// the app works in, not because the account has left.
//
// The lock screen has a way out for a passcode that is forgotten: every account is signed out at once.
// The app clears the whole storage then, the module's keys with it, and sends no `signOut`. The journal
// is in a store of its own that the app knows nothing of, and it used to stay there, with the names of
// the buyers and what was written to them, for whoever signed in next.

// The account that is signing out while the service still runs for it in this tab
let leavingUserId: string | undefined;

// The app has been told to sign the account out: by the seller in the menu, or because the session was
// ended from another device. `userId` is the account as the state had it when that was said.
export function handleSignOut(userId: string | undefined) {
  if (!userId) return;

  // The service goes on for a moment, until the app has done with the account
  leavingUserId = getIsServiceActive() ? userId : undefined;
  forget(userId);
}

// The service has stopped. What it wrote on its way out for an account that was leaving goes too.
export function handleServiceStop() {
  if (!leavingUserId) return;

  forget(leavingUserId);
  leavingUserId = undefined;
}

// The account the service starts for has not left, whatever was noted before
export function handleServiceStart() {
  leavingUserId = undefined;
}

// The app has been told to sign every account out. The lock screen comes in the same bundle as the rest
// of the app, this module with it, so the handler is there on a page that opens locked as well. What a
// build from before this handler has left is removed when the module is next loaded
// (`forgetOrphanJournal`).
export function handleSignOutAll() {
  leavingUserId = undefined;
  void clearWholeJournal();
}

// Called once, when the module is loaded and before it has written anything. A browser where the
// module keeps no key at all is one it has never been loaded in, or one whose storage the app has cleared
// since: either way no account is left that the lines of the journal could be of.
//
// The id of the device is made right here, so that the browser keeps a key from this load on. It used to
// be made with the first request that names it, which an account that was never bound does not send:
// such a browser kept no key, and what the journal said of a binding that failed was gone with every
// reload of the page.
export function forgetOrphanJournal() {
  if (!getHasStoredValues()) void clearWholeJournal();
  getDeviceId();
}

function forget(userId: string) {
  forgetAccount(userId);
  void clearJournal(userId);
}
