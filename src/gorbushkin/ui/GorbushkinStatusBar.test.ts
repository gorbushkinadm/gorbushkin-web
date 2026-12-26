import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type {
  GbAutoreplyStats, GbClientConfig, GbClientSettings, GbMissedRequests, GbPauseCause,
} from '../types';

type TestGlobal = {
  byTabId: object;
  currentUserId?: string;
  auth: { state?: string };
  passcode: { isScreenLocked?: boolean };
};

type WindowProps = {
  isOpen: boolean;
  view: string;
};

type ConsentProps = {
  isOpen: boolean;
  text: string;
  option?: { label: string };
  onConfirm: () => void;
};

type ModalProps = {
  isOpen?: boolean;
  title?: string;
  children?: unknown;
  onClose: () => void;
};

type ButtonProps = {
  children?: unknown;
  onClick?: () => void;
};

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const CONFIG: GbClientConfig = {
  autoreply: {
    enabled: true, min_interval_seconds: 3, max_age_seconds: 900, protocol: 4,
  },
  ingest: {
    allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
  },
};
// What a press of the bar names as changed by the seller: the rest is the server's to keep as it has it
const SWITCH_ALONE = ['autoreply_enabled'];
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
  ingest_enabled: false,
  folder_enabled: false,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'week',
    week: { from: '09:00', to: '22:00' },
    days: {
      mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY,
    },
  },
};
const STATS: GbAutoreplyStats = { sent_last_hour: 32, sent_today: 174 };
const MISSED: GbMissedRequests = {
  watch: 7, since: '2026-12-07T08:05:00Z', since_seconds: 3600, total: 12, recent: 2, window_seconds: 900,
};
// The line of the tab the answers go from, on a computer and on a phone
const WORKING = 'Автоответы работают, пока открыта эта вкладка';
const WORKING_ON_PHONE = 'Автоответы работают, пока вы видите эту вкладку';
const WORKING_ELSEWHERE = 'Автоматические ответы работают';
const MOBILE_NOTICE = 'Автоответы на телефоне работают только пока вы держите этот сайт открытым на телефоне';
const PHONE_USER_AGENT = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile';
const PAGE_CLASS = 'gb-has-status-bar';
const MOBILE_PAGE_CLASS = 'gb-has-mobile-notice';
// Noon in Moscow, inside the hours of `SETTINGS`
const NOON = Date.UTC(2026, 11, 7, 9) / 1000;

const mocks = vi.hoisted(() => ({
  saveClientSettings: vi.fn(),
  noteSavedSettings: vi.fn(),
  refreshServerState: vi.fn(),
  stopServerWatch: vi.fn(),
  watchServerState: vi.fn(),
  stopStatsWatch: vi.fn(),
  watchAutoReplyStats: vi.fn(),
  answerMissed: vi.fn(),
  declineMissed: vi.fn(),
  checkSpamNow: vi.fn(),
}));

type Scene = {
  global?: Partial<TestGlobal>;
  settings?: GbClientSettings;
  config?: GbClientConfig;
  isBound?: boolean;
  isAutoBindingAhead?: boolean;
  canBindSilently?: boolean;
  isServiceActive?: boolean;
  isMasterTab?: boolean;
  stats?: GbAutoreplyStats;
  siteUrl?: string;
  serverTime?: number;
  isMobile?: boolean;
  missed?: GbMissedRequests;
  // The answers sit out a limit of Telegram until then
  pausedUntil?: number;
  // What the server says the pause is for
  pausedBy?: GbPauseCause;
  // The client itself waits out what Telegram has asked for until then
  waitUntil?: number;
  // The requests of the tab get no answer of the server
  isServerSilent?: boolean;
  // @SpamBot is being asked
  isCheckingSpam?: boolean;
  // The server has not answered yet: its first answer after a reload is on the way
  isAwaited?: boolean;
  // What the browser keeps of its last answer
  keptConfig?: GbClientConfig;
  keptSettings?: GbClientSettings;
};

