import type { GbClientUser } from '../types';

import { getClientUserName } from './labels';

// Who is here now goes first, by name: the list is read anew while it is looked at, and in the order of the
// last request, which the server gives, those who are here would change places with every reading. The rest
// go by when they were here last, the latest first, and stay where they are.
export function sortClientUsers(users: GbClientUser[]) {
  const { compare } = new Intl.Collator('ru');

  return [...users].sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (!a.online && a.seen_at !== b.seen_at) return b.seen_at - a.seen_at;

    return compare(getClientUserName(a), getClientUserName(b)) || a.telegram_user_id - b.telegram_user_id;
  });
}
