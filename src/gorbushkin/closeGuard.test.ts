import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import { startCloseGuard, stopCloseGuard } from './closeGuard';

const NOTICE = 'Автоответы отключатся при закрытии этой вкладки';
const MULTITAB_KEY = 'tt-multitab_1';
const PAGE_URL = 'https://chat.example/';
// Longer than the page waits to see whether it has stayed
const STAY_MS = 600;

const mocks = vi.hoisted(() => ({
  isAnswering: true,
  onTabFocusChange: vi.fn(),
  showNotification: vi.fn(),
  signalTokenDead: vi.fn(),
}));

vi.mock('../global', () => ({
  getActions: () => ({ onTabFocusChange: mocks.onTabFocusChange, showNotification: mocks.showNotification }),
}));
vi.mock('../util/establishMultitabRole', () => ({ signalTokenDead: mocks.signalTokenDead }));
vi.mock('../util/multiaccount', () => ({ MULTITAB_STORAGE_KEY: 'tt-multitab_1' }));
vi.mock('./answering', () => ({ getIsAnswering: () => mocks.isAnswering }));

let navigation: EventTarget;

// The browser is about to leave the page. The answer is whether the page has asked it to ask the seller first.
function announceLeaving() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);

  return event.defaultPrevented;
}

function leave() {
  window.dispatchEvent(new Event('pagehide'));
}

function press(init: KeyboardEventInit) {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
}

function navigate(url: string, navigationType = 'push') {
  navigation.dispatchEvent(Object.assign(new Event('navigate'), { navigationType, destination: { url } }));
}

function setTouched(isTouched: boolean) {
  vi.stubGlobal('navigator', { userActivation: { hasBeenActive: isTouched } });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.isAnswering = true;
  navigation = new EventTarget();
  vi.stubGlobal('navigation', navigation);
  setTouched(true);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  localStorage.setItem(MULTITAB_KEY, '1');
  // As the app does once the tabs have settled which of them is the master one
  window.addEventListener('beforeunload', mocks.signalTokenDead);
  startCloseGuard();
});

afterEach(() => {
  stopCloseGuard();
  window.removeEventListener('beforeunload', mocks.signalTokenDead);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('Closing the tab the answers go from', () => {
  test('Is asked about while the answers go out', () => {
    expect(announceLeaving()).toBe(true);
  });

  test('Is asked about every time', () => {
    announceLeaving();
    vi.advanceTimersByTime(STAY_MS);

    expect(announceLeaving()).toBe(true);
  });

  // Switched off, or on and held back by a pause of Telegram, by the hours, by a lost connection: closing
  // the tab takes no answer away at that moment
  test('Is not asked about while no answers go out', () => {
    mocks.isAnswering = false;

    expect(announceLeaving()).toBe(false);
  });

  test('Goes by that very moment: a pause that is over is asked about again', () => {
    mocks.isAnswering = false;
    announceLeaving();
    mocks.isAnswering = true;

    expect(announceLeaving()).toBe(true);
  });

  test('Is not asked about once the service has stopped in the tab', () => {
    stopCloseGuard();

    expect(announceLeaving()).toBe(false);
  });

  test('Is asked about by a browser that does not tell a page where it goes', () => {
    stopCloseGuard();
    vi.stubGlobal('navigation', undefined);
    startCloseGuard();

    expect(announceLeaving()).toBe(true);
  });
});

describe('What takes no answers away is not asked about', () => {
  test.each([
    ['the page reloads itself', () => navigate(PAGE_URL, 'reload')],
    ['a phone number is pressed in a chat', () => navigate('tel:+70000000000')],
    ['an address of mail is pressed', () => navigate('mailto:somebody@example.com')],
    ['F5 is pressed', () => press({ code: 'F5' })],
    ['Ctrl+R is pressed, whatever the layout is', () => press({ code: 'KeyR', key: 'к', ctrlKey: true })],
    ['Cmd+R is pressed', () => press({ code: 'KeyR', metaKey: true })],
  ])('%s', (_, act) => {
    act();

    expect(announceLeaving()).toBe(false);
  });

  test.each([
    ['another page is opened in the tab', () => navigate('https://chat.example/?account=2', 'replace')],
    ['the letter of the shortcut is typed', () => press({ code: 'KeyR' })],
    ['another shortcut is pressed', () => press({ code: 'KeyW', metaKey: true })],
  ])('And what does is: %s', (_, act) => {
    act();

    expect(announceLeaving()).toBe(true);
  });

  test('Once, and only right away', () => {
    press({ code: 'F5' });
    vi.advanceTimersByTime(1500);
    expect(announceLeaving()).toBe(true);

    navigate('tel:+70000000000');
    expect(announceLeaving()).toBe(false);
    expect(announceLeaving()).toBe(true);
  });
});

describe('The page after the seller has stayed', () => {
  test('Says what closing the tab comes to', () => {
    announceLeaving();
    // The question is closed, and the page may still be on its way out
    vi.advanceTimersByTime(100);
    expect(mocks.showNotification).not.toHaveBeenCalled();

    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.showNotification).toHaveBeenCalledTimes(1);
    expect(mocks.showNotification).toHaveBeenCalledWith({ message: NOTICE, duration: 8000 });
  });

  test('Says nothing when it was left', () => {
    announceLeaving();
    vi.advanceTimersByTime(100);
    leave();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test.each([
    ['nothing was to be asked', () => {
      mocks.isAnswering = false;
    }],
    ['a phone number was pressed', () => navigate('tel:+70000000000')],
    // The browser asks nothing about a page nobody has touched, whatever the page wants
    ['the browser did not ask', () => setTouched(false)],
  ])('Says nothing when %s', (_, act) => {
    act();
    announceLeaving();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Is an open page again for the app, which has taken it for one that goes', () => {
    announceLeaving();
    localStorage.removeItem(MULTITAB_KEY);
    vi.advanceTimersByTime(STAY_MS);

    expect(localStorage.getItem(MULTITAB_KEY)).toBe('1');
    expect(mocks.onTabFocusChange).toHaveBeenCalledTimes(1);
    expect(mocks.onTabFocusChange).toHaveBeenCalledWith({ isBlurred: false });
  });

  test('Stays a page nobody looks at when it is one', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);

    announceLeaving();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.onTabFocusChange).not.toHaveBeenCalled();
  });
});

// A tab that has told the others that it is gone cannot take it back. They go on without it, and the next one
// connects to Telegram next to it.
describe('The other tabs of the client', () => {
  test('Are not told that the tab is gone while the seller may still stay', () => {
    announceLeaving();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.signalTokenDead).not.toHaveBeenCalled();
  });

  test('Are told when it goes', () => {
    announceLeaving();
    leave();

    expect(mocks.signalTokenDead).toHaveBeenCalledTimes(1);
  });

  test('Are told when it goes slowly: the page lives until the next one has begun to come', () => {
    announceLeaving();
    vi.advanceTimersByTime(5000);
    leave();

    expect(mocks.signalTokenDead).toHaveBeenCalledTimes(1);
  });

  test('Are told when it goes with nothing to ask about', () => {
    mocks.isAnswering = false;

    announceLeaving();
    leave();

    expect(mocks.signalTokenDead).toHaveBeenCalledTimes(1);
  });

  test('Are told by the app again, in its own way, once the service has stopped', () => {
    stopCloseGuard();

    announceLeaving();
    expect(mocks.signalTokenDead).toHaveBeenCalledTimes(1);
    leave();
    expect(mocks.signalTokenDead).toHaveBeenCalledTimes(1);
  });
});