// The bar is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render(scene: Scene = {}) {
  vi.resetModules();

  const global: TestGlobal = {
    byTabId: {},
    currentUserId: '1000',
    auth: { state: 'authorizationStateReady' },
    passcode: {},
    ...scene.global,
  };
  const {
    settings = SETTINGS, config = CONFIG, isBound = true, isServiceActive = true,
    isAutoBindingAhead = false, canBindSilently = false, isMasterTab = true,
    siteUrl = 'https://gorbushkinbot.ru', serverTime = NOON, isMobile = false, missed, keptConfig, keptSettings,
    pausedUntil, pausedBy, waitUntil, isCheckingSpam = false,
  } = scene;
  let isServerSilent = Boolean(scene.isServerSilent);
  const silenceListeners = new Set<() => void>();
  // How the wait for the server stands: its answer is on the way, has come, or never came
  let answerState: 'awaited' | 'answered' | 'none' = scene.isAwaited ? 'awaited' : 'answered';
  const serverListeners = new Set<() => void>();
  // "No numbers" is a scene of its own
  const stats = 'stats' in scene ? scene.stats : STATS;
  const globalListeners = new Set<() => void>();

  const { createElement, useEffect, useState } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  vi.doMock('../config', () => ({ GB_SITE_URL: siteUrl, IS_GB_CONFIGURED: true }));
  vi.doMock('../autoBinding', () => ({
    addAutoBindingListener: () => () => {},
    getIsAutoBindingAhead: () => isAutoBindingAhead,
  }));
  vi.doMock('../binding', () => ({ CAN_BIND_SILENTLY: canBindSilently }));
  vi.doMock('../autoReply', () => ({
    addAutoReplyListener: () => () => {},
    answerMissed: mocks.answerMissed,
    checkSpamNow: mocks.checkSpamNow,
    declineMissed: mocks.declineMissed,
    getAutoReplyState: () => ({
      isEnabled: true, queueLength: 0, missed, pausedUntil, pausedBy, waitUntil, isCheckingSpam,
    }),
  }));
  // The app tells a phone by what the browser says of itself, once, as its modules are loaded
  if (isMobile) vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(PHONE_USER_AGENT);
  vi.doMock('../lifecycle', () => ({
    addOnlineListener: () => () => {},
    addServiceListener: () => () => {},
    getIsOnline: () => true,
    getIsServiceActive: () => isServiceActive,
  }));
  vi.doMock('../serverState', () => ({
    addServerStateListener: (listener: () => void) => {
      serverListeners.add(listener);

      return () => {
        serverListeners.delete(listener);
      };
    },
    noteSavedSettings: mocks.noteSavedSettings,
    refreshServerState: mocks.refreshServerState,
    watchServerState: mocks.watchServerState,
  }));
  vi.doMock('../stats', () => ({
    addAutoReplyStatsListener: () => () => {},
    getAutoReplyStats: () => stats,
    watchAutoReplyStats: mocks.watchAutoReplyStats,
  }));
  vi.doMock('../backend', () => ({
    GbApiError: class extends Error {},
    saveClientSettings: mocks.saveClientSettings,
    addServerSilenceListener: (listener: () => void) => {
      silenceListeners.add(listener);

      return () => {
        silenceListeners.delete(listener);
      };
    },
    getIsServerSilent: () => isServerSilent,
  }));
  vi.doMock('./moduleState', () => ({
    selectCurrentUserId: () => global.currentUserId,
    selectIsMasterTab: () => isMasterTab,
    getServerSnapshot: () => {
      if (!isBound) return { isBound };
      if (answerState === 'answered') return { config, settings, isBound };

      return answerState === 'awaited' ? { isBound, keptConfig, keptSettings } : { isBound };
    },
  }));
  vi.doMock('../clock', () => ({ getServerNow: () => serverTime * 1000 }));
  // The app keeps its state in a store that half of the app comes with; the bar only reads it
  const useSelector = <T>(selector: (state: TestGlobal) => T) => {
    const [version, setVersion] = useState(0);

    useEffect(() => {
      const update = () => setVersion(version + 1);
      globalListeners.add(update);

      return () => {
        globalListeners.delete(update);
      };
    }, [version]);

    return selector(global);
  };
  vi.doMock('../../hooks/data/useSelector', () => ({ default: useSelector }));

  // Without JSX: the test files are compiled without the JSX settings of the app
  vi.doMock('./GorbushkinModal', () => ({
    default: ({ isOpen, view }: WindowProps) => (
      isOpen ? createElement('div', { className: `module-window ${view}` }) : undefined
    ),
  }));
  vi.doMock('./ConsentDialog', () => ({
    default: ({
      isOpen, text, option, onConfirm,
    }: ConsentProps) => (isOpen ? createElement(
      'div',
      { className: 'consent' },
      createElement('p', { className: 'consent-text' }, text),
      option?.label,
      createElement('button', { type: 'button', className: 'agree', onClick: onConfirm }, 'Включить'),
    ) : undefined),
  }));

  // The window of the question itself is the real one, in a frame that draws what it is given
  vi.doMock('../../components/ui/Modal', () => ({
    default: ({
      isOpen, title, children, onClose,
    }: ModalProps) => (isOpen ? createElement(
      'div',
      { className: 'question' },
      createElement('h3', {}, title),
      children,
      createElement('button', { type: 'button', className: 'close', onClick: onClose }, 'x'),
    ) : undefined),
  }));
  vi.doMock('../../components/ui/Button', () => ({
    default: ({ children, onClick }: ButtonProps) => createElement('button', { type: 'button', onClick }, children),
  }));

  const { default: GorbushkinStatusBar } = await import('./GorbushkinStatusBar');

  const container = document.createElement('div');
  document.body.appendChild(container);

  TeactDOM.render(createElement(GorbushkinStatusBar, {}), container);

  const changeGlobal = (change: Partial<TestGlobal>) => {
    Object.assign(global, change);
    globalListeners.forEach((update) => update());
  };
  const remove = () => {
    TeactDOM.render(undefined, container);
  };
  // The answer of the server comes, or the wait for it is given up
  const endWait = (isAnswered: boolean) => {
    answerState = isAnswered ? 'answered' : 'none';
    serverListeners.forEach((listener) => listener());
  };

  // The server stops answering the requests of the tab, or answers them again
  const setServerSilent = (isSilent: boolean) => {
    isServerSilent = isSilent;
    silenceListeners.forEach((listener) => listener());
  };

  return {
    container, changeGlobal, remove, endWait, setServerSilent,
  };
}

function getBar(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[role="region"]')!;
}

// How long the bar says its line is: the stylesheet counts the size of the letters from it
function getLineLength(container: HTMLElement) {
  return getBar(container).style.getPropertyValue('--gb-status-chars');
}

// The bar has settled once the page is told about it: a case that ends sooner leaves its effects to
// the next one
async function waitForPage() {
  await vi.waitFor(() => expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(true));
}

function getButton(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll('button')).find((button) => button.textContent === label);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.watchServerState.mockReturnValue(mocks.stopServerWatch);
  mocks.watchAutoReplyStats.mockReturnValue(mocks.stopStatsWatch);
  mocks.saveClientSettings.mockResolvedValue(SETTINGS);
  mocks.refreshServerState.mockResolvedValue(undefined);
  mocks.checkSpamNow.mockResolvedValue({ status: 'open' });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.documentElement.classList.remove(PAGE_CLASS, MOBILE_PAGE_CLASS);
  vi.resetModules();
});

