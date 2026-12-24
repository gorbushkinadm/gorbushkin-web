import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

type Passcode = {
  hasPasscode?: boolean;
  autolockDuration?: number;
};

// The section is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render(passcode: Passcode) {
  vi.resetModules();

  vi.doMock('../../global', () => ({ getGlobal: () => ({ passcode }) }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');
  const { default: PasscodeSection } = await import('./PasscodeSection');
  const { default: styles } = await import('./GorbushkinModal.module.scss');

  const container = document.createElement('div');
  document.body.appendChild(container);
  TeactDOM.render(createElement(PasscodeSection, {}), container);

  return { container, styles };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('What a seller is told about the passcode of the app', () => {
  test('Nothing, when there is no passcode', async () => {
    const { container } = await render({});

    expect(container.textContent).toBe('');
    expect(container.firstElementChild).toBeNull();
  });

  test('Nothing about a time of the lock that is left from a passcode that was removed', async () => {
    const { container } = await render({ hasPasscode: false, autolockDuration: 300000 });

    expect(container.textContent).toBe('');
  });

  test('That a locked client answers nobody, as a note', async () => {
    const { container, styles } = await render({ hasPasscode: true });

    expect(container.querySelector('h4')!.textContent).toBe('Код-пароль');
    const text = container.querySelector('p')!;
    expect(text.textContent).toContain('Пока клиент заблокирован кодом-паролем, автоответы не работают');
    expect(text.className).toBe(styles.hint);
  });

  test('That the client will lock itself, as a warning', async () => {
    const { container, styles } = await render({ hasPasscode: true, autolockDuration: 300000 });

    const text = container.querySelector('p')!;
    expect(text.textContent).toContain('Включена автоблокировка: через 5 минут');
    expect(text.className).toBe(styles.warning);
    // Nothing to press: the lock is switched in the settings of the app
    expect(container.querySelector('button, input, a')).toBeNull();
  });
});
