import { clearJournal } from './journal';
import { getIsServiceActive } from './lifecycle';
import { forgetAccount } from './storage';

// What the module keeps for an account leaves the browser with the account.
//
// The token of the bot lets whoever has it read and change the seller's settings on the server, and the
// rest tells what the seller did here: the journal, the answered requests, the folder. Before this, all of
// it stayed in the browser after the account had signed out of Telegram, for whoever opened it next.
//
// A passcode lock is another thing: the account stays signed in behind the lock screen, the app sends no
// sign-out, and everything stays as it is. The service stops there because the tab is no longer the one
// the app works in, not because the account has left.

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

function forget(userId: string) {
  forgetAccount(userId);
  void clearJournal(userId);
}