describe('Bar over the page', () => {
  test('Says how the answers are doing and leads to the windows of the module and to the site', async () => {
    const { container } = await render();

    const bar = container.querySelector('[role="region"]')!;
    expect(bar.getAttribute('aria-label')).toBe('Автоматические ответы');
    expect(bar.textContent).toContain(WORKING);
    // While the answers go out, how many did is told under the line
    expect(bar.textContent).toContain('За последний час отвечено на 32 запроса, с начала дня — на 174 запроса');
    expect(Array.from(bar.querySelectorAll('button')).map((button) => button.textContent)).toEqual([
      'Пауза', 'Расписание', 'Журнал', 'Настройки',
    ]);

    const siteLink = container.querySelector('a')!;
    expect(siteLink.getAttribute('href')).toBe('https://gorbushkinbot.ru');
    // The client answers only while its page stays open, and the link shows that it leads away
    expect(siteLink.getAttribute('target')).toBe('_blank');
    expect(siteLink.firstElementChild!.tagName.toLowerCase()).toBe('svg');
    expect(siteLink.textContent).toContain('GorbushkinBot.ru');
  });

  test('Moves the app down while it is shown, and only then', async () => {
    const { container, changeGlobal } = await render();
    await vi.waitFor(() => expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(true));

    changeGlobal({ passcode: { isScreenLocked: true } });

    await vi.waitFor(() => expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(false));
    expect(container.textContent).toBe('');

    changeGlobal({ passcode: {} });

    await vi.waitFor(() => expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(true));
    expect(container.textContent).toContain(WORKING);
  });

  test('Asks for the numbers while it is shown, and stops with it', async () => {
    const { changeGlobal } = await render();

    await vi.waitFor(() => expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(true));
    expect(mocks.watchAutoReplyStats).toHaveBeenCalledTimes(1);
    expect(mocks.stopStatsWatch).not.toHaveBeenCalled();

    changeGlobal({ passcode: { isScreenLocked: true } });

    await vi.waitFor(() => expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(false));
    expect(mocks.stopStatsWatch).toHaveBeenCalledTimes(1);
  });

  // The app under the bar must not move when the state changes: the bar has one look, and the page is
  // told nothing but that the bar is there
  test.each([
    ['go out', {}, WORKING],
    ['are held back by the seller', { settings: { ...SETTINGS, autoreply_enabled: false } },
      'Автоматические ответы на паузе'],
    // Eleven in the evening in Moscow
    ['are outside their hours', { serverTime: Date.UTC(2026, 11, 7, 20) / 1000 },
      'Сейчас время вне расписания ответов'],
    ['wait for the service to start', { isServiceActive: false }, 'Автоматические ответы подключаются'],
  ])('Is the same bar, with the numbers under the line, while the answers %s', async (_, scene, line) => {
    const { container } = await render(scene);
    await vi.waitFor(() => expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(true));

    expect(getBar(container).textContent).toContain(line);
    expect(getBar(container).textContent).toContain('За последний час отвечено на 32 запроса');
    expect(Array.from(document.documentElement.classList)).toEqual([PAGE_CLASS]);
    expect(mocks.watchAutoReplyStats).toHaveBeenCalled();
  });

  test.each([
    // The line the size of the letters is picked for
    ['Автоматические ответы на паузе', { settings: { ...SETTINGS, autoreply_enabled: false } }, 30],
    ['a longer line', { serverTime: Date.UTC(2026, 11, 7, 20) / 1000 }, 35],
    [WORKING, {}, 45],
    [WORKING_ON_PHONE, { isMobile: true }, 47],
    // A short line is not made larger than the others
    ['a shorter line', { isBound: false }, 30],
  ])('Tells the stylesheet how long its line is, for the size of the letters: %s', async (_, scene, length) => {
    const { container } = await render(scene);
    await waitForPage();

    expect(getLineLength(container)).toBe(String(length));
  });

  test('Leaves the second line out with a server that gives no numbers', async () => {
    const { container } = await render({ stats: undefined });
    await waitForPage();

    expect(container.textContent).toContain(WORKING);
    expect(container.textContent).not.toContain('отвечено');
  });

  test('Tells a seller who has to pay how to get the answers back, and offers nothing to press for it', async () => {
    const { container } = await render({
      config: { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false, denied: true, unpaid: true } },
    });
    await waitForPage();

    expect(getBar(container).textContent).toContain('Автоматические ответы работают только на Pro-тарифе');
    expect(getBar(container).textContent)
      .toContain('Подключить или продлить: /pay в боте · За последний час отвечено на 32 запроса');
    expect(getButton(container, 'Пауза')).toBeUndefined();
    expect(getButton(container, 'Включить')).toBeUndefined();
    expect(getButton(container, 'Журнал')).toBeDefined();
  });

  // Such a tab may be closed: the answers do not go from it
  test.each([
    ['on a computer', {}],
    ['on a phone', { isMobile: true }],
  ])('Asks nobody to keep open a tab that does not send the answers, and names the other one, %s', async (_, scene) => {
    const { container } = await render({ isMasterTab: false, ...scene });
    await waitForPage();

    expect(getBar(container).textContent).toContain(WORKING_ELSEWHERE);
    expect(getBar(container).textContent).not.toContain('эту вкладку');
    expect(getBar(container).textContent).not.toContain('эта вкладка');
    expect(getBar(container).textContent)
      .toContain('Отвечает другая вкладка · За последний час отвечено на 32 запроса');
    expect(getBar(container).className).not.toMatch(/oneRow/);
  });

  // The stylesheet gives the line the whole width of a phone by this class, where the other lines have two rows
  test.each([
    ['of a computer', {}, WORKING],
    ['of a phone', { isMobile: true }, WORKING_ON_PHONE],
  ])('Keeps the line of the tab the answers go from to one row in a browser %s', async (_, scene, line) => {
    const { container } = await render(scene);
    await waitForPage();

    expect(getBar(container).textContent).toContain(line);
    expect(getBar(container).className).toMatch(/oneRow/);
  });

  test('Leaves a line that says something else its two rows', async () => {
    const { container } = await render({ isMobile: true, settings: { ...SETTINGS, autoreply_enabled: false } });
    await waitForPage();

    expect(getBar(container).className).not.toMatch(/oneRow/);
  });

  test.each([
    ['before the login', { currentUserId: undefined, auth: {} }],
    ['while the account is being logged out', { auth: { state: 'authorizationStateLoggingOut' } }],
    ['over the screen of the passcode', { passcode: { isScreenLocked: true } }],
  ])('Is not shown %s, and asks nothing then', async (_, global) => {
    const { container } = await render({ global });

    expect(container.textContent).toBe('');
    expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(false);
    expect(mocks.watchServerState).not.toHaveBeenCalled();
    expect(mocks.refreshServerState).not.toHaveBeenCalled();
  });

  test('Keeps the settings fresh while it is shown', async () => {
    const { remove } = await render();

    await vi.waitFor(() => expect(mocks.watchServerState).toHaveBeenCalledTimes(1));
    // The tab of the service has read the settings by itself
    expect(mocks.refreshServerState).not.toHaveBeenCalled();

    remove();

    await vi.waitFor(() => expect(mocks.stopServerWatch).toHaveBeenCalledTimes(1));
  });

  test('Reads the settings for itself in a tab where the service does not run', async () => {
    await render({ isServiceActive: false });

    await vi.waitFor(() => expect(mocks.refreshServerState).toHaveBeenCalledTimes(1));
  });

  test('Holds the answers back at once', async () => {
    const { container } = await render();

    getButton(container, 'Пауза')!.click();

    await vi.waitFor(() => expect(mocks.saveClientSettings).toHaveBeenCalledTimes(1));
    expect(mocks.saveClientSettings).toHaveBeenCalledWith({ ...SETTINGS, autoreply_enabled: false }, SWITCH_ALONE);
    expect(container.querySelector('.consent')).toBeNull();
    // What the server has kept is read back for every place that shows it
    await vi.waitFor(() => expect(mocks.refreshServerState).toHaveBeenCalledTimes(1));
  });

  test('Shows what the save was answered with before it reads the settings back', async () => {
    // The server keeps the switch and has turned the folder off by itself
    const saved = { ...SETTINGS, autoreply_enabled: false, folder_enabled: false as const };
    mocks.saveClientSettings.mockResolvedValue(saved);
    const { container } = await render();

    getButton(container, 'Пауза')!.click();

    await vi.waitFor(() => expect(mocks.refreshServerState).toHaveBeenCalledTimes(1));
    expect(mocks.noteSavedSettings).toHaveBeenCalledTimes(1);
    expect(mocks.noteSavedSettings).toHaveBeenCalledWith(saved);
    expect(mocks.noteSavedSettings.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.refreshServerState.mock.invocationCallOrder[0]);
  });

  test('Shows nothing as saved when the save was refused', async () => {
    mocks.saveClientSettings.mockRejectedValue(new Error('boom'));
    const { container } = await render();

    getButton(container, 'Пауза')!.click();

    await vi.waitFor(() => expect(container.textContent).toContain('Не удалось сохранить: boom'));
    expect(mocks.noteSavedSettings).not.toHaveBeenCalled();
  });

  test('Turns the answers on only after the seller has agreed', async () => {
    const { container } = await render({ settings: { ...SETTINGS, autoreply_enabled: false } });
    expect(container.textContent).toContain('Автоматические ответы на паузе');

    getButton(container, 'Включить')!.click();

    await vi.waitFor(() => expect(container.querySelector('.consent')).not.toBeNull());
    expect(mocks.saveClientSettings).not.toHaveBeenCalled();

    container.querySelector<HTMLButtonElement>('.agree')!.click();

    await vi.waitFor(() => expect(mocks.saveClientSettings).toHaveBeenCalledTimes(1));
    expect(mocks.saveClientSettings).toHaveBeenCalledWith({ ...SETTINGS, autoreply_enabled: true }, SWITCH_ALONE);
    await vi.waitFor(() => expect(container.querySelector('.consent')).toBeNull());
  });

  // The window told every seller of the buyers he has prices for. One who sends the same text to
  // everybody agreed to that, and the client wrote to every author the bot told of.
  //
  // The choice of one text stays in the settings of a seller the server lists no more, and his answers
  // are made of his prices: he is asked to agree to that, not to what he once chose.
  test.each([
    ['a price list', undefined, true, 'о заявке, на которую у вас есть цены'],
    ['a price list', 'pricelist' as const, true, 'о заявке, на которую у вас есть цены'],
    ['one text for everybody', 'text' as const, true, 'ваш текст — каждому, о ком сообщит бот'],
    ['one text that is in force no more', 'text' as const, false, 'о заявке, на которую у вас есть цены'],
  ])('Asks a seller of %s to agree to what the client will do for him (mode: %s)', async (_, mode, isListed, words) => {
    const settings: GbClientSettings = { ...SETTINGS, autoreply_enabled: false, autoreply_mode: mode };
    const config: GbClientConfig = {
      ...CONFIG, autoreply: { ...CONFIG.autoreply, ...(isListed && { one_text_allowed: true }) },
    };
    const { container } = await render({ settings, config });

    getButton(container, 'Включить')!.click();

    await vi.waitFor(() => expect(container.querySelector('.consent-text')).not.toBeNull());
    expect(container.querySelector('.consent-text')!.textContent).toContain(words);
  });

  test('Offers the folder with the consent while the seller has not been asked about it', async () => {
    const settings: GbClientSettings = { ...SETTINGS, autoreply_enabled: false, folder_enabled: 'unasked' };
    const { container } = await render({ settings });

    getButton(container, 'Включить')!.click();
    await vi.waitFor(() => expect(container.querySelector('.consent')).not.toBeNull());
    expect(container.querySelector('.consent')!.textContent).toContain('Собирать эти диалоги в отдельную папку');

    container.querySelector<HTMLButtonElement>('.agree')!.click();

    await vi.waitFor(() => expect(mocks.saveClientSettings).toHaveBeenCalledTimes(1));
    expect(mocks.saveClientSettings).toHaveBeenCalledWith({
      ...settings, autoreply_enabled: true, folder_enabled: true,
    }, ['autoreply_enabled', 'folder_enabled']);
  });

  test('Tells what went wrong with a change, in place of the state', async () => {
    mocks.saveClientSettings.mockRejectedValue(new Error('boom'));
    const { container } = await render();

    getButton(container, 'Пауза')!.click();

    await vi.waitFor(() => expect(container.textContent).toContain('Не удалось сохранить: boom'));
    expect(container.textContent).not.toContain(WORKING);
    expect(getBar(container).className).not.toMatch(/oneRow/);
  });

  test('Counts the letters of what went wrong, when that is what the line says', async () => {
    const reason = 'the server could not be reached for a while';
    mocks.saveClientSettings.mockRejectedValue(new Error(reason));
    const { container } = await render();

    getButton(container, 'Пауза')!.click();

    const line = `Не удалось сохранить: ${reason}`;
    await vi.waitFor(() => expect(container.textContent).toContain(line));
    await vi.waitFor(() => expect(getLineLength(container)).toBe(String(line.length)));
  });

  // The line is the only place the bar has for the state of the answers. An error that stayed there
  // until the next press hid for hours whether they were working.
  test('Says how the answers are doing again a few seconds after it told what went wrong', async () => {
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    mocks.saveClientSettings.mockRejectedValue(new Error('boom'));
    const { container } = await render();

    getButton(container, 'Пауза')!.click();
    await vi.waitFor(() => expect(container.textContent).toContain('Не удалось сохранить: boom'));

    const waits = () => setTimeoutSpy.mock.calls.filter(([, delay]) => delay === 8000);
    await vi.waitFor(() => expect(waits()).toHaveLength(1));
    expect(container.textContent).toContain('Не удалось сохранить: boom');

    // Eight seconds have passed
    (waits()[0][0] as () => void)();

    await vi.waitFor(() => expect(container.textContent).toContain(WORKING));
    expect(container.textContent).not.toContain('Не удалось сохранить');
    expect(getLineLength(container)).toBe('45');
    expect(getBar(container).className).toMatch(/oneRow/);
  });

  test('Drops what went wrong at the next press, before the seller has answered the question', async () => {
    const settings = { ...SETTINGS, autoreply_enabled: false };
    mocks.saveClientSettings.mockRejectedValue(new Error('boom'));
    const { container } = await render({ settings });

    getButton(container, 'Включить')!.click();
    await vi.waitFor(() => expect(container.querySelector('.consent')).not.toBeNull());
    container.querySelector<HTMLButtonElement>('.agree')!.click();
    await vi.waitFor(() => expect(container.textContent).toContain('Не удалось сохранить: boom'));
    await vi.waitFor(() => expect(container.querySelector('.consent')).toBeNull());

    getButton(getBar(container), 'Включить')!.click();

    await vi.waitFor(() => expect(container.querySelector('.consent')).not.toBeNull());
    expect(container.textContent).not.toContain('Не удалось сохранить');
    expect(container.textContent).toContain('Автоматические ответы на паузе');
    expect(mocks.saveClientSettings).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['Расписание', 'schedule'],
    ['Журнал', 'journal'],
    ['Настройки', 'settings'],
  ])('Opens a window of its own from the link "%s"', async (label, view) => {
    const { container } = await render();
    expect(container.querySelector('.module-window')).toBeNull();

    getButton(container, label)!.click();

    await vi.waitFor(() => expect(container.querySelector('.module-window')).not.toBeNull());
    expect(container.querySelector('.module-window')!.classList.contains(view)).toBe(true);
  });

  test('Offers the list of the users of the client to an admin alone', async () => {
    const { container } = await render({ config: { ...CONFIG, is_admin: true } });

    const link = getButton(container, 'Список пользователей')!;
    expect(Array.from(getBar(container).querySelectorAll('button')).map((button) => button.textContent)).toEqual([
      'Пауза', 'Расписание', 'Журнал', 'Настройки', 'Список пользователей',
    ]);
    // A narrow bar has a sign in place of the words, and the link is still told by them
    expect(link.getAttribute('aria-label')).toBe('Список пользователей');
    expect(link.querySelector('svg')).not.toBeNull();

    link.click();

    await vi.waitFor(() => expect(container.querySelector('.module-window.users')).not.toBeNull());
    expect(link.getAttribute('aria-current')).toBe('true');
  });

  test('Shows nobody else that there is such a list', async () => {
    const { container } = await render();

    expect(getButton(container, 'Список пользователей')).toBeUndefined();
    expect(container.innerHTML).not.toContain('Список пользователей');
  });

  test('Has the link of the admin from the first drawing after a reload, by what the server said last', async () => {
    const { container, endWait } = await render({
      config: { ...CONFIG, is_admin: true }, isAwaited: true, keptConfig: { ...CONFIG, is_admin: true },
      keptSettings: SETTINGS,
    });

    expect(getButton(container, 'Список пользователей')).toBeDefined();

    endWait(true);

    await vi.waitFor(() => expect(getButton(container, 'Пауза')).toBeDefined());
    expect(getButton(container, 'Список пользователей')).toBeDefined();
  });

  test('Takes the link away from one the server does not call an admin any more', async () => {
    const { container, endWait } = await render({
      config: CONFIG, isAwaited: true, keptConfig: { ...CONFIG, is_admin: true }, keptSettings: SETTINGS,
    });

    expect(getButton(container, 'Список пользователей')).toBeDefined();

    endWait(true);

    await vi.waitFor(() => expect(getButton(container, 'Список пользователей')).toBeUndefined());
    expect(getButton(container, 'Настройки')).toBeDefined();
  });

  test('Changes what the open window shows from another link, without closing it', async () => {
    const { container } = await render();

    getButton(container, 'Расписание')!.click();
    await vi.waitFor(() => expect(container.querySelector('.module-window.schedule')).not.toBeNull());
    expect(getButton(container, 'Расписание')!.getAttribute('aria-current')).toBe('true');

    getButton(container, 'Журнал')!.click();

    await vi.waitFor(() => expect(container.querySelector('.module-window.journal')).not.toBeNull());
    expect(container.querySelectorAll('.module-window').length).toBe(1);
    // The bar marks the link of the window that is open, and no other
    expect(getButton(container, 'Журнал')!.getAttribute('aria-current')).toBe('true');
    expect(getButton(container, 'Расписание')!.hasAttribute('aria-current')).toBe(false);
  });

  test('Leaves the open window as it is when its own link is clicked again', async () => {
    const { container } = await render();

    getButton(container, 'Журнал')!.click();
    await vi.waitFor(() => expect(container.querySelector('.module-window.journal')).not.toBeNull());

    getButton(container, 'Журнал')!.click();
    // A double click is a habit, and must not shut what the first click has opened
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });

    expect(container.querySelector('.module-window.journal')).not.toBeNull();
  });

  test('Opens the settings from the button of an account that is not bound', async () => {
    const { container } = await render({ isBound: false });
    expect(container.textContent).toContain('Бот не подключён');

    getButton(container, 'Подключить')!.click();

    await vi.waitFor(() => expect(container.querySelector('.module-window')).not.toBeNull());
    expect(container.querySelector('.module-window')!.classList.contains('settings')).toBe(true);
    expect(mocks.saveClientSettings).not.toHaveBeenCalled();
  });

  test.each([
    ['is binding the account by itself', { isAutoBindingAhead: true }],
    ['is starting the service that binds the account', { canBindSilently: true, isServiceActive: false }],
  ])('Asks to wait, and offers no button, while the client %s', async (_, scene) => {
    const { container } = await render({ isBound: false, ...scene });

    expect(container.textContent).toContain('Бот подключается');
    expect(container.textContent).not.toContain('Бот не подключён');
    expect(getButton(container, 'Подключить')).toBeUndefined();
  });

  test('Offers the button at once in a build that cannot bind the account by itself', async () => {
    const { container } = await render({ isBound: false, isServiceActive: false });

    expect(container.textContent).toContain('Бот не подключён');
    expect(getButton(container, 'Подключить')).toBeDefined();
  });

  test('Counts the hours of the answers by itself', async () => {
    // Eleven in the evening in Moscow
    const { container } = await render({ serverTime: Date.UTC(2026, 11, 7, 20) / 1000 });

    expect(container.textContent).toContain('Сейчас время вне расписания ответов');
    expect(getButton(container, 'Пауза')).toBeDefined();
  });

  test('Counts the hours by the clock of the server, and tells what time it is where they are kept', async () => {
    // Eleven in the evening in Moscow, whatever the clock of the device shows
    const { container } = await render({ serverTime: Date.UTC(2026, 11, 7, 20) / 1000 });

    expect(getBar(container).textContent).toContain('Сейчас 23:00 по Москве');
  });

  test('Reads the hours in Moscow whatever zone the settings were kept under', async () => {
    // Noon in Moscow and four in the morning in New York, the zone a seller once took from his laptop
    const { container } = await render({ settings: { ...SETTINGS, timezone: 'America/New_York' } });

    expect(getBar(container).textContent).toContain(WORKING);
  });

  test('Says nothing of the time while the hours are open', async () => {
    const { container } = await render();

    expect(getBar(container).textContent).not.toContain('по Москве');
  });

  test('Leads to the hours from the line that says the answers are outside them', async () => {
    // Eleven in the evening in Moscow
    const { container } = await render({ serverTime: Date.UTC(2026, 11, 7, 20) / 1000 });

    getButton(container, 'расписания')!.click();

    await vi.waitFor(() => expect(container.querySelector('.module-window')).not.toBeNull());
    expect(container.querySelector('.module-window')!.classList.contains('schedule')).toBe(true);
  });

  test('Says what the server said last while its answer is on the way after a reload', async () => {
    const { container, endWait } = await render({
      isAwaited: true, keptConfig: CONFIG, keptSettings: { ...SETTINGS, autoreply_enabled: false },
    });

    // Not "the settings have not come yet", which the seller would see flash by at every reload
    expect(container.textContent).not.toContain('Настройки ещё не получены');
    expect(container.textContent).toContain('Автоматические ответы на паузе');
    expect(getButton(container, 'Включить')).toBeDefined();

    endWait(true);

    await vi.waitFor(() => expect(container.textContent).toContain(WORKING));
    expect(getButton(container, 'Пауза')).toBeDefined();
  });

  test.each([
    ['nothing', {}],
    ['only what the server allowed', { keptConfig: CONFIG }],
    ['only the seller\'s settings', { keptSettings: SETTINGS }],
  ])('Says that the settings have not come while the browser keeps %s of the last answer', async (_, kept) => {
    const { container } = await render({ isAwaited: true, ...kept });

    expect(container.textContent).toContain('Настройки ещё не получены с сервера');
  });

  test('Says that the settings have not come once the wait for the server is given up', async () => {
    const { container, endWait } = await render({ isAwaited: true, keptConfig: CONFIG, keptSettings: SETTINGS });
    expect(container.textContent).toContain(WORKING);

    endWait(false);

    await vi.waitFor(() => expect(container.textContent).toContain('Настройки ещё не получены с сервера'));
  });

  test('Does what was pressed meanwhile once the server has answered, with the settings it has', async () => {
    // The browser keeps the settings of the last visit; the seller has turned the folder on elsewhere since
    const { container, endWait } = await render({
      isAwaited: true, keptConfig: CONFIG, keptSettings: SETTINGS, settings: { ...SETTINGS, folder_enabled: true },
    });

    getButton(container, 'Пауза')!.click();
    await vi.waitFor(() => expect(getButton(container, 'Пауза')!.disabled).toBe(true));
    expect(mocks.saveClientSettings).not.toHaveBeenCalled();

    endWait(true);

    await vi.waitFor(() => expect(mocks.saveClientSettings).toHaveBeenCalledTimes(1));
    expect(mocks.saveClientSettings).toHaveBeenCalledWith({
      ...SETTINGS, folder_enabled: true, autoreply_enabled: false,
    }, SWITCH_ALONE);
  });

  // The press used to be dropped when the first answer of the server did not come in a few seconds, and
  // the seller who had pressed "Пауза" went on answering without knowing it
  test('Keeps what was pressed while the server does not answer, and does it once it has', async () => {
    const { container, endWait } = await render({ isAwaited: true, keptConfig: CONFIG, keptSettings: SETTINGS });

    getButton(container, 'Пауза')!.click();
    await vi.waitFor(() => expect(getButton(container, 'Пауза')!.disabled).toBe(true));
    endWait(false);

    await vi.waitFor(() => expect(container.textContent).toContain('Настройки ещё не получены с сервера'));
    expect(mocks.saveClientSettings).not.toHaveBeenCalled();

    endWait(true);

    await vi.waitFor(() => expect(mocks.saveClientSettings).toHaveBeenCalledTimes(1));
    expect(mocks.saveClientSettings).toHaveBeenCalledWith({ ...SETTINGS, autoreply_enabled: false }, SWITCH_ALONE);
    // And once only: the press is done with
    await vi.waitFor(() => expect(getButton(container, 'Пауза')!.disabled).toBe(false));
    expect(mocks.saveClientSettings).toHaveBeenCalledTimes(1);
  });

  test('Says that the server gives no answer, and that the answers work again once it does', async () => {
    const { container, setServerSilent } = await render();
    expect(container.textContent).toContain(WORKING);

    setServerSilent(true);

    await vi.waitFor(() => expect(container.textContent).toContain('Сервер автоответов не отвечает, ответы ждут'));
    expect(container.textContent).not.toContain(WORKING);
    // The seller can still hold the answers back
    expect(getButton(container, 'Пауза')).toBeDefined();
    expect(getLineLength(container)).toBe(String('Сервер автоответов не отвечает, ответы ждут'.length));

    setServerSilent(false);

    await vi.waitFor(() => expect(container.textContent).toContain(WORKING));
  });

  test('Says that the server gives no answer in a tab that does not send the answers as well', async () => {
    const { container } = await render({ isServiceActive: false, isMasterTab: false, isServerSilent: true });

    expect(container.textContent).toContain('Сервер автоответов не отвечает, ответы ждут');
  });

  test('Shows no link to the site in a build that names none', async () => {
    const { container } = await render({ siteUrl: '' });

    expect(container.querySelector('a')).toBeNull();
    expect(getButton(container, 'Настройки')).toBeDefined();
  });
});

