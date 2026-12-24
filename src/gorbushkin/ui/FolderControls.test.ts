import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { FolderState } from '../folder';
import type { GbClientSettings, GbSettingsField } from '../types';

type ButtonProps = {
  children: string;
  onClick: () => void;
};

type ModalProps = {
  isOpen: boolean;
  title: string;
  children: unknown;
};

type CheckboxProps = {
  label: string;
  subLabel: string;
  checked: boolean;
  onCheck: (isChecked: boolean) => void;
};

type SwitchRowProps = {
  label: string;
  isChecked: boolean;
  onClick: () => void;
};

const onSave = vi.fn<(settings: GbClientSettings, fields: GbSettingsField[]) => Promise<string | undefined>>();
// What a save names as changed by the seller: the rest is the server's to keep as it has it
const SWITCH_ALONE = ['autoreply_enabled'];
const SWITCH_AND_FOLDER = ['autoreply_enabled', 'folder_enabled'];

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: false,
  ingest_enabled: false,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'week',
    week: { from: '09:00', to: '22:00' },
    days: {
      mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY,
    },
  },
};
const CONSENT_LABEL = 'Собирать эти диалоги в отдельную папку';
const SWITCH_LABEL = 'Собирать диалоги автоответчика в отдельную папку';

// The sections are drawn by the copy of the renderer they were built with, so every case loads all anew
async function render(
  section: 'autoReply' | 'folder', settings: GbClientSettings, folderState: FolderState = { status: 'ready' },
) {
  vi.resetModules();
  vi.doMock('../autoReply', () => ({
    addAutoReplyListener: () => () => {},
    checkNow: vi.fn(),
    getAutoReplyState: () => ({ isEnabled: true, queueLength: 0 }),
  }));
  vi.doMock('../folder', () => ({ addFolderListener: () => () => {}, getFolderState: () => folderState }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // The parts of the app bring half of the app with them; plain ones tell the same.
  // Without JSX: the test files are compiled without the JSX settings of the app.
  vi.doMock('../../components/ui/Button', () => ({
    default: ({ children, onClick }: ButtonProps) => createElement('button', { type: 'button', onClick }, children),
  }));
  vi.doMock('../../components/ui/Modal', () => ({
    default: ({ isOpen, title, children }: ModalProps) => (
      isOpen ? createElement('div', { className: 'dialog' }, createElement('h3', {}, title), children) : undefined
    ),
  }));
  vi.doMock('../../components/ui/Checkbox', () => ({
    default: ({
      label, subLabel, checked, onCheck,
    }: CheckboxProps) => createElement('button', {
      type: 'button',
      className: 'checkbox',
      title: subLabel,
      'aria-checked': String(checked),
      onClick: () => onCheck(!checked),
    }, label),
  }));
  vi.doMock('./SwitchRow', () => ({
    default: ({ label, isChecked, onClick }: SwitchRowProps) => createElement('button', {
      type: 'button', className: 'switch', 'aria-checked': String(isChecked), onClick,
    }, label),
  }));

  const container = document.createElement('div');
  document.body.appendChild(container);

  if (section === 'autoReply') {
    const { default: useAutoReplySwitch } = await import('./useAutoReplySwitch');
    const { default: AutoReplyConsent } = await import('./AutoReplyConsent');
    // The switch of the answers as the bar has it: a control, and the consent it opens
    const AutoReplySwitch = () => {
      const {
        switchAutoReply, isConsentOpen, folderOption, handleConsent, closeConsent,
      } = useAutoReplySwitch(settings, onSave);

      return createElement(
        'div',
        {},
        createElement('button', {
          type: 'button',
          className: 'switch',
          onClick: () => switchAutoReply(!settings.autoreply_enabled),
        }, 'Автоответ'),
        createElement(AutoReplyConsent, {
          isOpen: isConsentOpen, option: folderOption, onConfirm: handleConsent, onClose: closeConsent,
        }),
      );
    };
    TeactDOM.render(createElement(AutoReplySwitch, {}), container);
  } else {
    const { default: FolderSection } = await import('./FolderSection');
    TeactDOM.render(createElement(FolderSection, {
      settings, serviceStatus: 'active', isSaving: false, onSave,
    }), container);
  }

  return container;
}

function getSwitch(container: HTMLElement) {
  return container.querySelector<HTMLButtonElement>('.switch')!;
}

function getButton(container: HTMLElement, caption: string) {
  return Array.from(container.querySelectorAll('button')).find((button) => button.textContent === caption)!;
}

// The window of the consent, once it is open
async function openConsent(container: HTMLElement) {
  getSwitch(container).click();
  await vi.waitFor(() => expect(container.querySelector('.dialog')).not.toBeNull());

  return container.querySelector<HTMLElement>('.dialog')!;
}

beforeEach(() => {
  onSave.mockReset();
  onSave.mockResolvedValue(undefined);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
  ['../autoReply', '../folder', '../../components/ui/Button', '../../components/ui/Modal',
    '../../components/ui/Checkbox', './SwitchRow'].forEach((path) => vi.doUnmock(path));
});

describe('Consent to the auto-reply', () => {
  test('Offers the folder to a seller who has not been asked, with the box checked', async () => {
    const container = await render('autoReply', { ...SETTINGS, folder_enabled: 'unasked' });
    const dialog = await openConsent(container);

    const box = dialog.querySelector('.checkbox')!;
    expect(box.textContent).toBe(CONSENT_LABEL);
    expect(box.getAttribute('title')).toContain('«🤖Re»');
    expect(box.getAttribute('aria-checked')).toBe('true');

    getButton(dialog, 'Включить').click();
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    expect(onSave).toHaveBeenCalledWith(
      { ...SETTINGS, autoreply_enabled: true, folder_enabled: true }, SWITCH_AND_FOLDER,
    );
  });

  test('Keeps a "no" to the folder as well as a "yes"', async () => {
    const container = await render('autoReply', { ...SETTINGS, folder_enabled: 'unasked' });
    const dialog = await openConsent(container);

    dialog.querySelector<HTMLButtonElement>('.checkbox')!.click();
    await vi.waitFor(() => (
      expect(container.querySelector('.checkbox')!.getAttribute('aria-checked')).toBe('false')
    ));

    getButton(container, 'Включить').click();
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    expect(onSave).toHaveBeenCalledWith(
      { ...SETTINGS, autoreply_enabled: true, folder_enabled: false }, SWITCH_AND_FOLDER,
    );
  });

  test.each([true, false])('Does not ask again a seller whose answer was %s', async (isFolderEnabled) => {
    const settings = { ...SETTINGS, folder_enabled: isFolderEnabled };
    const container = await render('autoReply', settings);
    const dialog = await openConsent(container);

    expect(dialog.querySelector('.checkbox')).toBeNull();

    getButton(dialog, 'Включить').click();
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    // The answer about the folder was given before: this save says nothing of it
    expect(onSave).toHaveBeenCalledWith({ ...settings, autoreply_enabled: true }, SWITCH_ALONE);
  });

  test('Offers no folder when the server knows none', async () => {
    const container = await render('autoReply', SETTINGS);
    const dialog = await openConsent(container);

    expect(dialog.querySelector('.checkbox')).toBeNull();

    getButton(dialog, 'Включить').click();
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    // Saved as it came: without a switch the request of the save has no such key
    expect(onSave.mock.calls[0][0].folder_enabled).toBeUndefined();
    expect(onSave.mock.calls[0][1]).toEqual(SWITCH_ALONE);
  });

  test('Saves nothing when the seller declines, and asks about the folder the next time again', async () => {
    const container = await render('autoReply', { ...SETTINGS, folder_enabled: 'unasked' });
    const dialog = await openConsent(container);

    getButton(dialog, 'Отмена').click();
    await vi.waitFor(() => expect(container.querySelector('.dialog')).toBeNull());
    expect(onSave).not.toHaveBeenCalled();

    expect((await openConsent(container)).querySelector('.checkbox')).not.toBeNull();
  });

  test('Is not asked for to turn the auto-reply off, and the folder is left unanswered', async () => {
    const settings: GbClientSettings = { ...SETTINGS, autoreply_enabled: true, folder_enabled: 'unasked' };
    const container = await render('autoReply', settings);

    getSwitch(container).click();
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    expect(onSave).toHaveBeenCalledWith({ ...settings, autoreply_enabled: false }, SWITCH_ALONE);
    expect(container.querySelector('.dialog')).toBeNull();
  });
});

describe('Switch of the folder', () => {
  test.each([true, false])('Turns the folder the other way when it is %s', async (isFolderEnabled) => {
    const settings = { ...SETTINGS, folder_enabled: isFolderEnabled };
    const container = await render('folder', settings);

    const row = getSwitch(container);
    expect(row.textContent).toBe(SWITCH_LABEL);
    expect(row.getAttribute('aria-checked')).toBe(String(isFolderEnabled));

    row.click();
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    // The switch of the answers goes as the page remembers it, and is not named: the server keeps its own
    expect(onSave).toHaveBeenCalledWith({ ...settings, folder_enabled: !isFolderEnabled }, ['folder_enabled']);
  });

  test('Tells how the folder stands only while it is on, and what it is for at any time', async () => {
    const on = await render('folder', { ...SETTINGS, folder_enabled: true }, { status: 'noBot' });
    expect(on.textContent).toContain('Папка не создана: бот не найден в Telegram.');
    expect(on.textContent).toContain('появится во всех ваших приложениях Telegram');

    const off = await render('folder', { ...SETTINGS, folder_enabled: false }, { status: 'noBot' });
    expect(off.textContent).not.toContain('Папка не создана');
    expect(off.textContent).toContain('появится во всех ваших приложениях Telegram');
  });

  test('Shows why the switch was not saved', async () => {
    onSave.mockResolvedValue('Сервер не ответил. Попробуйте позже.');
    const container = await render('folder', { ...SETTINGS, folder_enabled: false });

    getSwitch(container).click();

    await vi.waitFor(() => expect(container.textContent).toContain('Сервер не ответил. Попробуйте позже.'));
  });
});
