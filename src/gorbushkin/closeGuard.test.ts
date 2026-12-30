import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import { startCloseGuard, stopCloseGuard } from './closeGuard';

const NOTICE = 'Автоответы отключатся при закрытии этой вкладки';
const PAGE_URL = 'https://chat.example/';
// Longer than the page waits to see whether it has stayed
const STAY_MS = 600;

type Config = { autoreply: { close_warning?: boolean } };

// What the server says of the question: nothing, as one from before the switch
const SILENT: Config = { autoreply: {} };
const SWITCHED_OFF: Config = { autoreply: { close_warning: false } };

const mocks = vi.hoisted(() => ({
  isAnswering: true,
  config: undefined as Config | undefined,
  onTabFocusChange: vi.fn(),
  showNotification: vi.fn(),
}));

vi.mock('../global', () => ({
  getActions: () => ({ onTabFocusChange: mocks.onTabFocusChange, showNotification: mocks.showNotification }),
}));
vi.mock('./answering', () => ({ getIsAnswering: () => mocks.isAnswering }));
vi.mock('./serverState', () => ({ getServerConfig: () => mocks.config }));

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
  mocks.config = SILENT;
  navigation = new EventTarget();
  vi.stubGlobal('navigation', navigation);
  setTouched(true);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  startCloseGuard();
});

afterEach(() => {
  stopCloseGuard();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

  test('Is not asked about when the owner of the service has switched the question off', () => {
    mocks.config = SWITCHED_OFF;

    expect(announceLeaving()).toBe(false);
  });

  test('Is asked about again once the owner has switched the question back on', () => {
    mocks.config = SWITCHED_OFF;
    announceLeaving();
    mocks.config = { autoreply: { close_warning: true } };

    expect(announceLeaving()).toBe(true);
  });

  // The module itself never asks before the config has come: no answers go out then. The guard does not
  // stumble over its absence all the same.
  test('Does not take a config that has not come for a switch that is off', () => {
    mocks.config = undefined;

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
    ['the owner has switched the question off', () => {
      mocks.config = SWITCHED_OFF;
    }],
    // The browser asks nothing about a page nobody has touched, whatever the page wants
    ['the browser did not ask', () => setTouched(false)],
  ])('Says nothing when %s', (_, act) => {
    act();
    announceLeaving();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  test('Is a page somebody looks at again for the app, which has taken it for one that goes', () => {
    announceLeaving();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.onTabFocusChange).toHaveBeenCalledTimes(1);
    expect(mocks.onTabFocusChange).toHaveBeenCalledWith({ isBlurred: false });
  });

  test('Stays a page nobody looks at when it is one', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);

    announceLeaving();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.onTabFocusChange).not.toHaveBeenCalled();
  });

  test('Is left as the app has it once the page has gone', () => {
    announceLeaving();
    leave();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.onTabFocusChange).not.toHaveBeenCalled();
  });

  test('Is left as the app has it once the service has stopped in the tab', () => {
    announceLeaving();
    stopCloseGuard();
    vi.advanceTimersByTime(STAY_MS);

    expect(mocks.onTabFocusChange).not.toHaveBeenCalled();
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });
});
