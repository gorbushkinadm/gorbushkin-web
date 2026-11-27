import {
  createStore, delMany, entries, keys, set, type UseStore,
} from 'idb-keyval';

import { logGb } from './log';

const DB_NAME = 'gb-data';
const STORE_NAME = 'store';
const KEY_DATE_LENGTH = 15;
const KEY_COUNTER_LENGTH = 6;
// The journal is for looking back at the recent work, not an archive
const ENTRY_LIMIT = 500;

export type GbJournalEntry = {
  // The account the entry is about. The browser keeps one journal, and another account must not see it.
  userId: string;
  // Device clock in milliseconds, shown to the user only
  date: number;
  type: string;
  status?: string;
  notificationId?: number;
  peerId?: string;
  detail?: string;
};

const listeners = new Set<NoneToVoidFunction>();

let store: UseStore | undefined;
let counter = 0;

export function addJournalListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export async function addJournalEntry(userId: string | undefined, entry: Omit<GbJournalEntry, 'userId'>) {
  if (!userId) return;

  // Keys sort by time, the counter separates entries of the same millisecond
  const date = String(entry.date).padStart(KEY_DATE_LENGTH, '0');
  const key = `${date}-${String(counter++).padStart(KEY_COUNTER_LENGTH, '0')}`;

  try {
    await set(key, { ...entry, userId } satisfies GbJournalEntry, getStore());
    await trimJournal();
  } catch (err) {
    // The journal is auxiliary: a browser without IndexedDB must not break the flow that writes to it
    logGb('Journal write failed', err);
    return;
  }

  listeners.forEach((listener) => listener());
}

// The latest entries of the account, the newest first
export async function getJournalEntries(userId: string, limit: number) {
  try {
    const stored = await entries<string, unknown>(getStore());

    return stored
      .map(([, value]) => value)
      .filter((value): value is GbJournalEntry => isJournalEntry(value) && value.userId === userId)
      .slice(-limit)
      .reverse();
  } catch (err) {
    logGb('Journal read failed', err);
    return [];
  }
}

async function trimJournal() {
  const storedKeys = await keys<string>(getStore());
  if (storedKeys.length <= ENTRY_LIMIT) return;

  await delMany(storedKeys.slice(0, storedKeys.length - ENTRY_LIMIT), getStore());
}

// Opened on first use, so importing this module never touches IndexedDB
function getStore() {
  store ||= createStore(DB_NAME, STORE_NAME);
  return store;
}

function isJournalEntry(value: unknown): value is GbJournalEntry {
  if (typeof value !== 'object' || !value) return false;

  const { userId, date, type } = value as Partial<GbJournalEntry>;

  return typeof userId === 'string' && typeof date === 'number' && typeof type === 'string';
}
