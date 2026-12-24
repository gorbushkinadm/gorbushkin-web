import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientSettings } from '../types';

type Scene = {
  isConfigured?: boolean;
  isBound?: boolean;
  settings?: GbClientSettings;
  // Whether the server lets this seller answer with one text of their own
  isOneTextAllowed?: boolean;
};

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: false,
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

// The parts of the window are tested apart; here they are marks that tell which of them the window shows
async function render(scene: Scene = {}) {
  vi.resetModules();

  const { isConfigured = true, isBound = true, isOneTextAllowed = false } = scene;
  // "No settings yet" is a scene of its own
  const settings = 'settings' in scene ? scene.settings : SETTINGS;

  vi.doMock('../config', () => ({ IS_GB_CONFIGURED: isConfigured }));
  vi.doMock('./useServiceStatus', () => ({ default: () => 'active' }));
  vi.doMock('./useServerSettings', () => ({
    default: () => ({
      config: {
        autoreply: {
          enabled: true,
          min_interval_seconds: 3,
          max_age_seconds: 900,
          ...(isOneTextAllowed && { one_text_allowed: true }),
        },
        ingest: {
          allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
        },
      },
      settings,
      isBound,
      isSaving: false,
      save: vi.fn(),
      refreshServerSnapshot: vi.fn(),
    }),
  }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // Without JSX: the test files are compiled without the JSX settings of the app
  vi.doMock('./AnswerModeSection', () => ({ default: () => createElement('div', { className: 'answer-mode' }) }));
  vi.doMock('./BindingSection', () => ({ default: () => createElement('div', { className: 'binding' }) }));
  vi.doMock('./FolderSection', () => ({ default: () => createElement('div', { className: 'folder' }) }));
  vi.doMock('./GorbushkinNotice', () => ({ default: () => createElement('div', { className: 'notice' }) }));
  vi.doMock('./PasscodeSection', () => ({ default: () => createElement('div', { className: 'passcode' }) }));

  const { default: GorbushkinPanel } = await import('./GorbushkinPanel');

  const container = document.createElement('div');
  document.body.appendChild(container);
  TeactDOM.render(createElement(GorbushkinPanel, {}), container);

  return container;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('Settings of the module', () => {
  test('Have the folder of the answers, and tell about the forwarding with nothing to switch it by', async () => {
    const container = await render();

    expect(container.querySelector('.folder')).not.toBeNull();
    expect(container.querySelector('.binding')).toBeNull();
    expect(container.textContent).toContain('Пересылка чатов');
    expect(container.textContent).toContain('Клиент может отправлять на сервер Горбушкина новые сообщения');
    expect(container.textContent).toContain('Личные диалоги и остальные чаты не отправляются');
    expect(container.textContent).toContain('Пересылку включает и выключает сервис.');
    // The parts are marks here, so whatever could be pressed would be the window's own
    expect(container.querySelector('button, input')).toBeNull();
    // Where the service, the server and the bot are is not the seller's to watch
    expect(container.textContent).not.toContain('Служба');
    expect(container.textContent).not.toContain('доступен');
    expect(container.querySelector('.notice')).not.toBeNull();
  });

  test('Bind an account that is not bound before anything else', async () => {
    const container = await render({ isBound: false, settings: undefined });

    expect(container.firstElementChild!.className).toBe('binding');
    expect(container.querySelector('.folder')).toBeNull();
    // Nothing answers for an account that is not bound, so a lock stops nothing yet
    expect(container.querySelector('.passcode')).toBeNull();
    expect(container.textContent).toContain('Пересылка чатов');
  });

  test('Tell a bound account about the passcode of the app before the settings', async () => {
    const container = await render();

    // The part itself shows nothing to a seller who keeps no passcode
    expect(container.firstElementChild!.className).toBe('passcode');
  });

  test('Wait for what the server keeps about a bound account', async () => {
    const container = await render({ settings: undefined });

    // A lock stops the answers whatever the server says, so its part does not wait for the settings
    expect(container.querySelector('.passcode')).not.toBeNull();
    expect(container.textContent).toContain('Настройки ещё не получены с сервера.');
    expect(container.querySelector('.folder')).toBeNull();
    expect(container.querySelector('.binding')).toBeNull();
  });

  test('Offer no folder when the server knows none', async () => {
    const { folder_enabled: _, ...settings } = SETTINGS;
    const container = await render({ settings });

    expect(container.querySelector('.folder')).toBeNull();
    expect(container.textContent).toContain('Пересылка чатов');
  });

  test('Let a seller the server lists choose what an answer is made of', async () => {
    const settings = { ...SETTINGS, autoreply_mode: 'pricelist' as const, autoreply_text: '' };
    const container = await render({ settings, isOneTextAllowed: true });

    expect(container.querySelector('.answer-mode')).not.toBeNull();
    expect(container.querySelector('.folder')).not.toBeNull();
  });

  test('Offer no such choice to anybody else, whatever their settings keep', async () => {
    const settings = { ...SETTINGS, autoreply_mode: 'text' as const, autoreply_text: 'Всё в наличии' };
    const container = await render({ settings });

    expect(container.querySelector('.answer-mode')).toBeNull();
  });

  test('Offer no such choice with a server that knows none', async () => {
    const container = await render({ isOneTextAllowed: true });

    expect(container.querySelector('.answer-mode')).toBeNull();
  });

  test('Offer it to nobody who is not bound to the bot yet', async () => {
    const container = await render({ isBound: false, settings: undefined, isOneTextAllowed: true });

    expect(container.querySelector('.answer-mode')).toBeNull();
  });

  test('Say so when the build names no server', async () => {
    const container = await render({ isConfigured: false, isBound: false });

    expect(container.textContent).toContain('Клиент собран без адреса сервера или имени бота.');
    expect(container.querySelector('.binding')).toBeNull();
    expect(container.querySelector('.passcode')).toBeNull();
    expect(container.querySelector('.notice')).not.toBeNull();
  });
});
