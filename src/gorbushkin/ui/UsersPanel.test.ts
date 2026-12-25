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

type NamedUser = { user: { id: string } } | undefined;

const mocks = {
  fetchClientUsers: vi.fn<() => Promise<GbClientUsers>>(),
  findNamedUser: vi.fn<(userId: string, username: string) => Promise<NamedUser>>(),
  openChat: vi.fn(),
  showNotification: vi.fn(),
  onClose: vi.fn(),
};

class GbApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// The window listens to the page, which the cases of the file share: it is taken away with the case it is of
let endWindow: (() => Promise<void>) | undefined;

// The window is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render() {
  vi.resetModules();

  vi.doMock('../../global', () => ({
    getActions: () => ({ openChat: mocks.openChat, showNotification: mocks.showNotification }),
  }));
  vi.doMock('../backend', () => ({ fetchClientUsers: mocks.fetchClientUsers, GbApiError }));
  vi.doMock('../resolve', () => ({ findNamedUser: mocks.findNamedUser }));
  vi.doMock('../clock', () => ({ getServerNow: () => NOW }));
  vi.doMock('../log', () => ({ logGb: () => {} }));

  const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
  const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');
  const { default: UsersPanel } = await import('./UsersPanel');
  const { default: styles } = await import('./UsersPanel.module.scss');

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
  const remove = async () => {
    TeactDOM.render(undefined, container);
    await vi.waitFor(() => expect(getRefresh()!.isStopped()).toBe(true));
  };
  endWindow = remove;

  // Whose usernames Telegram is being asked about
  const getAsking = () => (
    Array.from(container.querySelectorAll('button')).filter((button) => button.classList.contains(styles.asking))
      .map((button) => button.textContent)
  );

  return {
    container, getAsking, getRefresh, getRows, remove,
  };
}

// An answer that comes when the case says so
function defer<T>() {
  let resolve: (value: T) => void;
  let reject: (reason: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });

  return { promise, resolve: resolve!, reject: reject! };
}

function pressUsername(container: HTMLElement, username: string) {
  Array.from(container.querySelectorAll('button')).find((button) => button.textContent === `@${username}`)!.click();
}

// The tab leaves the screen, or is back on it
function setHidden(isHidden: boolean) {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(isHidden);
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.fetchClientUsers.mockResolvedValue({ online_seconds: 180, users: [ANNA, IVAN] });
  mocks.findNamedUser.mockImplementation((userId) => Promise.resolve({ user: { id: userId } }));
});