describe('Line of a phone over the bar', () => {
  test('Tells a phone that the answers go out only while the site is open on it', async () => {
    const { container } = await render({ isMobile: true });

    const notice = container.querySelector('[role="note"]')!;
    expect(notice.textContent).toBe(MOBILE_NOTICE);
    // It stands over the bar, and the app is moved down by both
    expect(notice.nextElementSibling).toBe(container.querySelector('[role="region"]'));
    await vi.waitFor(() => expect(document.documentElement.classList.contains(MOBILE_PAGE_CLASS)).toBe(true));
  });

  test('Is not there on a computer', async () => {
    const { container } = await render();

    await vi.waitFor(() => expect(document.documentElement.classList.contains(PAGE_CLASS)).toBe(true));
    expect(container.querySelector('[role="note"]')).toBeNull();
    expect(container.textContent).not.toContain(MOBILE_NOTICE);
    expect(document.documentElement.classList.contains(MOBILE_PAGE_CLASS)).toBe(false);
  });

  test('Goes with the bar, and so does the room it took', async () => {
    const { container, changeGlobal } = await render({ isMobile: true });
    await vi.waitFor(() => expect(document.documentElement.classList.contains(MOBILE_PAGE_CLASS)).toBe(true));

    changeGlobal({ passcode: { isScreenLocked: true } });
    await vi.waitFor(() => expect(document.documentElement.classList.contains(MOBILE_PAGE_CLASS)).toBe(false));
    expect(container.textContent).toBe('');

    changeGlobal({ passcode: {} });
    await vi.waitFor(() => expect(document.documentElement.classList.contains(MOBILE_PAGE_CLASS)).toBe(true));
    expect(container.querySelector('[role="note"]')).not.toBeNull();
  });
});

