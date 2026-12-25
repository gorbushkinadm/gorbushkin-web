import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientUser, GbClientUsers } from '../types';

// Three in the afternoon in Moscow
const NOW = Date.parse('2026-12-25T12:00:00Z');
const REFRESH_INTERVAL_MS = 30000;

const IVAN: GbClientUser = {
  telegram_user_id: 1001,
  first_name: 'Иван',
  last_name: 'Петров',
  username: 'ivan',
  online: true,
  seen_at: Date.parse('2026-12-25T11:59:30Z') / 1000,
  first_seen_at: Date.parse('2026-12-02T09:00:00Z') / 1000,
  paid: true,
  autoreply: { enabled: true },
  last_sent_at: Date.parse('2026-12-25T11:40:00Z') / 1000,
  sent_today: 12,
};
const ANNA: GbClientUser = {
  telegram_user_id: 1002,
  first_name: 'Анна',
  last_name: '',
  username: '',
  online: false,
  seen_at: Date.parse('2026-12-24T06:10:00Z') / 1000,
  first_seen_at: Date.parse('2026-12-20T09:00:00Z') / 1000,
  paid: false,
  autoreply: { enabled: false, reason: 'disabled' },
  sent_today: 0,
};

const mocks = {
  fetchClientUsers: vi.fn<() => Promise<GbClientUsers>>(),
  openChatByUsername: vi.fn(),
  onClose: vi.fn(),
};

class GbApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// The window is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render() {
  vi.resetModules();

  vi.doMock('../../global', () => ({
    getActions: () => ({ openChatByUsername: mocks.openChatByUsername }),
  }));
  vi.doMock('../backend', () => ({ fetchClientUsers: mocks.fetchClientUsers, GbApiError }));
  vi.doMock('../clock', () => ({ getServerNow: () => NOW }));
  vi.doMock('../log', () => ({ logGb: () => {} }));

  const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
  const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');
  const { default: UsersPanel } = await import('./UsersPanel');

  const container = document.createElement('div');
  document.body.appendChild(container);
  TeactDOM.render(createElement(UsersPanel, { onClose: mocks.onClose }), container);

  // The interval the list is read again by
  const getRefresh = () => {
    const index = setIntervalSpy.mock.calls.findIndex(([, delay]) => delay === REFRESH_INTERVAL_MS);
    if (index < 0) return undefined;

    return {
      run: setIntervalSpy.mock.calls[index][0] as () => void,
      isStopped: () => clearIntervalSpy.mock.calls.some(([id]) => id === setIntervalSpy.mock.results[index].value),
    };
  };
  // The users in the order of the window, each with its cells
  const getRows = () => (
    Array.from(container.querySelectorAll('[role="row"]')).map((row) => (
      Array.from(row.querySelectorAll('[role="cell"]')).map((cell) => cell.textContent)
    )).filter((cells) => cells.length)
  );
  const remove = () => {
    TeactDOM.render(undefined, container);
  };

  return {
    container, getRefresh, getRows, remove,
  };
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.fetchClientUsers.mockResolvedValue({ online_seconds: 180, users: [ANNA, IVAN] });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('Window of the users of the client', () => {
  test('Tells of every user who they are, whether they are here and how their answers stand', async () => {
    const { container, getRows } = await render();
    expect(container.textContent).toBe('Загружаю список…');

    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    expect(container.textContent).not.toContain('Загружаю');
    expect(container.textContent).toContain('Всего: 2, онлайн: 1. Автоответы включены: 1, идут сейчас: 1.');
    expect(container.textContent).toContain('Онлайн — клиент открыт и обращался к серверу за последние 3 минуты.');
    expect(Array.from(container.querySelectorAll('[role="columnheader"]')).map((title) => title.textContent)).toEqual([
      'Пользователь', 'Статус', 'Последняя активность', 'Автоответы', 'Последний автоответ', 'В клиенте с',
    ]);
    // The words before a fact are those of a card, and the stylesheet hides them in the table
    expect(getRows()).toEqual([
      ['Иван ПетровPro@ivan · id 1001', 'Онлайн', 'активность: 14:59 25.12', 'Автоответы: Включены',
        'Последний автоответ: 14:40 25.12сегодня: 12', 'В клиенте с 02.12.2026'],
      ['Аннаid 1002', 'Офлайн', 'активность: 09:10 24.12', 'Автоответы: Выключены',
        'Последний автоответ: ещё не было', 'В клиенте с 20.12.2026'],
    ]);
  });

  test('Says a name once when the username or the id is all there is of it', async () => {
    mocks.fetchClientUsers.mockResolvedValue({
      online_seconds: 180,
      users: [
        { ...ANNA, first_name: '', username: 'anna', seen_at: ANNA.seen_at + 1 }, { ...ANNA, first_name: '' },
      ],
    });
    const { getRows } = await render();

    await vi.waitFor(() => expect(getRows()).toHaveLength(2));
    expect(getRows().map(([name]) => name)).toEqual(['@annaid 1002', 'id 1002']);
  });

  test('Opens the chat with a user by the username, and closes for that', async () => {
    const { container, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    // Whoever has no username has nothing to press
    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons.map((button) => button.textContent)).toEqual(['@ivan']);

    buttons[0].click();

    await vi.waitFor(() => expect(mocks.openChatByUsername).toHaveBeenCalledWith({ username: 'ivan' }));
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
  });

  test('Reads the list again while it is open, and no longer than that', async () => {
    const { container, getRefresh, getRows, remove } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));
    expect(mocks.fetchClientUsers).toHaveBeenCalledTimes(1);

    mocks.fetchClientUsers.mockResolvedValue({ online_seconds: 180, users: [{ ...IVAN, online: false }] });
    getRefresh()!.run();

    await vi.waitFor(() => expect(getRows()).toHaveLength(1));
    expect(container.textContent).toContain('Всего: 1, онлайн: 0.');
    expect(getRefresh()!.isStopped()).toBe(false);

    remove();

    await vi.waitFor(() => expect(getRefresh()!.isStopped()).toBe(true));
  });

  test('Asks for nothing in a tab that is not on the screen, once it has the list', async () => {
    const { getRefresh, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));
    const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);

    getRefresh()!.run();
    expect(mocks.fetchClientUsers).toHaveBeenCalledTimes(1);

    hiddenSpy.mockReturnValue(false);
    getRefresh()!.run();
    expect(mocks.fetchClientUsers).toHaveBeenCalledTimes(2);
  });

  test('Keeps what it has read under the word of a reading that failed, and drops the word with the next', async () => {
    const { container, getRefresh, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    mocks.fetchClientUsers.mockRejectedValueOnce(new GbApiError(0, 'Failed to fetch'));
    getRefresh()!.run();

    await vi.waitFor(() => expect(container.textContent).toContain('Сервер не ответил.'));
    expect(getRows()).toHaveLength(2);

    getRefresh()!.run();

    await vi.waitFor(() => expect(container.textContent).not.toContain('Сервер не ответил.'));
    expect(getRows()).toHaveLength(2);
  });

  test('Tells whoever is no admin any more that the list is not for them', async () => {
    mocks.fetchClientUsers.mockRejectedValue(new GbApiError(403, 'the list of the users is for the admins'));
    const { container, getRows } = await render();

    await vi.waitFor(() => (
      expect(container.textContent).toBe('Список пользователей доступен только администраторам.')
    ));
    expect(getRows()).toHaveLength(0);
  });

  test('Says that there is nobody rather than show an empty table', async () => {
    mocks.fetchClientUsers.mockResolvedValue({ online_seconds: 180, users: [] });
    const { container } = await render();

    await vi.waitFor(() => expect(container.textContent).toContain('В клиент ещё никто не входил.'));
    expect(container.querySelector('[role="table"]')).toBeNull();
  });
});
