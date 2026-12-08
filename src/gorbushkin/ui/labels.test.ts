import { describe, expect, test } from 'vitest';

import type { AutoReplyState } from '../autoReply';
import type { FolderState } from '../folder';
import type { GbClientConfig, GbClientSettings } from '../types';

import {
  FOLDER_CONSENT_HINT,
  FOLDER_HINT,
  FOLDER_TITLE,
  formatDateTime,
  getAutoReplyStatusLabel,
  getCheckResultLabel,
  getFolderStatusLabel,
  getIsFolderFailure,
  getIsJournalFailure,
  getJournalEventLabel,
  getJournalOutcomeLabel,
  getPeerName,
  getSaveErrorLabel,
  getServerStatusLabel,
  getServiceStatus,
  getSiteLabel,
  getStatsLabel,
  getStatsShortLabel,
  getStatusBarStatus,
  pluralize,
  type ServiceStatus,
} from './labels';

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const CONFIG: GbClientConfig = {
  autoreply: { enabled: true, min_interval_seconds: 3, max_age_seconds: 900 },
  ingest: {
    allowed: true, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
  },
};
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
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
const IDLE: AutoReplyState = { isEnabled: true, queueLength: 0 };
const PAUSED_UNTIL = Date.parse('2026-11-27T18:30:00Z');

// `known` replaces what the server has told, a missing answer included
function getAutoReplyLabel(
  state: Partial<AutoReplyState> = {},
  serviceStatus: ServiceStatus = 'active',
  known: { config?: GbClientConfig; settings?: GbClientSettings } = { config: CONFIG, settings: SETTINGS },
) {
  return getAutoReplyStatusLabel({
    state: { ...IDLE, ...state }, ...known, serviceStatus, timeZone: 'Europe/Moscow',
  });
}

describe('Service state', () => {
  test.each([
    [{ isActive: true, isOnline: true, isMasterTab: true }, 'active'],
    [{ isActive: true, isOnline: false, isMasterTab: true }, 'offline'],
    [{ isActive: false, isOnline: true, isMasterTab: true }, 'starting'],
    [{ isActive: false, isOnline: false, isMasterTab: true }, 'starting'],
    [{ isActive: false, isOnline: true, isMasterTab: false }, 'otherTab'],
  ] as const)('Reads %j as "%s"', (flags, status) => {
    expect(getServiceStatus(flags)).toBe(status);
  });

  test('Tells whether the server is there', () => {
    expect(getServerStatusLabel(false, true)).toBe('не настроен');
    expect(getServerStatusLabel(true)).toBe('проверяем…');
    expect(getServerStatusLabel(true, true)).toBe('доступен');
    expect(getServerStatusLabel(true, false)).toBe('недоступен');
  });
});

describe('Auto-reply state', () => {
  test('Says that it works, and how many answers are waiting', () => {
    expect(getAutoReplyLabel()).toBe('Работает');
    expect(getAutoReplyLabel({ queueLength: 3 })).toBe('Работает, в очереди: 3');
  });

  test('Tells who has turned it off', () => {
    const offConfig = { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false } };
    const offSettings = { ...SETTINGS, autoreply_enabled: false };

    expect(getAutoReplyLabel({}, 'active', { config: offConfig, settings: SETTINGS })).toBe('Выключен на сервере');
    expect(getAutoReplyLabel({}, 'active', { config: CONFIG, settings: offSettings })).toBe('Выключен');
    expect(getAutoReplyLabel({}, 'active', { settings: SETTINGS })).toBe('Настройки ещё не получены с сервера');
    expect(getAutoReplyLabel({}, 'active', { config: CONFIG })).toBe('Настройки ещё не получены с сервера');
  });

  test('Repeats what the server said the last time it gave nothing', () => {
    expect(getAutoReplyLabel({ lastEmptyReason: 'schedule' })).toBe('Вне расписания');
    expect(getAutoReplyLabel({ lastEmptyReason: 'server_disabled' })).toBe('Выключен на сервере');
    expect(getAutoReplyLabel({ lastEmptyReason: 'disabled' })).toBe('Выключен');
    expect(getAutoReplyLabel({ lastEmptyReason: 'none' })).toBe('Работает');
    expect(getAutoReplyLabel({ lastEmptyReason: 'not_found' })).toBe('Работает');
  });

  test('Names the end of a pause', () => {
    expect(getAutoReplyLabel({ lastEmptyReason: 'paused', pausedUntil: PAUSED_UNTIL, queueLength: 1 }))
      .toBe('Пауза до 21:30 27.11 после ограничения Telegram, в очереди: 1');
  });

  test('Tells where the service is when it is not at work in this tab', () => {
    expect(getAutoReplyLabel({ queueLength: 2 }, 'offline')).toBe('Включён, ждёт связи с Telegram, в очереди: 2');
    expect(getAutoReplyLabel({}, 'starting')).toBe('Включён, служба подключается');
    expect(getAutoReplyLabel({}, 'otherTab')).toBe('Включён, отвечает вкладка, в которой работает служба');
  });
});