describe('Question about what came while nobody was answering', () => {
  test('Is not asked while there is nothing to ask about', async () => {
    const { container } = await render();

    expect(container.querySelector('.question')).toBeNull();
  });

  test('Tells what was missed and takes the seller\'s yes', async () => {
    const { container } = await render({ missed: MISSED });

    const question = container.querySelector('.question')!;
    expect(question.querySelector('h3')!.textContent).toBe('Пропущенные автоответы');
    // 08:05 by the clock of the world is 11:05 in Moscow, whatever the zone of the device
    expect(question.querySelector('p')!.textContent).toBe(
      'Автоответов не было с 11:05 7 декабря мск. За это время пропущено 12 автоответов, '
      + 'за последние 15 минут — 2.',
    );

    getButton(container, 'Автоответить на 2 запроса за последние 15 минут')!.click();

    expect(mocks.answerMissed).toHaveBeenCalledTimes(1);
    expect(mocks.declineMissed).not.toHaveBeenCalled();
  });

  test('Takes a no, and a window closed any other way is a no as well', async () => {
    const { container } = await render({ missed: MISSED });

    getButton(container, 'Не отвечать')!.click();
    expect(mocks.declineMissed).toHaveBeenCalledTimes(1);

    container.querySelector<HTMLButtonElement>('.question .close')!.click();
    expect(mocks.declineMissed).toHaveBeenCalledTimes(2);
    expect(mocks.answerMissed).not.toHaveBeenCalled();
  });
});

