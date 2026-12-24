import {
  clear, createStore, delMany, entries, keys, set, type UseStore,
} from 'idb-keyval';

import { getDeviceClockLead } from './clock';
import { logGb } from './log';

const DB_NAME = 'gb-data';
const STORE_NAME = 'store';
const KEY_DATE_LENGTH = 15;
const KEY_COUNTER_LENGTH = 6;
// The journal is for looking back at the recent work, not an archive
const ENTRY_LIMIT = 500;
const SECOND_MS = 1000;

export type GbJournalEntry = {
  // The account the entry is about. The browser keeps one journal, and another account must not see it.
  userId: string;
  // Device clock in milliseconds. The entries are kept in its order, whatever it shows.
  date: number;
  // How far that clock was ahead of the real time when the entry was written, in milliseconds. The
  // journal shows `date` less this: a laptop whose clock is hours off still writes when a thing happened.
  // Absent from the entries written before the journal showed the time of Moscow.
  lead?: number;
  type: string;
  status?: string;
  notificationId?: number;
  peerId?: string;
  // A moment the entry names, in milliseconds of the real time: the end of a limit @SpamBot has told
  until?: number;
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

export async function addJournalEntry(userId: string | undefined, entry: Omit<GbJournalEntry, 'userId' | 'lead'>) {
  if (!userId) return;

  // To the second: the clock the lead is measured by is told in whole seconds
  const lead = Math.round(getDeviceClockLead() / SECOND_MS) * SECOND_MS;

  // Keys sort by time, the counter separates entries of the same millisecond
  const date = String(entry.date).padStart(KEY_DATE_LENGTH, '0');
  const key = `${date}-${String(counter++).padStart(KEY_COUNTER_LENGTH, '0')}`;

  try {
    await set(key, { ...entry, userId, lead } satisfies GbJournalEntry, getStore());
    await trimJournal();
  } catch (err) {
    // The journal is auxiliary: a browser without IndexedDB must not break the flow that writes to it
    logGb('Journal write failed', err);
    return;
  }

  listeners.forEach((listener) => listener());
}

// The latest entries of the account, the newest first
// When the entry was written, by the real time. An entry that names no lead was written by this device
// all the same, so the lead the device has now stands in for it.
export function getJournalMoment({ date, lead }: Pick<GbJournalEntry, 'date' | 'lead'>, currentLead: number) {
  return date - (lead ?? currentLead);
}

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

// The account has signed out of Telegram in this browser. What it did here is not left for whoever opens
// the browser next.
export async function clearJournal(userId: string) {
  try {
    const stored = await entries<string, unknown>(getStore());
    const ownKeys = stored
      .filter(([, value]) => isJournalEntry(value) && value.userId === userId)
      .map(([key]) => key);
    if (!ownKeys.length) return;

    await delMany(ownKeys, getStore());
  } catch (err) {
    logGb('Journal clear failed', err);
    return;
  }

  listeners.forEach((listener) => listener());
}

// Every account has left the browser at once: whatever the journal holds is of one of them
export async function clearWholeJournal() {
  try {
    await clear(getStore());
  } catch (err) {
    logGb('Journal clear failed', err);
    return;
  }

  listeners.forEach((listener) => listener());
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
