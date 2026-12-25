import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

import type { ModuleView } from './labels';

type ModalProps = {
  className?: string;
  isOpen?: boolean;
  title?: string;
  children?: unknown;
};

const onClose = vi.fn();

// The window is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render(view: ModuleView) {
  vi.resetModules();

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // Without JSX: the test files are compiled without the JSX settings of the app
  vi.doMock('../../components/ui/Modal', () => ({
    default: ({
      className, isOpen, title, children,
    }: ModalProps) => (
      isOpen ? createElement('div', { className: `dialog ${className}` }, createElement('h3', {}, title), children)
        : undefined
    ),
  }));
  // What each window is made of has tests of its own
  const buildPanel = (name: string) => ({
    default: ({ onClose: close }: { onClose?: () => void }) => (
      createElement('button', { type: 'button', className: 'panel', onClick: close }, name)
    ),
  });
  vi.doMock('./SchedulePanel', () => buildPanel('schedule'));
  vi.doMock('./JournalPanel', () => buildPanel('journal'));
  vi.doMock('./GorbushkinPanel', () => buildPanel('settings'));
  vi.doMock('./UsersPanel', () => buildPanel('users'));

  const { default: GorbushkinModal } = await import('./GorbushkinModal');
  const { default: styles } = await import('./GorbushkinModal.module.scss');

  const container = document.createElement('div');
  document.body.appendChild(container);
  TeactDOM.render(createElement(GorbushkinModal, { isOpen: true, view, onClose }), container);

  return { container, styles };
}

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('Window of the module', () => {
  test.each<[ModuleView, string, boolean]>([
    ['schedule', 'Расписание автоответов', false],
    ['journal', 'Журнал автоответов', true],
    ['settings', 'Настройки', false],
    ['users', 'Список пользователей', true],
  ])('Shows "%s" under its title and nothing else, and is as wide as that needs', async (view, title, isWide) => {
    const { container, styles } = await render(view);

    expect(container.querySelector('h3')!.textContent).toBe(title);
    expect(Array.from(container.querySelectorAll('.panel')).map((panel) => panel.textContent)).toEqual([view]);
    expect(styles.wide).toBeTruthy();
    expect(container.querySelector('.dialog')!.classList.contains(styles.wide)).toBe(isWide);
  });

  // It closes for the chat of a user to come in sight
  test('Lets the list of the users close it', async () => {
    const { container } = await render('users');

    container.querySelector<HTMLButtonElement>('.panel')!.click();

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