describe('Check of a limit of Telegram', () => {
  // Three hours after the noon of the scene
  const PAUSED_UNTIL = (NOON + 3 * 3600) * 1000;
  // The bar tells the end of a pause by the clock of Moscow, whatever zone the tests are run in
  const LINE = 'Пауза до 15:00 07.12 мск после ограничения Telegram';
  const WAIT_LINE = 'Telegram просит подождать до 15:00 07.12 мск, ответы ждут';

  test('Is offered next to the button of the pause while the answers sit out a limit, and only then', async () => {
    const { container } = await render({ pausedUntil: PAUSED_UNTIL });

    expect(getBar(container).textContent).toContain(LINE);
    const buttons = Array.from(getBar(container).querySelectorAll('button')).map((button) => button.textContent);
    expect(buttons).toEqual(expect.arrayContaining(['Проверить', 'Пауза']));
    expect(buttons.indexOf('Проверить')).toBeLessThan(buttons.indexOf('Пауза'));
    expect(mocks.checkSpamNow).not.toHaveBeenCalled();

    const { container: working } = await render();
    expect(getButton(working, 'Проверить')).toBeUndefined();
    expect(getButton(working, 'Пауза')).toBeDefined();
  });

  test('Has the bot asked at the press, and tells in a window that the limit holds, until when', async () => {
    const until = PAUSED_UNTIL + 3600 * 1000;
    mocks.checkSpamNow.mockResolvedValue({ status: 'limited', until, isProbing: false });
    const { container } = await render({ pausedUntil: PAUSED_UNTIL });
    expect(container.querySelector('.question')).toBeNull();

    getButton(container, 'Проверить')!.click();

    await vi.waitFor(() => expect(container.querySelector('.question')).not.toBeNull());
    expect(mocks.checkSpamNow).toHaveBeenCalledTimes(1);
    const question = container.querySelector('.question')!;
    expect(question.querySelector('h3')!.textContent).toBe('Ограничение Telegram');
    expect(question.querySelector('p')!.textContent).toBe(
      'Telegram ещё не снял ограничение: @SpamBot ответил, что оно действует до 16:00 07.12 мск. '
      + 'Пауза продлится до этого времени.',
    );
    // Switching the answers off is another matter
    expect(mocks.saveClientSettings).not.toHaveBeenCalled();

    getButton(container, 'Понятно')!.click();
    await vi.waitFor(() => expect(container.querySelector('.question')).toBeNull());
  });

  test.each([
    ['could not be asked', { status: 'failed', detail: 'NO_ANSWER' },
      '@SpamBot не ответил. Пауза остаётся как была, попробуйте позже.'],
    ['was asked a moment ago', { status: 'tooSoon' },
      '@SpamBot только что спрашивали. Telegram считает каждое обращение к нему, '
      + 'поэтому спросить снова можно через минуту.'],
  ])('Tells in the window of a bot that %s', async (_, outcome, text) => {
    mocks.checkSpamNow.mockResolvedValue(outcome);
    const { container } = await render({ pausedUntil: PAUSED_UNTIL });

    getButton(container, 'Проверить')!.click();

    await vi.waitFor(() => expect(container.querySelector('.question p')?.textContent).toBe(text));
  });

  test('Opens no window when the limit is gone: the line of the bar tells it', async () => {
    const { container } = await render({ pausedUntil: PAUSED_UNTIL });

    getButton(container, 'Проверить')!.click();

    await vi.waitFor(() => expect(mocks.checkSpamNow).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(container.querySelector('.question')).toBeNull();
  });

  test('Says that the bot is being asked, and takes no press meanwhile', async () => {
    const { container } = await render({ pausedUntil: PAUSED_UNTIL, isCheckingSpam: true });

    expect(getButton(container, 'Проверить')).toBeUndefined();
    const button = getButton(container, 'Проверяю…')!;
    expect(button.disabled).toBe(true);

    button.click();
    expect(mocks.checkSpamNow).not.toHaveBeenCalled();
  });

  test('Counts the second button into the room the line is given', async () => {
    const { container } = await render({ pausedUntil: PAUSED_UNTIL });
    const { container: withOneButton } = await render({ settings: { ...SETTINGS, autoreply_enabled: false } });

    // The stylesheet takes the room of two buttons from the line by this class
    expect(getBar(container).className).not.toBe(getBar(withOneButton).className);
    expect(getLineLength(container)).toBe(String(LINE.length));
  });

  // Telegram names the time itself; @SpamBot knows nothing of it, so there is nothing to press
  test.each([
    ['the client waits it out by itself', { waitUntil: PAUSED_UNTIL }],
    ['the server keeps it as a pause', { pausedUntil: PAUSED_UNTIL, pausedBy: 'flood_wait' as const }],
  ])('Is not offered for a wait Telegram has named, which the line tells, when %s', async (_, scene) => {
    const { container } = await render(scene);
    const { container: withOneButton } = await render({ settings: { ...SETTINGS, autoreply_enabled: false } });

    expect(getBar(container).textContent).toContain(WAIT_LINE);
    expect(getBar(container).textContent).not.toContain(WORKING);
    expect(getButton(container, 'Проверить')).toBeUndefined();
    expect(getButton(container, 'Пауза')).toBeDefined();
    // One button, and the room of one
    expect(getBar(container).className).toBe(getBar(withOneButton).className);
    expect(getLineLength(container)).toBe(String(WAIT_LINE.length));
  });
});