afterEach(async () => {
  await endWindow?.();
  endWindow = undefined;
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

  test('Opens the chat with the user a username is known to lead to, and closes for that', async () => {
    const { container, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    // Whoever has no username has nothing to press
    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons.map((button) => button.textContent)).toEqual(['@ivan']);

    buttons[0].click();

    await vi.waitFor(() => expect(mocks.openChat).toHaveBeenCalledWith({ id: '1001' }));
    expect(mocks.findNamedUser).toHaveBeenCalledWith('1001', 'ivan');
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  // The admin would write to whoever has taken the username since
  test('Opens nobody when the username is not of that user any more, and says so over the list', async () => {
    mocks.findNamedUser.mockResolvedValue(undefined);
    const { container, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    pressUsername(container, 'ivan');

    await vi.waitFor(() => expect(mocks.showNotification).toHaveBeenCalledWith({
      message: 'Чат не открыт: @ivan больше не принадлежит этому пользователю.',
    }));
    expect(mocks.openChat).not.toHaveBeenCalled();
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(getRows()).toHaveLength(2);
  });

  test('Tells why Telegram has not said whose the username is, and asks again at the next press', async () => {
    mocks.findNamedUser.mockRejectedValueOnce({ message: 'FLOOD_WAIT_600' });
    const { container, getAsking, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    pressUsername(container, 'ivan');

    await vi.waitFor(() => expect(mocks.showNotification).toHaveBeenCalledWith({
      message: 'Не удалось открыть чат с @ivan: FLOOD_WAIT_600',
    }));
    expect(mocks.openChat).not.toHaveBeenCalled();
    expect(mocks.onClose).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(getAsking()).toEqual([]));

    pressUsername(container, 'ivan');

    await vi.waitFor(() => expect(mocks.openChat).toHaveBeenCalledWith({ id: '1001' }));
  });

  test('Asks once however often a username is pressed, and opens the one that was pressed last', async () => {
    const petr = { ...ANNA, username: 'petr' };
    mocks.fetchClientUsers.mockResolvedValue({ online_seconds: 180, users: [petr, IVAN] });
    const answers = { 1001: defer<NamedUser>(), 1002: defer<NamedUser>() };
    mocks.findNamedUser.mockImplementation((userId) => answers[Number(userId) as keyof typeof answers].promise);
    const { container, getAsking, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    pressUsername(container, 'ivan');
    // A press that has nothing to show yet does not look lost
    await vi.waitFor(() => expect(getAsking()).toEqual(['@ivan']));
    pressUsername(container, 'ivan');
    expect(mocks.findNamedUser.mock.calls).toEqual([['1001', 'ivan']]);
    pressUsername(container, 'petr');
    await vi.waitFor(() => expect(getAsking().sort()).toEqual(['@ivan', '@petr']));
    expect(mocks.findNamedUser.mock.calls).toEqual([['1001', 'ivan'], ['1002', 'petr']]);

    answers[1001].resolve({ user: { id: '1001' } });
    await vi.waitFor(() => expect(getAsking()).toEqual(['@petr']));
    expect(mocks.openChat).not.toHaveBeenCalled();
    answers[1002].resolve({ user: { id: '1002' } });

    await vi.waitFor(() => expect(mocks.openChat).toHaveBeenCalled());
    expect(mocks.openChat.mock.calls).toEqual([[{ id: '1002' }]]);
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['whose the username is', { user: { id: '1001' } }],
    ['that it is of nobody', undefined],
  ])('Does nothing when Telegram says %s after the window was closed', async (_, answer) => {
    const { promise, resolve } = defer<NamedUser>();
    mocks.findNamedUser.mockReturnValue(promise);
    const { container, getRows, remove } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    pressUsername(container, 'ivan');
    await remove();
    resolve(answer);
    await promise;
    await Promise.resolve();

    expect(mocks.openChat).not.toHaveBeenCalled();
    expect(mocks.showNotification).not.toHaveBeenCalled();
    expect(mocks.onClose).not.toHaveBeenCalled();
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

    await remove();

    expect(getRefresh()!.isStopped()).toBe(true);
  });

  test('Is read in a tab that is not on the screen as well, but once', async () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const { getRefresh, getRows } = await render();

    await vi.waitFor(() => expect(getRows()).toHaveLength(2));
    getRefresh()!.run();
    expect(mocks.fetchClientUsers).toHaveBeenCalledTimes(1);
  });

  test('Asks for nothing while the tab is off the screen, and at once when it is back', async () => {
    const { getRefresh, getRows, remove } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    setHidden(true);
    getRefresh()!.run();
    expect(mocks.fetchClientUsers).toHaveBeenCalledTimes(1);

    mocks.fetchClientUsers.mockResolvedValue({ online_seconds: 180, users: [IVAN] });
    setHidden(false);
    expect(mocks.fetchClientUsers).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(getRows()).toHaveLength(1));

    await remove();
    setHidden(false);
    expect(mocks.fetchClientUsers).toHaveBeenCalledTimes(2);
  });

  test('Leaves nothing behind that listens to the page once it is closed', async () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const getListeners = (spy: typeof addSpy | typeof removeSpy) => (
      spy.mock.calls.filter(([type]) => type === 'visibilitychange').map(([, listener]) => listener)
    );
    const { getRows, remove } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));
    expect(getListeners(addSpy)).not.toHaveLength(0);

    await remove();

    expect(getListeners(removeSpy)).toEqual(getListeners(addSpy));
  });

  test('Shows the later of two readings, whichever answer comes last', async () => {
    const { container, getRefresh, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));
    const early = defer<GbClientUsers>();
    const broken = defer<GbClientUsers>();
    mocks.fetchClientUsers.mockReturnValueOnce(early.promise).mockReturnValueOnce(broken.promise)
      .mockResolvedValue({ online_seconds: 180, users: [IVAN] });

    getRefresh()!.run();
    getRefresh()!.run();
    getRefresh()!.run();
    await vi.waitFor(() => expect(getRows()).toHaveLength(1));

    early.resolve({ online_seconds: 180, users: [ANNA, IVAN] });
    broken.reject(new GbApiError(403, 'the list of the users is for the admins'));
    // Time for a word that would be wrong to come up
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });

    expect(getRows()).toHaveLength(1);
    expect(container.textContent).toContain('Всего: 1');
    expect(container.textContent).not.toContain('только администраторам');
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

  // The names are of people, and whoever is refused them has no business with those read before
  test.each([
    [403, 'the list of the users is for the admins', 'Список пользователей доступен только администраторам.'],
    [401, 'Not bound', 'Бот не подключён.'],
  ])('Takes the list off the screen when the server answers %s, and has it back with the next', async (
    status, message, label,
  ) => {
    const { container, getRefresh, getRows } = await render();
    await vi.waitFor(() => expect(getRows()).toHaveLength(2));

    mocks.fetchClientUsers.mockRejectedValueOnce(new GbApiError(status, message));
    getRefresh()!.run();

    await vi.waitFor(() => expect(container.textContent).toBe(label));

    getRefresh()!.run();

    await vi.waitFor(() => expect(getRows()).toHaveLength(2));
    expect(container.textContent).not.toContain(label);
  });

  test('Says that there is nobody rather than show an empty table', async () => {
    mocks.fetchClientUsers.mockResolvedValue({ online_seconds: 180, users: [] });
    const { container } = await render();

    await vi.waitFor(() => expect(container.textContent).toContain('В клиент ещё никто не входил.'));
    expect(container.querySelector('[role="table"]')).toBeNull();
  });
});