describe('Answer to a manual check', () => {
  test.each([
    [1, 'Взято 1 задание, ответы уходят по очереди.'],
    [3, 'Взято 3 задания, ответы уходят по очереди.'],
    [12, 'Взято 12 заданий, ответы уходят по очереди.'],
  ])('Counts %i taken', (taskCount, label) => {
    expect(getCheckResultLabel({ taskCount })).toBe(label);
  });

  test.each([
    ['none', 'Новых заявок, на которые у вас есть цены, нет.'],
    ['', 'Новых заявок, на которые у вас есть цены, нет.'],
    ['not_found', 'Новых заявок, на которые у вас есть цены, нет.'],
    ['disabled', 'Автоответ выключен.'],
    ['server_disabled', 'Автоответ выключен на сервере.'],
    ['schedule', 'Сейчас время вне расписания.'],
    ['paused', 'Действует пауза после ограничения Telegram.'],
  ] as const)('Explains the reason "%s"', (reason, label) => {
    expect(getCheckResultLabel({ taskCount: 0, reason })).toBe(label);
  });

  test('Explains what went wrong', () => {
    expect(getCheckResultLabel({ taskCount: 0, error: 'NOT_RUNNING' }))
      .toBe('Служба работает в другой вкладке или ещё подключается.');
    expect(getCheckResultLabel({ taskCount: 0, error: 'OFFLINE' })).toBe('Нет связи с Telegram.');
    expect(getCheckResultLabel({ taskCount: 0, error: 'Failed to fetch' }))
      .toBe('Не удалось спросить сервер: Failed to fetch');
  });
});

describe('Folder of the answers', () => {
  // Telegram takes no longer name for a folder
  test('Has a name of twelve characters at most, the same in every text about it', () => {
    expect(FOLDER_TITLE.length).toBeLessThanOrEqual(12);
    expect(FOLDER_HINT).toContain(`«${FOLDER_TITLE}»`);
    expect(FOLDER_CONSENT_HINT).toContain(`«${FOLDER_TITLE}»`);
  });

  test.each<[FolderState, string]>([
    [{ status: 'ready' }, 'Папка «🤖Re» есть в Telegram'],
    [{ status: 'waiting' }, 'Включено, ждёт ответа сервера'],
    [{ status: 'off' }, 'Включено, ждёт ответа сервера'],
    [{ status: 'noBot' }, 'Папка не создана: бот не найден в Telegram.'],
    [
      { status: 'noRoom' },
      'Папка не создана: в Telegram не осталось места для новых папок. Удалите одну из своих, '
      + 'и через несколько минут клиент попробует снова.',
    ],
    [
      { status: 'failed', detail: 'FLOOD_WAIT_30' },
      'Папка не создана: FLOOD_WAIT_30. Через несколько минут клиент попробует снова.',
    ],
    [{ status: 'failed' }, 'Папка не создана. Через несколько минут клиент попробует снова.'],
    [
      { status: 'notSaved', detail: 'FILTER_INCLUDE_TOO_MUCH' },
      'Telegram не принял изменение папки: FILTER_INCLUDE_TOO_MUCH. Здесь диалоги в папке есть, '
      + 'а в Telegram клиент добавит их при следующей попытке.',
    ],
  ])('Tells how it stands in the tab of the service: %j', (state, label) => {
    expect(getFolderStatusLabel(state, 'active')).toBe(label);
  });

  // The folder is made and filled by the tab of the service alone
  test.each<[ServiceStatus, string]>([
    ['otherTab', 'Включено, папку ведёт вкладка, в которой работает служба'],
    ['starting', 'Включено, служба подключается'],
    ['offline', 'Включено, ждёт связи с Telegram'],
  ])('Tells where the service is when it is not at work in this tab: %s', (serviceStatus, label) => {
    expect(getFolderStatusLabel({ status: 'failed', detail: 'boom' }, serviceStatus)).toBe(label);
    expect(getIsFolderFailure({ status: 'failed', detail: 'boom' }, serviceStatus)).toBe(false);
  });

  test('Marks a folder that is not made as a failure', () => {
    expect(getIsFolderFailure({ status: 'noRoom' }, 'active')).toBe(true);
    expect(getIsFolderFailure({ status: 'noBot' }, 'active')).toBe(true);
    expect(getIsFolderFailure({ status: 'failed' }, 'active')).toBe(true);
    expect(getIsFolderFailure({ status: 'notSaved' }, 'active')).toBe(true);
    expect(getIsFolderFailure({ status: 'ready' }, 'active')).toBe(false);
    expect(getIsFolderFailure({ status: 'waiting' }, 'active')).toBe(false);
  });

  test.each([
    ['created', 'Создана', false],
    ['removed', 'Удалена в Telegram, сбор диалогов выключен', false],
    ['noRoom', 'Не создана: в Telegram нет места для новой папки', true],
    ['failed', 'Не создана', true],
    ['notSaved', 'Telegram не принял изменение папки', true],
  ])('Is written to the journal as "%s"', (status, label, isFailure) => {
    expect(getJournalEventLabel({ type: 'folder' })).toBe('Папка диалогов');
    expect(getJournalOutcomeLabel({ type: 'folder', status })).toBe(label);
    expect(getIsJournalFailure({ type: 'folder', status })).toBe(isFailure);
  });
});

