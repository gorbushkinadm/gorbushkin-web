import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  data: new Map<string, unknown>(),
  shouldFail: false,
}));

// IndexedDB keeps the records sorted by key, which is what the journal relies on
vi.mock('idb-keyval', () => {
  const getSortedEntries = () => Array.from(mocks.data.entries()).sort(([a], [b]) => (a < b ? -1 : 1));
  const fail = () => {
    if (mocks.shouldFail) throw new Error('No IndexedDB');
  };

  return {
    createStore: () => ({}),
    set: (key: string, value: unknown) => {
      fail();
      mocks.data.set(key, value);
      return Promise.resolve();
    },
    keys: () => Promise.resolve(getSortedEntries().map(([key]) => key)),
    entries: () => {
      fail();
      return Promise.resolve(getSortedEntries());
    },
    delMany: (keys: string[]) => {
      keys.forEach((key) => mocks.data.delete(key));
      return Promise.resolve();
    },
  };
});
vi.mock('./log', () => ({ logGb: () => {} }));

const { addJournalEntry, addJournalListener, getJournalEntries } = await import('./journal');

const USER_ID = '7000000001';
const OTHER_USER_ID = '7000000002';
const NOW = Date.parse('2026-11-27T12:00:00Z');

beforeEach(() => {
  mocks.data.clear();
  mocks.shouldFail = false;
});

describe('Journal', () => {
  test('Returns the latest entries of the account, the newest first', async () => {
    for (let i = 1; i <= 5; i++) {
      await addJournalEntry(USER_ID, { date: NOW + i, type: 'autoreply', notificationId: i });
    }

    const entries = await getJournalEntries(USER_ID, 3);

    expect(entries.map(({ notificationId }) => notificationId)).toEqual([5, 4, 3]);
    expect(entries[0]).toEqual({
      userId: USER_ID, date: NOW + 5, type: 'autoreply', notificationId: 5,
    });
  });

  test('Keeps entries of one millisecond in the order they were written', async () => {
    await addJournalEntry(USER_ID, { date: NOW, type: 'autoreply', notificationId: 1 });
    await addJournalEntry(USER_ID, { date: NOW, type: 'autoreply', notificationId: 2 });

    expect((await getJournalEntries(USER_ID, 50)).map(({ notificationId }) => notificationId)).toEqual([2, 1]);
  });

  test('Shows an account only what is about it', async () => {
    await addJournalEntry(USER_ID, { date: NOW, type: 'bound' });
    await addJournalEntry(OTHER_USER_ID, { date: NOW + 1, type: 'bindingFailed' });

    expect(await getJournalEntries(USER_ID, 50)).toEqual([{ userId: USER_ID, date: NOW, type: 'bound' }]);
  });

  test('Writes nothing while no account is signed in', async () => {
    await addJournalEntry(undefined, { date: NOW, type: 'bound' });

    expect(mocks.data.size).toBe(0);
  });

  test('Keeps the last five hundred entries', async () => {
    for (let i = 1; i <= 503; i++) {
      await addJournalEntry(USER_ID, { date: NOW + i, type: 'autoreply', notificationId: i });
    }

    const entries = await getJournalEntries(USER_ID, 1000);

    expect(entries.length).toBe(500);
    expect(entries.at(-1)!.notificationId).toBe(4);
  });

  test('Skips records it cannot read', async () => {
    mocks.data.set('000000000000001-000000', 'garbage');
    mocks.data.set('000000000000002-000000', { date: NOW, type: 'autoreply' });
    await addJournalEntry(USER_ID, { date: NOW, type: 'bound' });

    expect((await getJournalEntries(USER_ID, 50)).length).toBe(1);
  });

  test('Tells its listeners about a new entry until they leave', async () => {
    const listener = vi.fn();
    const removeListener = addJournalListener(listener);

    await addJournalEntry(USER_ID, { date: NOW, type: 'bound' });
    expect(listener).toHaveBeenCalledTimes(1);

    removeListener();
    await addJournalEntry(USER_ID, { date: NOW + 1, type: 'bound' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('Never fails the flow that writes to it or reads it', async () => {
    const listener = vi.fn();
    addJournalListener(listener);
    mocks.shouldFail = true;

    await expect(addJournalEntry(USER_ID, { date: NOW, type: 'bound' })).resolves.toBeUndefined();
    expect(await getJournalEntries(USER_ID, 50)).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });
});
