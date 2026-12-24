import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

import type { GbJournalEntry } from '../journal';

const USER_ID = '1000';
const HOUR_MS = 60 * 60 * 1000;
// 12:05:07 in Moscow
const MOMENT = Date.parse('2026-11-27T09:05:07Z');

// The section is drawn by the copy of the renderer it was built with, so every case loads all anew.
// `lead` is how far the clock of the device is ahead of the real time now.
async function render(entries: GbJournalEntry[], lead = 0) {
  vi.resetModules();

  vi.doMock('../../global', () => ({ getGlobal: () => ({}) }));
  vi.doMock('../../global/selectors', () => ({
    selectUser: (_: unknown, userId: string) => (userId === '777' ? { firstName: 'Иван' } : undefined),
  }));
  vi.doMock('../clock', () => ({ getDeviceClockLead: () => lead }));
  vi.doMock('../log', () => ({ logGb: () => {} }));
  // The record itself is kept by the browser; how a moment is read from an entry is the journal's own
  vi.doMock('../journal', async (importOriginal) => ({
    ...await importOriginal<typeof import('../journal')>(),
    addJournalListener: () => () => {},
    getJournalEntries: () => Promise.resolve(entries),
  }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');
  const { default: JournalSection } = await import('./JournalSection');
  const { default: styles } = await import('./GorbushkinModal.module.scss');

  const container = document.createElement('div');
  document.body.appendChild(container);
  TeactDOM.render(createElement(JournalSection, { currentUserId: USER_ID }), container);

  // A line of the journal is a pair of cells: the time and what happened
  const getLines = () => Array.from(container.querySelectorAll('span'))
    .filter((cell) => cell.nextElementSibling?.tagName === 'SPAN' && !cell.previousElementSibling)
    .map((cell) => [cell.textContent, cell.nextElementSibling!.textContent]);

  // What a line says of how it ended, by the colour it is given, and what the code says after it
  const getOutcomes = (kind: 'journalSkip' | 'failure' | 'success' | 'journalDetail') => (
    Array.from(container.querySelectorAll(`.${styles[kind]}`)).map((cell) => cell.textContent)
  );

  return { container, getLines, getOutcomes };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('Record of what the client has done', () => {
  test('Says over the column of time that it is the time of Moscow', async () => {
    const { getLines } = await render([{
      userId: USER_ID, date: MOMENT, lead: 0, type: 'bound',
    }]);

    await vi.waitFor(() => expect(getLines().length).toBe(2));
    expect(getLines()[0]).toEqual(['Время, мск', 'Событие']);
    expect(getLines()[1]).toEqual(['12:05:07 27.11', 'Подключение к боту: Подключено']);
  });

  test('Writes the time of Moscow whatever the clock of the device showed', async () => {
    const { getLines } = await render([
      // Written by a laptop set ten hours ahead, which has been put right since
      {
        userId: USER_ID, date: MOMENT + 10 * HOUR_MS, lead: 10 * HOUR_MS, type: 'autoreply', status: 'sent',
        notificationId: 2, peerId: '777',
      },
      {
        userId: USER_ID, date: MOMENT - 60000, lead: 0, type: 'autoreply', status: 'sent', notificationId: 1,
      },
    ]);

    await vi.waitFor(() => expect(getLines().length).toBe(3));
    expect(getLines().slice(1)).toEqual([
      ['12:05:07 27.11', 'Автоответ → Иван: Отправлено'],
      ['12:04:07 27.11', 'Автоответ: Отправлено'],
    ]);
  });

  test('Reads an entry written before it kept the lead by the lead the device has now', async () => {
    const { getLines } = await render([{
      userId: USER_ID, date: MOMENT + 10 * HOUR_MS, type: 'bound',
    }], 10 * HOUR_MS);

    await vi.waitFor(() => expect(getLines().length).toBe(2));
    expect(getLines()[1][0]).toBe('12:05:07 27.11');
  });

  test('Tells of a buyer who was not written to again', async () => {
    const { getLines } = await render([{
      userId: USER_ID, date: MOMENT, lead: 0, type: 'autoreply', status: 'repeat', notificationId: 5, peerId: '777',
    }]);

    await vi.waitFor(() => expect(getLines().length).toBe(2));
    expect(getLines()[1][1]).toBe('Автоответ → Иван: Не отправлено: этот пользователь уже получал текст');
  });

  // The journal said "Ошибка skipped: stale" in red of a request that had only grown too old
  test('Tells of an answer that was not written because it would have come too late, as no failure', async () => {
    const { getLines, getOutcomes } = await render([
      {
        userId: USER_ID, date: MOMENT, lead: 0, type: 'autoreply', status: 'failed', notificationId: 5, peerId: '777',
        detail: 'skipped: stale',
      },
      {
        userId: USER_ID, date: MOMENT - 1000, lead: 0, type: 'autoreply', status: 'failed', notificationId: 4,
        detail: 'skipped: late',
      },
    ]);

    await vi.waitFor(() => expect(getLines().length).toBe(3));
    // Nothing of the code's own words after it
    expect(getLines().slice(1).map(([, text]) => text)).toEqual([
      'Автоответ → Иван: Не отправлено: заявка устарела, пока ждала своей очереди',
      'Автоответ: Не отправлено: ответ опоздал — страница спала или сервер долго не отвечал',
    ]);
    expect(getOutcomes('journalSkip')).toHaveLength(2);
    expect(getOutcomes('failure')).toEqual([]);
    expect(getOutcomes('journalDetail')).toEqual([]);
  });

  test('Shows what the code says of a real failure after the outcome', async () => {
    const { getOutcomes } = await render([{
      userId: USER_ID, date: MOMENT, lead: 0, type: 'autoreply', status: 'failed', notificationId: 5,
      detail: 'CHAT_WRITE_FORBIDDEN',
    }]);

    await vi.waitFor(() => expect(getOutcomes('failure')).toEqual(['Ошибка']));
    expect(getOutcomes('journalDetail')).toEqual(['CHAT_WRITE_FORBIDDEN']);
    expect(getOutcomes('journalSkip')).toEqual([]);
  });

  test('Has no column titles over nothing', async () => {
    const { container } = await render([]);

    await vi.waitFor(() => expect(container.textContent).toBe('Пока пусто.'));
  });
});
