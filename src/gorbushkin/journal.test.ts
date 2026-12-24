import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  data: new Map<string, unknown>(),
  shouldFail: false,
  // How far the clock of the device is ahead of the real time, in milliseconds
  lead: 0,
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
    clear: () => {
      fail();
      mocks.data.clear();
      return Promise.resolve();
    },
  };
});
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./clock', () => ({ getDeviceClockLead: () => mocks.lead }));

const {
  addJournalEntry, addJournalListener, clearJournal, clearWholeJournal, getJournalEntries, getJournalMoment,
} = await import('./journal');

const USER_ID = '7000000001';
const OTHER_USER_ID = '7000000002';
const NOW = Date.parse('2026-11-27T12:00:00Z');
const HOUR_MS = 60 * 60 * 1000;

beforeEach(() => {
  mocks.data.clear();
  mocks.shouldFail = false;
  mocks.lead = 0;
});

describe('Journal', () => {
  test('Returns the latest entries of the account, the newest first', async () => {
    for (let i = 1; i <= 5; i++) {
      await addJournalEntry(USER_ID, { date: NOW + i, type: 'autoreply', notificationId: i });
    }

    const entries = await getJournalEntries(USER_ID, 3);

    expect(entries.map(({ notificationId }) => notificationId)).toEqual([5, 4, 3]);
    expect(entries[0]).toEqual({
      userId: USER_ID, date: NOW + 5, type: 'autoreply', notificationId: 5, lead: 0,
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

    expect(await getJournalEntries(USER_ID, 50)).toEqual([{
      userId: USER_ID, date: NOW, type: 'bound', lead: 0,
    }]);
  });

  test('Writes how far the clock of the device was off, to the second, and keeps its own order', async () => {
    // A laptop set ten hours ahead: its entries are dated ten hours ahead, and say so
    mocks.lead = 10 * HOUR_MS + 400;
    await addJournalEntry(USER_ID, { date: NOW + 10 * HOUR_MS, type: 'autoreply', notificationId: 1 });
    // Its clock has been put right since
    mocks.lead = 1300;
    await addJournalEntry(USER_ID, { date: NOW + 5000, type: 'autoreply', notificationId: 2 });

    const entries = await getJournalEntries(USER_ID, 50);

    // By the clock of the device, as they are kept: an entry is not moved once it is written
    expect(entries.map(({ notificationId, lead }) => [notificationId, lead]))
      .toEqual([[1, 10 * HOUR_MS], [2, 1000]]);
    expect(entries.map((entry) => getJournalMoment(entry, 0))).toEqual([NOW, NOW + 4000]);
  });

  test('Reads an entry that names no lead by the lead the device has now', () => {
    // Written before the journal knew of the lead, by the same device
    expect(getJournalMoment({ date: NOW + 10 * HOUR_MS }, 10 * HOUR_MS)).toBe(NOW);
    expect(getJournalMoment({ date: NOW }, 0)).toBe(NOW);
    // The lead of an entry is its own, whatever the device shows now
    expect(getJournalMoment({ date: NOW + 10 * HOUR_MS, lead: 10 * HOUR_MS }, 0)).toBe(NOW);
    expect(getJournalMoment({ date: NOW, lead: 0 }, 10 * HOUR_MS)).toBe(NOW);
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

describe('Journal of an account that signs out', () => {
  // What the seller did here is not left for whoever opens the browser next
  test('Is removed from the browser, and the journal of another account stays', async () => {
    await addJournalEntry(USER_ID, { date: NOW, type: 'bound' });
    await addJournalEntry(OTHER_USER_ID, { date: NOW + 1, type: 'bound' });
    await addJournalEntry(USER_ID, { date: NOW + 2, type: 'autoreply', notificationId: 1 });
    mocks.data.set('000000000000001-000000', 'garbage');
    const listener = vi.fn();
    const removeListener = addJournalListener(listener);

    await clearJournal(USER_ID);

    expect(await getJournalEntries(USER_ID, 50)).toEqual([]);
    expect((await getJournalEntries(OTHER_USER_ID, 50)).length).toBe(1);
    // What cannot be read is nobody's, and is trimmed with the rest in its time
    expect(mocks.data.size).toBe(2);
    expect(listener).toHaveBeenCalledTimes(1);
    removeListener();
  });

  test('Is nothing to remove when the account has written none, and nobody is told', async () => {
    await addJournalEntry(OTHER_USER_ID, { date: NOW, type: 'bound' });
    const listener = vi.fn();
    const removeListener = addJournalListener(listener);

    await clearJournal(USER_ID);

    expect(mocks.data.size).toBe(1);
    expect(listener).not.toHaveBeenCalled();
    removeListener();
  });

  test('Never fails the sign-out', async () => {
    await addJournalEntry(USER_ID, { date: NOW, type: 'bound' });
    mocks.shouldFail = true;

    await expect(clearJournal(USER_ID)).resolves.toBeUndefined();
  });
});

// The app clears its storage and knows nothing of this store
describe('Journal of a browser every account has left at once', () => {
  test('Is removed whole, what cannot be read included, and whoever shows it is told', async () => {
    await addJournalEntry(USER_ID, { date: NOW, type: 'autoreply', notificationId: 1 });
    await addJournalEntry(OTHER_USER_ID, { date: NOW + 1, type: 'autoreply', notificationId: 2 });
    mocks.data.set('broken', 'not an entry');
    const listener = vi.fn();
    const removeListener = addJournalListener(listener);

    await clearWholeJournal();

    expect(mocks.data.size).toBe(0);
    expect(await getJournalEntries(USER_ID)).toEqual([]);
    expect(await getJournalEntries(OTHER_USER_ID)).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
    removeListener();
  });

  test('Never fails the sign-out', async () => {
    await addJournalEntry(USER_ID, { date: NOW, type: 'autoreply', notificationId: 1 });
    mocks.shouldFail = true;

    await expect(clearWholeJournal()).resolves.toBeUndefined();
  });
});
