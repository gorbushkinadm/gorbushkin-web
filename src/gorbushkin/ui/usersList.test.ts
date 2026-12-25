import { describe, expect, test } from 'vitest';

import type { GbClientUser } from '../types';

import { sortClientUsers } from './usersList';

function build(id: number, isOnline: boolean, seenAt: number, name = '', username = ''): GbClientUser {
  return {
    telegram_user_id: id,
    first_name: name,
    last_name: '',
    username,
    online: isOnline,
    seen_at: seenAt,
    first_seen_at: 1,
    paid: false,
    autoreply: { enabled: false, reason: 'disabled' },
    sent_today: 0,
  };
}

function getIds(users: GbClientUser[]) {
  return users.map((user) => user.telegram_user_id);
}

describe('Order of the users of the client', () => {
  test('Has those who are here first, by name, and then the rest by when they were here last', () => {
    expect(getIds(sortClientUsers([
      build(1, false, 100, 'Анна'),
      build(2, true, 900, 'Яков'),
      build(3, false, 300, 'Борис'),
      build(4, true, 950, 'Ёлка'),
      build(5, true, 990, 'Егор'),
    ]))).toEqual([5, 4, 2, 3, 1]);
  });

  // The time of the last request of an open client moves all the time, and the list is read every half a minute
  test('Keeps the places of those who are here from one reading to the next', () => {
    const first = sortClientUsers([build(1, true, 900, 'Анна'), build(2, true, 950, 'Борис')]);
    const second = sortClientUsers([build(2, true, 960, 'Борис'), build(1, true, 990, 'Анна')]);

    expect(getIds(second)).toEqual(getIds(first));
  });

  test('Orders namesakes and those without a name by what they have', () => {
    expect(getIds(sortClientUsers([
      build(9, true, 1, 'Иван'), build(7, true, 1, 'Иван'), build(8, true, 1, '', 'bob'),
    ]))).toEqual([8, 7, 9]);
    expect(getIds(sortClientUsers([build(6, false, 50), build(5, false, 50)]))).toEqual([5, 6]);
  });

  test('Leaves the list it is given as it was', () => {
    const users = [build(1, false, 100), build(2, true, 900)];

    sortClientUsers(users);

    expect(getIds(users)).toEqual([1, 2]);
  });
});
