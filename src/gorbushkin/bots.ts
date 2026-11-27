import type { GlobalState } from '../global/types';

import { GB_BOT_USERNAMES } from './config';
import { isUserBot } from '../global/helpers';
import { selectUser } from '../global/selectors';

// The bots are recognized by their usernames, as the build names them, and never by what a message says
export function selectIsGbBot(global: GlobalState, userId: string) {
  const user = selectUser(global, userId);
  if (!user || !isUserBot(user)) return false;

  return Boolean(user.usernames?.some(({ username }) => GB_BOT_USERNAMES.includes(username.toLowerCase())));
}
