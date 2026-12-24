import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { BindingResult } from '../binding';
import type { ServiceStatus } from './labels';

const QUIET_LABEL = 'Бот подключается…';

const bindToBot = vi.fn<(options: { canSendLogin: boolean }) => Promise<BindingResult>>();
const onBindingEnd = vi.fn();

// Whether the build can bind without a message is read when the module loads, so every case loads it anew,
// the renderer among them: a component is drawn by the copy of the renderer it was built with
async function render(canBindSilently: boolean, serviceStatus: ServiceStatus) {
  vi.resetModules();
  vi.doMock('../config', () => ({ GB_BOT_USERNAMES: ['gorbushkinbot'] }));
  vi.doMock('../binding', () => ({ bindToBot, CAN_BIND_SILENTLY: canBindSilently }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // The button of the app brings half of the app with it; a plain one tells the same
  vi.doMock('../../components/ui/Button', () => ({
    default: ({ children, disabled, onClick }: { children: string; disabled?: boolean; onClick: () => void }) => (
      createElement('button', { type: 'button', disabled, onClick }, children)
    ),
  }));

  const { default: BindingSection } = await import('./BindingSection');

  const container = document.createElement('div');
  document.body.appendChild(container);

  // Without JSX: the test files are compiled without the JSX settings of the app
  const draw = (status: ServiceStatus) => {
    TeactDOM.render(createElement(BindingSection, { serviceStatus: status, onBindingEnd }), container);
  };
  draw(serviceStatus);

  return { container, draw };
}

beforeEach(() => {
  bindToBot.mockReset();
  onBindingEnd.mockReset();
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('Binding from the settings, in a build that can bind without a message', () => {
  test('Starts by itself, writes nothing to the bot and shows no button meanwhile', async () => {
    let finish: ((result: BindingResult) => void) | undefined;
    bindToBot.mockReturnValue(new Promise((resolve) => {
      finish = resolve;
    }));
    const { container } = await render(true, 'active');

    await vi.waitFor(() => expect(bindToBot).toHaveBeenCalledTimes(1));
    expect(bindToBot).toHaveBeenCalledWith({ canSendLogin: false });
    expect(container.textContent).toContain(QUIET_LABEL);
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).not.toContain('/login');

    finish!({ isBound: true });
    await vi.waitFor(() => expect(onBindingEnd).toHaveBeenCalledTimes(1));
  });

  test('Offers /login only after the quiet attempt gave nothing, and says nothing of what it ran into', async () => {
    bindToBot.mockResolvedValue({ isBound: false, error: 'noLaunchData', detail: 'BOT_APP_INVALID' });
    const { container } = await render(true, 'active');

    await vi.waitFor(() => expect(container.querySelector('button')).not.toBeNull());
    expect(container.textContent).not.toContain(QUIET_LABEL);
    expect(container.querySelector('button')!.textContent).toBe('Подключить к боту');
    expect(container.textContent).toContain('Подключите бота, чтобы настроить автоответ.');
    expect(container.textContent).toContain('команду /login');
    expect(container.textContent).not.toContain('BOT_APP_INVALID');

    bindToBot.mockResolvedValue({ isBound: false, error: 'sendFailed', detail: 'PEER_FLOOD' });
    container.querySelector('button')!.click();

    await vi.waitFor(() => expect(bindToBot).toHaveBeenLastCalledWith({ canSendLogin: true }));
    // What an attempt the seller asked for ran into is told
    await vi.waitFor(() => expect(container.textContent).toContain('PEER_FLOOD'));
    // One quiet attempt a window: the redraws after it start no other
    expect(bindToBot).toHaveBeenCalledTimes(2);
  });

  // The quiet attempt says nothing of what it ran into, this one thing apart: the seller would otherwise
  // not know why the bot is no longer connected, nor that the button brings the account back
  test('Tells of an account that was deleted on the site, and offers the button that brings it back', async () => {
    bindToBot.mockResolvedValue({ isBound: false, error: 'accountDeleted' });
    const { container } = await render(true, 'active');

    await vi.waitFor(() => expect(container.querySelector('button')).not.toBeNull());
    expect(container.textContent).toContain('Аккаунт удалён на сайте. Чтобы вернуть его, нажмите «Подключить к боту».');
    expect(container.querySelector('button')!.textContent).toBe('Подключить к боту');

    // Pressed, it is the seller's own attempt, the one that may bring the account back
    bindToBot.mockResolvedValue({ isBound: true });
    container.querySelector('button')!.click();
    await vi.waitFor(() => expect(bindToBot).toHaveBeenLastCalledWith({ canSendLogin: true }));
  });

  test('Waits for the service, offering nothing, and starts when the service is there', async () => {
    bindToBot.mockResolvedValue({ isBound: true });
    const { container, draw } = await render(true, 'starting');

    expect(bindToBot).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain(QUIET_LABEL);
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).toContain('Клиент ещё подключается к Telegram');
    expect(container.textContent).not.toContain('/login');

    draw('active');
    await vi.waitFor(() => expect(bindToBot).toHaveBeenCalledWith({ canSendLogin: false }));
  });
});

describe('Binding from the settings, in a build that names no Mini App', () => {
  test('Is by the button alone', async () => {
    bindToBot.mockResolvedValue({ isBound: true });
    const { container } = await render(false, 'active');

    expect(container.querySelector('button')!.textContent).toBe('Подключить к боту');
    expect(container.textContent).toContain('команду /login');
    expect(bindToBot).not.toHaveBeenCalled();

    container.querySelector('button')!.click();
    await vi.waitFor(() => expect(bindToBot).toHaveBeenCalledWith({ canSendLogin: true }));
  });
});
