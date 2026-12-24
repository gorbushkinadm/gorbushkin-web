import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

const USER_ID = '1000';

const mocks = vi.hoisted(() => ({
  clearJournal: vi.fn(),
  clearWholeJournal: vi.fn(),
  forgetAccount: vi.fn(),
  getDeviceId: vi.fn(),
  hasStoredValues: true,
  isServiceActive: false,
  // What was asked of the storage, in the order it was asked
  order: [] as string[],
}));

vi.mock('./journal', () => ({ clearJournal: mocks.clearJournal, clearWholeJournal: mocks.clearWholeJournal }));
vi.mock('./lifecycle', () => ({ getIsServiceActive: () => mocks.isServiceActive }));
vi.mock('./storage', () => ({
  forgetAccount: mocks.forgetAccount,
  getDeviceId: mocks.getDeviceId,
  getHasStoredValues: () => {
    mocks.order.push('getHasStoredValues');

    return mocks.hasStoredValues;
  },
}));

// What is noted about an account that is leaving is the module's own, so every case loads it anew
async function load() {
  vi.resetModules();

  return import('./signOut');
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.isServiceActive = false;
  mocks.hasStoredValues = true;
  mocks.order.length = 0;
  mocks.getDeviceId.mockImplementation(() => {
    mocks.order.push('getDeviceId');

    return 'device';
  });
});

describe('An account that signs out of Telegram', () => {
  // The token of the bot, the journal and the rest stayed in the browser for whoever opened it next
  test('Takes what the module kept for it out of the browser', async () => {
    const { handleSignOut } = await load();

    handleSignOut(USER_ID);

    expect(mocks.forgetAccount.mock.calls).toEqual([[USER_ID]]);
    expect(mocks.clearJournal.mock.calls).toEqual([[USER_ID]]);
  });

  test('Is nobody to forget when no account is signed in', async () => {
    const { handleSignOut } = await load();

    handleSignOut(undefined);

    expect(mocks.forgetAccount).not.toHaveBeenCalled();
    expect(mocks.clearJournal).not.toHaveBeenCalled();
  });

  // The service goes on until the app has done with the account, and may write meanwhile
  test('Is forgotten once more when the service that ran for it has stopped', async () => {
    const { handleServiceStop, handleSignOut } = await load();
    mocks.isServiceActive = true;
    handleSignOut(USER_ID);

    handleServiceStop();
    expect(mocks.forgetAccount.mock.calls).toEqual([[USER_ID], [USER_ID]]);
    expect(mocks.clearJournal).toHaveBeenCalledTimes(2);

    // And only once more
    handleServiceStop();
    expect(mocks.forgetAccount).toHaveBeenCalledTimes(2);
  });

  // The tab stops being the one the app works in: a passcode lock, another tab taking over
  test('A service that stops for any other reason forgets nobody', async () => {
    const { handleServiceStop } = await load();
    mocks.isServiceActive = true;

    handleServiceStop();

    expect(mocks.forgetAccount).not.toHaveBeenCalled();
    expect(mocks.clearJournal).not.toHaveBeenCalled();
  });

  test('An account that has signed in again is not forgotten when its service stops later', async () => {
    const { handleServiceStart, handleServiceStop, handleSignOut } = await load();
    // The service was not running in this tab when the account signed out
    handleSignOut(USER_ID);
    mocks.isServiceActive = true;
    handleSignOut(USER_ID);
    mocks.forgetAccount.mockClear();

    handleServiceStart();
    handleServiceStop();

    expect(mocks.forgetAccount).not.toHaveBeenCalled();
  });

  test('A sign-out in a tab without the service leaves nothing to forget later', async () => {
    const { handleServiceStop, handleSignOut } = await load();
    handleSignOut(USER_ID);
    mocks.forgetAccount.mockClear();

    handleServiceStop();

    expect(mocks.forgetAccount).not.toHaveBeenCalled();
  });
});

// The lock screen has a way out for a passcode that is forgotten. The app clears its whole storage then,
// and sends no `signOut`: the journal, kept in a store of its own, stayed there with the names of the
// buyers and what was written to them, for whoever signed in next.
describe('Every account signed out at once', () => {
  test('Takes the journal of every account with it', async () => {
    const { handleSignOutAll } = await load();

    handleSignOutAll();

    expect(mocks.clearWholeJournal).toHaveBeenCalledTimes(1);
    // The keys of the module go with the rest of the storage, which the app clears itself
    expect(mocks.forgetAccount).not.toHaveBeenCalled();
  });

  test('Leaves nobody to forget when the service stops after it', async () => {
    const { handleServiceStop, handleSignOut, handleSignOutAll } = await load();
    mocks.isServiceActive = true;
    handleSignOut(USER_ID);
    mocks.forgetAccount.mockClear();

    handleSignOutAll();
    handleServiceStop();

    expect(mocks.forgetAccount).not.toHaveBeenCalled();
  });
});

// A page that opens on its lock screen loads nothing of the module, so nothing hears of the sign-out
// there. What it leaves is found the next time the module is loaded.
describe('A journal nobody is left to read', () => {
  test('Is removed when the browser keeps nothing else of the module', async () => {
    const { forgetOrphanJournal } = await load();
    mocks.hasStoredValues = false;

    forgetOrphanJournal();

    expect(mocks.clearWholeJournal).toHaveBeenCalledTimes(1);
  });

  test('Is left alone while the browser keeps anything of the module', async () => {
    const { forgetOrphanJournal } = await load();

    forgetOrphanJournal();

    expect(mocks.clearWholeJournal).not.toHaveBeenCalled();
  });

  // An account that was never bound sends no request that names the device, so its browser kept no key
  // of the module: what the journal said of a binding that failed was removed with every reload
  test.each([true, false])(
    'The browser keeps a key of the module from that load on (kept one before: %s)',
    async (hasStoredValues) => {
      const { forgetOrphanJournal } = await load();
      mocks.hasStoredValues = hasStoredValues;

      forgetOrphanJournal();

      expect(mocks.getDeviceId).toHaveBeenCalledTimes(1);
      // The look comes first: the key made here is not what it finds
      expect(mocks.order).toEqual(['getHasStoredValues', 'getDeviceId']);
    },
  );
});