describe('Saving', () => {
  test('Shows what the server did not like', () => {
    expect(getSaveErrorLabel(400, 'unknown time zone')).toBe('Сервер не принял настройки: unknown time zone');
    expect(getSaveErrorLabel(401, 'Not bound to the bot')).toBe('Бот не подключён.');
    expect(getSaveErrorLabel(0, 'Failed to fetch')).toBe('Сервер не ответил. Попробуйте позже.');
    expect(getSaveErrorLabel(502, 'Bad Gateway')).toBe('Не удалось сохранить: Bad Gateway');
    expect(getSaveErrorLabel(undefined, 'boom')).toBe('Не удалось сохранить: boom');
  });
});

describe('Journal', () => {
  test.each([
    ['sent', 'Отправлено'],
    ['buyer_not_found', 'Покупатель не найден'],
    ['buyer_refused', 'Покупатель закрыл личку'],
    ['flood_wait', 'Telegram попросил подождать'],
    ['spam_limited', 'Telegram ограничил аккаунт'],
    ['unknown', 'Итог неизвестен'],
    ['failed', 'Ошибка'],
  ])('Calls the outcome "%s" in Russian', (status, label) => {
    expect(getJournalOutcomeLabel({ type: 'autoreply', status })).toBe(label);
    expect(getJournalEventLabel({ type: 'autoreply' })).toBe('Автоответ');
  });

  test('Names a binding and how it ended', () => {
    expect(getJournalEventLabel({ type: 'bound' })).toBe('Подключение к боту');
    expect(getJournalOutcomeLabel({ type: 'bound' })).toBe('Подключено');
    expect(getJournalEventLabel({ type: 'bindingFailed' })).toBe('Подключение к боту');
    expect(getJournalOutcomeLabel({ type: 'bindingFailed' })).toBe('Ошибка');
  });

  test('Shows what it does not know as it is', () => {
    expect(getJournalEventLabel({ type: 'something_new' })).toBe('something_new');
    expect(getJournalOutcomeLabel({ type: 'autoreply', status: 'something_new' })).toBe('something_new');
    expect(getJournalOutcomeLabel({ type: 'autoreply' })).toBe('');
  });

  test('Marks everything but a sent answer and a binding as a failure', () => {
    expect(getIsJournalFailure({ type: 'autoreply', status: 'sent' })).toBe(false);
    expect(getIsJournalFailure({ type: 'bound' })).toBe(false);
    expect(getIsJournalFailure({ type: 'autoreply', status: 'unknown' })).toBe(true);
    expect(getIsJournalFailure({ type: 'bindingFailed' })).toBe(true);
  });

  test('Names the buyer by what is known of them', () => {
    expect(getPeerName({ firstName: 'Иван', lastName: 'Петров' }, '777')).toBe('Иван Петров');
    expect(getPeerName({ firstName: 'Иван' }, '777')).toBe('Иван');
    expect(getPeerName({ usernames: [{ username: 'old', isActive: false }, { username: 'ivan', isActive: true }] }))
      .toBe('@ivan');
    expect(getPeerName(undefined, '777')).toBe('id 777');
    expect(getPeerName({}, undefined)).toBe('');
  });

  test('Writes the time before the date', () => {
    const date = Date.parse('2026-11-27T09:05:07Z');

    expect(formatDateTime(date, 'UTC')).toBe('09:05 27.11');
    expect(formatDateTime(date, 'UTC', true)).toBe('09:05:07 27.11');
    expect(formatDateTime(date, 'Asia/Tashkent')).toBe('14:05 27.11');
    expect(formatDateTime(Date.parse('2026-11-27T21:30:00Z'), 'Europe/Moscow')).toBe('00:30 28.11');
  });
});

