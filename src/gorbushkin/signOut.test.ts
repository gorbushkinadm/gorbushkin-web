import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

const USER_ID = '1000';

const mocks = vi.hoisted(() => ({
  clearJournal: vi.fn(),
  forgetAccount: vi.fn(),
  isServiceActive: false,
}));

vi.mock('./journal', () => ({ clearJournal: mocks.clearJournal }));
vi.mock('./lifecycle', () => ({ getIsServiceActive: () => mocks.isServiceActive }));
vi.mock('./storage', () => ({ forgetAccount: mocks.forgetAccount }));

// What is noted about an account that is leaving is the module's own, so every case loads it anew
async function load() {
  vi.resetModules();

  return import('./signOut');
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.isServiceActive = false;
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
