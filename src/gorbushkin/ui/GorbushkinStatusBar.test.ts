import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientConfig, GbClientSettings } from '../types';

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
  option?: { label: string };
  onConfirm: () => void;
};

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const CONFIG: GbClientConfig = {
  autoreply: { enabled: true, min_interval_seconds: 3, max_age_seconds: 900 },
  ingest: {
    allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
  },
};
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
const PAGE_CLASS = 'gb-has-status-bar';
// Noon in Moscow, inside the hours of `SETTINGS`
const NOON = Date.UTC(2026, 11, 7, 9) / 1000;

const mocks = vi.hoisted(() => ({
  saveClientSettings: vi.fn(),
  refreshServerState: vi.fn(),
  stopServerWatch: vi.fn(),
  watchServerState: vi.fn(),
}));

type Scene = {
  global?: Partial<TestGlobal>;
  settings?: GbClientSettings;
  config?: GbClientConfig;
  isBound?: boolean;
  isAutoBindingAhead?: boolean;
  canBindSilently?: boolean;
  isServiceActive?: boolean;
  siteUrl?: string;
  serverTime?: number;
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
    isAutoBindingAhead = false, canBindSilently = false,
    siteUrl = 'https://gorbushkinbot.ru', serverTime = NOON,
  } = scene;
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
    getAutoReplyState: () => ({ isEnabled: true, queueLength: 0 }),
  }));
  vi.doMock('../lifecycle', () => ({
    addOnlineListener: () => () => {},
    addServiceListener: () => () => {},
    getIsOnline: () => true,
    getIsServiceActive: () => isServiceActive,
  }));
  vi.doMock('../serverState', () => ({
    addServerStateListener: () => () => {},
    refreshServerState: mocks.refreshServerState,
    watchServerState: mocks.watchServerState,
  }));
  vi.doMock('../backend', () => ({
    GbApiError: class extends Error {},
    saveClientSettings: mocks.saveClientSettings,
  }));
  vi.doMock('./moduleState', () => ({
    selectCurrentUserId: () => global.currentUserId,
    selectIsMasterTab: () => true,
    getServerSnapshot: () => (isBound ? { config, settings, isBound } : { isBound }),
  }));
  vi.doMock('../../util/serverTime', () => ({ getServerTime: () => serverTime }));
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
    default: ({ isOpen, option, onConfirm }: ConsentProps) => (isOpen ? createElement(
      'div',
      { className: 'consent' },
      option?.label,
      createElement('button', { type: 'button', className: 'agree', onClick: onConfirm }, 'Включить'),
    ) : undefined),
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

  return { container, changeGlobal, remove };
}

function getButton(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll('button')).find((button) => button.textContent === label);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.watchServerState.mockReturnValue(mocks.stopServerWatch);
  mocks.saveClientSettings.mockResolvedValue(SETTINGS);
  mocks.refreshServerState.mockResolvedValue(undefined);
});

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.classList.remove(PAGE_CLASS);
  vi.resetModules();
});

describe('Bar over the page', () => {
  test('Says how the answers are doing and leads to the windows of the module and to the site', async () => {
    const { container } = await render();

    const bar = container.querySelector('[role="region"]')!;
    expect(bar.getAttribute('aria-label')).toBe('Автоматические ответы');
    expect(bar.textContent).toContain('Автоматические ответы работают');
    // How many answers went out is told in the window of the journal
    expect(bar.textContent).not.toContain('отвечено');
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
    expect(container.textContent).toContain('Автоматические ответы работают');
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
    expect(mocks.saveClientSettings).toHaveBeenCalledWith({ ...SETTINGS, autoreply_enabled: false });
    expect(container.querySelector('.consent')).toBeNull();
    // What the server has kept is read back for every place that shows it
    await vi.waitFor(() => expect(mocks.refreshServerState).toHaveBeenCalledTimes(1));
  });

  test('Turns the answers on only after the seller has agreed', async () => {
    const { container } = await render({ settings: { ...SETTINGS, autoreply_enabled: false } });
    expect(container.textContent).toContain('Автоматические ответы на паузе');

    getButton(container, 'Включить')!.click();

    await vi.waitFor(() => expect(container.querySelector('.consent')).not.toBeNull());
    expect(mocks.saveClientSettings).not.toHaveBeenCalled();

    container.querySelector<HTMLButtonElement>('.agree')!.click();

    await vi.waitFor(() => expect(mocks.saveClientSettings).toHaveBeenCalledTimes(1));
    expect(mocks.saveClientSettings).toHaveBeenCalledWith({ ...SETTINGS, autoreply_enabled: true });
    await vi.waitFor(() => expect(container.querySelector('.consent')).toBeNull());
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
    });
  });

  test('Tells what went wrong with a change, in place of the state', async () => {
    mocks.saveClientSettings.mockRejectedValue(new Error('boom'));
    const { container } = await render();

    getButton(container, 'Пауза')!.click();

    await vi.waitFor(() => expect(container.textContent).toContain('Не удалось сохранить: boom'));
    expect(container.textContent).not.toContain('Автоматические ответы работают');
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

  test('Shows no link to the site in a build that names none', async () => {
    const { container } = await render({ siteUrl: '' });

    expect(container.querySelector('a')).toBeNull();
    expect(getButton(container, 'Настройки')).toBeDefined();
  });
});