describe('Russian plurals', () => {
  test.each([
    [1, 'задание'], [2, 'задания'], [4, 'задания'], [5, 'заданий'], [11, 'заданий'], [14, 'заданий'],
    [21, 'задание'], [22, 'задания'], [100, 'заданий'], [111, 'заданий'], [0, 'заданий'],
  ])('%i', (count, form) => {
    expect(pluralize(count, 'задание', 'задания', 'заданий')).toBe(form);
  });
});

describe('Bar over the page', () => {
  const KNOWN = {
    isConfigured: true,
    isBound: true,
    config: CONFIG,
    settings: SETTINGS,
    serviceStatus: 'active' as ServiceStatus,
    isScheduleOpen: true,
    timeZone: 'Europe/Moscow',
  };
  const OFF_ON_SERVER = { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false } };
  const PAUSED_BY_SELLER = { ...SETTINGS, autoreply_enabled: false };

  test.each([
    ['works', {}, 'working', 'Автоматические ответы работают', 'pause'],
    ['works in another tab', { serviceStatus: 'otherTab' }, 'working',
      'Автоматические ответы работают в другой вкладке', 'pause'],
    ['is held back by the seller', { settings: PAUSED_BY_SELLER }, 'paused',
      'Автоматические ответы на паузе', 'enable'],
    ['is held back by the seller, whatever the service does', { settings: PAUSED_BY_SELLER, serviceStatus: 'offline' },
      'paused', 'Автоматические ответы на паузе', 'enable'],
    ['is off on the server', { config: OFF_ON_SERVER }, 'paused',
      'Автоматические ответы выключены на сервере', undefined],
    ['is starting', { serviceStatus: 'starting' }, 'waiting', 'Автоматические ответы подключаются', 'pause'],
    ['has lost Telegram', { serviceStatus: 'offline' }, 'problem', 'Нет связи с Telegram, ответы ждут', 'pause'],
    ['sits out a limit of Telegram', { pausedUntil: PAUSED_UNTIL }, 'paused',
      'Пауза до 21:30 27.11 после ограничения Telegram', 'pause'],
    ['is outside the hours', { isScheduleOpen: false }, 'waiting', 'Сейчас время вне расписания ответов', 'pause'],
    ['has lost Telegram outside the hours', { serviceStatus: 'offline', isScheduleOpen: false }, 'problem',
      'Нет связи с Telegram, ответы ждут', 'pause'],
    ['has no settings yet', { settings: undefined }, 'waiting', 'Настройки ещё не получены с сервера', undefined],
    ['has no answer of the server yet', { config: undefined }, 'waiting',
      'Настройки ещё не получены с сервера', undefined],
    ['is not bound to the bot', { isBound: false, config: undefined, settings: undefined }, 'problem',
      'Бот не подключён', 'connect'],
    ['waits for the client to bind the account by itself',
      { isBound: false, isBindingAhead: true, config: undefined, settings: undefined }, 'waiting',
      'Бот подключается', undefined],
    ['works, whatever is thought of binding an account that is bound', { isBindingAhead: true }, 'working',
      'Автоматические ответы работают', 'pause'],
    ['is built without a server', { isConfigured: false, isBound: false }, 'problem',
      'Автоматические ответы не настроены', undefined],
  ])('Says that the auto-reply %s', (_, change, tone, text, action) => {
    expect(getStatusBarStatus({ ...KNOWN, ...change })).toEqual({ tone, text, action });
  });

  test.each([
    [32, 174, 'За последний час отвечено на 32 запроса, с начала дня — на 174 запроса'],
    [1, 21, 'За последний час отвечено на 1 запрос, с начала дня — на 21 запрос'],
    [0, 5, 'За последний час отвечено на 0 запросов, с начала дня — на 5 запросов'],
  ])('Counts %d answers of the hour and %d of the day', (lastHour, today, expected) => {
    expect(getStatsLabel({ sent_last_hour: lastHour, sent_today: today })).toBe(expected);
  });

  test('Counts the answers in a few words where the line does not fit', () => {
    expect(getStatsShortLabel({ sent_last_hour: 32, sent_today: 174 })).toBe('За час: 32 · за день: 174');
  });

  test.each([
    ['https://gorbushkinbot.ru', 'GorbushkinBot.ru'],
    ['https://www.gorbushkinbot.ru/app?tab=1', 'GorbushkinBot.ru'],
    ['https://example.org/somewhere', 'example.org'],
    ['http://localhost:8080', 'localhost:8080'],
  ])('Names the site %s as %s', (siteUrl, expected) => {
    expect(getSiteLabel(siteUrl)).toBe(expected);
  });
});
