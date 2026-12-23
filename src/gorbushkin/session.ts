import { getGlobal } from '../global';

import type { GbClientConfig } from './types';

import { renewAuthToken } from './backend';
import { getElapsed } from './elapsed';
import { logGb } from './log';
import {
  getIsJwtOfLink, getJwt, getJwtIssuedAt, setJwt,
} from './storage';

// How long the binding to the bot lasts.
//
// The server gives a token for a number of days and refuses it after them. A client that is in use
// should not lose its binding to that: the app of Telegram itself signs an account out only after months
// without a visit. So a server that renews tokens (it names `session` in its config) is asked for a new
// one once a day, by the tab of the service: the binding then ends only when the client has not been
// opened for as long as a token lasts.
//
// A token that came by a link of `/login` is the site's, and the site gives its tokens for a month. The
// renewal answers with a token of the client's whatever it was asked with, so such a token is renewed
// right after the sign-in: left to the next day, a seller who binds this way and closes the page within
// the day would be bound for a month.

const DAY_MS = 24 * 60 * 60 * 1000;
// A renewal that failed is asked for again after this long, and not with every config the tab reads,
// which is every few minutes: a server that refuses it, as it does for an account that was deleted,
// would be asked all day
const RETRY_GAP_MS = 60 * 60 * 1000;

let isRenewing = false;
// `performance.now()` before which no renewal is asked for
let retryAt: number | undefined;

// Called with every config the tab of the service reads. A renewal that fails changes nothing: the
// token that is kept goes on working, and a later config asks again.
export async function renewSession(config: GbClientConfig) {
  const { currentUserId } = getGlobal();
  if (!config.session || isRenewing || !currentUserId) return;

  const token = getJwt(currentUserId);
  if (!token) return;

  // A token an older build has kept came without the time it was given at, and may be about to run out
  const issuedAt = getJwtIssuedAt(currentUserId);
  const isFresh = issuedAt !== undefined && getElapsed(issuedAt) < DAY_MS;
  if (isFresh && !getIsJwtOfLink(currentUserId)) return;
  if (retryAt !== undefined && performance.now() < retryAt) return;

  isRenewing = true;
  try {
    const auth = await renewAuthToken();
    retryAt = undefined;
    // The token belongs to the account that is open here, and replaces the one it was asked with: a
    // binding that was made anew meanwhile is the newer of the two
    const isSameAccount = String(auth.telegram_user_id) === currentUserId
      && getGlobal().currentUserId === currentUserId;
    if (isSameAccount && getJwt(currentUserId) === token) setJwt(currentUserId, auth.token);
  } catch (err) {
    logGb('Token not renewed', err);
    retryAt = performance.now() + RETRY_GAP_MS;
  } finally {
    isRenewing = false;
  }
}
