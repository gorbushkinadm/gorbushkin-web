import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

// What the question before the tab is closed takes for granted about the app, held to the app's own code:
// the file that settles which tab of an account holds the connection with Telegram is the real one here.
//
// The tab that holds a lock of the browser holds the connection. A page lets the lock go, and tells the
// other tabs that it is gone, when it goes. Up to 13.0.5 of upstream it told them as soon as the browser
// announced that it might go, and a seller who answered the question with "stay" was left in a tab the
// others had written off; the module moved that word to the going of the page itself. Put back on the
// announcement, by upstream or by the module, the word would now give the lock away in a tab that stays
// and goes on answering, and the next tab would connect to Telegram next to it.

const mocks = vi.hoisted(() => ({ isAnswering: true }));

vi.mock('../global', () => ({
  getActions: () => ({ onTabFocusChange: () => {}, showNotification: () => {} }),
}));
vi.mock('./answering', () => ({ getIsAnswering: () => mocks.isAnswering }));
vi.mock('./serverState', () => ({ getServerConfig: () => ({ autoreply: {} }) }));

// Longer than the page waits to see whether it has stayed
const STAY_MS = 600;

type TabMessage = { tokenDied?: number };
type AddListenerArgs = Parameters<typeof window.addEventListener>;

// What the tab has told the other tabs of the account
let told: TabMessage[];
// The locks of the browser this page holds
let heldLocks: Set<string>;
// Listeners of the window that the files under test have added: they outlive a test otherwise
let addedListeners: AddListenerArgs[];

// Every channel between the tabs of the app: nobody is at the other end
class FakeChannel {
  onmessage: unknown;

  postMessage(message: TabMessage) {
    told.push(message);
  }

  addEventListener() {}

  removeEventListener() {}

  close() {}
}

// The only page of the browser: it is granted the lock it asks for, and holds it until what it has
// answered with is settled
const locks = {
  request: async (name: string, options: unknown, callback: () => unknown) => {
    await Promise.resolve();
    heldLocks.add(name);

    try {
      return await callback();
    } finally {
      heldLocks.delete(name);
    }
  },
};

// The page is loaded and takes its role, in the order of `src/index.tsx`, and the service of the answers
// starts in it
async function open() {
  const role = await import('../util/establishMultitabRole');
  const guard = await import('./closeGuard');

  await role.requestMasterLock();
  role.establishMultitabRole();
  guard.startCloseGuard();

  return { ...role, ...guard };
}

// The browser is about to leave the page. The answer is whether the page has asked it to ask the seller first.
function announceLeaving() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);

  return event.defaultPrevented;
}

function leave() {
  window.dispatchEvent(new Event('pagehide'));
}

function settle() {
  return vi.advanceTimersByTimeAsync(STAY_MS);
}

function countGone() {
  return told.filter(({ tokenDied }) => tokenDied !== undefined).length;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  mocks.isAnswering = true;
  told = [];
  heldLocks = new Set();
  addedListeners = [];

  vi.stubGlobal('BroadcastChannel', FakeChannel);
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { hasBeenActive: true } });

  const addListener = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((...args: AddListenerArgs) => {
    addedListeners.push(args);
    addListener(...args);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  addedListeners.forEach((args) => window.removeEventListener(...args));
  Reflect.deleteProperty(navigator, 'locks');
  Reflect.deleteProperty(navigator, 'userActivation');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('The tab the answers go from, for the other tabs of the app', () => {
  test('Holds the connection with Telegram', async () => {
    const tab = await open();

    expect(tab.isCurrentTabMaster()).toBe(true);
    expect(heldLocks.size).toBe(1);
    expect(countGone()).toBe(0);
  });

  test('Keeps it when the seller is asked and stays', async () => {
    const tab = await open();

    expect(announceLeaving()).toBe(true);
    await settle();

    expect(countGone(), 'the tab that stays has told the others that it is gone').toBe(0);
    expect(heldLocks.size, 'the tab that stays has let the lock of the connection go').toBe(1);
    expect(tab.isCurrentTabMaster()).toBe(true);
  });

  // A click on a phone number in a chat is announced like a departure, and the page stays
  test('Keeps it when the browser announces a departure nobody is asked about', async () => {
    const tab = await open();
    mocks.isAnswering = false;

    expect(announceLeaving()).toBe(false);
    await settle();

    expect(countGone()).toBe(0);
    expect(heldLocks.size).toBe(1);
    expect(tab.isCurrentTabMaster()).toBe(true);
  });

  // The module used to hand the word back to the announcement when the service stopped in the tab
  test('Keeps it when the service has stopped in the tab and the browser announces a departure', async () => {
    const tab = await open();
    tab.stopCloseGuard();

    announceLeaving();
    await settle();

    expect(countGone(), 'the tab that stays has told the others that it is gone').toBe(0);
    expect(heldLocks.size, 'the tab that stays has let the lock of the connection go').toBe(1);
    expect(tab.isCurrentTabMaster()).toBe(true);
  });

  test('Keeps it through one service after another', async () => {
    const tab = await open();
    tab.stopCloseGuard();
    tab.startCloseGuard();
    tab.stopCloseGuard();
    tab.startCloseGuard();

    announceLeaving();
    await settle();

    expect(countGone()).toBe(0);
    expect(heldLocks.size).toBe(1);
  });
});

describe('The tab the answers went from, once its page goes', () => {
  test('Is given up for gone once, and lets the connection go to the next tab', async () => {
    await open();

    announceLeaving();
    leave();
    await settle();

    expect(countGone()).toBe(1);
    expect(heldLocks.size).toBe(0);
  });

  test('Is given up when it goes after the seller has stayed once', async () => {
    await open();

    announceLeaving();
    await settle();
    announceLeaving();
    leave();
    await settle();

    expect(countGone()).toBe(1);
    expect(heldLocks.size).toBe(0);
  });

  // A phone closes a page without the announcement
  test('Is given up when it goes unannounced', async () => {
    await open();

    leave();
    await settle();

    expect(countGone()).toBe(1);
    expect(heldLocks.size).toBe(0);
  });

  test('Is given up when the service has stopped in it before', async () => {
    const tab = await open();
    tab.stopCloseGuard();

    leave();
    await settle();

    expect(countGone()).toBe(1);
    expect(heldLocks.size).toBe(0);
  });
});
