import { bindWithToken } from './binding';
import { logGb } from './log';

const DEV_AUTH_PARAM = 'gb_auth';
// Compared in place, so that a production build drops everything below as dead code
const IS_DEV_BUILD = import.meta.env.TG_APP_ENV === 'development';

// Read when the module loads: the token is one-time, so it leaves the address at once
const devAuthToken = IS_DEV_BUILD ? takeDevAuthToken() : undefined;
let isExchanged = false;

// A development build takes a login token from the address, `?gb_auth=<token>`.
// A local server has its own storage of tokens, which the real bot cannot fill.
export async function exchangeDevAuthToken() {
  if (!IS_DEV_BUILD || !devAuthToken || isExchanged) return;

  isExchanged = true;
  logGb('Dev auth token exchanged', await bindWithToken(devAuthToken));
}

function takeDevAuthToken() {
  const url = new URL(window.location.href);
  const token = url.searchParams.get(DEV_AUTH_PARAM);
  if (!token) return undefined;

  url.searchParams.delete(DEV_AUTH_PARAM);
  window.history.replaceState(window.history.state, '', url);

  return token;
}
