import { describe, expect, test } from 'vitest';

import type { FolderState } from '../folder';
import type { GbClientConfig, GbClientSettings, GbClientUser } from '../types';

import {
  ANSWER_MARK_SIGN,
  BINDING_ERROR_LABELS,
  FOLDER_CONSENT_HINT,
  FOLDER_HINT,
  FOLDER_TITLE,
  formatClock,
  formatDateTime,
  formatJournalTime,
  formatUserDay,
  formatUserMoment,
  getCheckResultLabel,
  getClientUserAnswers,
  getClientUserName,
  getClientUsersErrorLabel,
  getClientUsersHint,
  getClientUsersSummary,
  getClientUserTodayLabel,
  getConsentText,
  getDeviceClockWarning,
  getFolderStatusLabel,
  getIsFolderFailure,
  getIsJournalFailure,
  getIsJournalSkip,
  getJournalDetail,
  getJournalEventLabel,
  getJournalOutcomeLabel,
  getMissedLabels,
  getPasscodeNotice,
  getPeerName,
  getRecipientsLabel,
  getRepeatPeriodOptions,
  getSaveErrorLabel,
  getScheduleClockLabel,
  getServiceStatus,
  getSiteLabel,
  getSpamCheckLabel,
  getStatsLabel,
  getStatsShortLabel,
  getStatusBarStatus,
  JOURNAL_TIME_TITLE,
  pluralize,
  type ServiceStatus,
} from './labels';

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const CONFIG: GbClientConfig = {
  autoreply: {
    enabled: true, min_interval_seconds: 3, max_age_seconds: 900, protocol: 4,
  },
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
const PAUSED_UNTIL = Date.parse('2026-11-27T18:30:00Z');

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
});

describe('Question about what came while nobody was answering', () => {
  // 13:05 in Moscow, whatever the zone of the device: the seller reads every time of the module by that
  // clock, and the bot names the same moment by it
  const SINCE = '2026-12-09T10:05:00Z';
  const MISSED = {
    watch: 7, since: SINCE, since_seconds: 3600, total: 1238, recent: 42, window_seconds: 900,
  };

  test('Says since when there were no answers, how many were missed and how many can still be answered', () => {
    expect(getMissedLabels(MISSED)).toEqual({
      text: 'Автоответов не было с 13:05 9 декабря мск. За это время пропущено 1238 автоответов, '
        + 'за последние 15 минут — 42.',
      button: 'Автоответить на 42 запроса за последние 15 минут',
    });
  });

  test('Names the gap itself when it is shorter than what can be answered', () => {
    expect(getMissedLabels({
      ...MISSED, since_seconds: 400, total: 5, recent: 5,
    })).toEqual({
      text: 'Автоответов не было с 13:05 9 декабря мск. За это время пропущено 5 автоответов.',
      button: 'Автоответить на 5 запросов за последние 7 минут',
    });
  });

  test('Offers no more than can be answered, whatever else the gap holds', () => {
    // A notification of a short gap that was counted and cannot be answered
    expect(getMissedLabels({
      ...MISSED, since_seconds: 899, total: 4, recent: 3,
    })).toEqual({
      text: 'Автоответов не было с 13:05 9 декабря мск. За это время пропущено 3 автоответа.',
      button: 'Автоответить на 3 запроса за последние 15 минут',
    });
  });

  test.each([
    [1, 30, 'пропущен 1 автоответ.', 'Автоответить на 1 запрос за последнюю 1 минуту'],
    [2, 61, 'пропущено 2 автоответа.', 'Автоответить на 2 запроса за последние 2 минуты'],
    [21, 0, 'пропущен 21 автоответ.', 'Автоответить на 21 запрос за последнюю 1 минуту'],
  ])('Counts %i in Russian', (recent, sinceSeconds, textEnd, button) => {
    const labels = getMissedLabels({
      ...MISSED, since_seconds: sinceSeconds, total: recent, recent,
    });

    expect(labels.text.endsWith(textEnd)).toBe(true);
    expect(labels.button).toBe(button);
  });

  test('Takes the length of what can be answered from the server', () => {
    expect(getMissedLabels({ ...MISSED, window_seconds: 300 }).button)
      .toBe('Автоответить на 42 запроса за последние 5 минут');
  });

  test('Has its lines in the journal, and they are no failures', () => {
    expect(getJournalEventLabel({ type: 'missed' })).toBe('Пропущенные автоответы');
    expect(getJournalOutcomeLabel({ type: 'missed', status: 'answer' })).toBe('Вы согласились ответить, запросов:');
    expect(getJournalOutcomeLabel({ type: 'missed', status: 'decline' })).toBe('Вы отказались отвечать, запросов:');
    expect(getIsJournalFailure({ type: 'missed', status: 'answer' })).toBe(false);
    expect(getIsJournalFailure({ type: 'missed', status: 'decline' })).toBe(false);
  });
});

describe('Answer to a manual check', () => {
  test.each([
    [1, 'Найдена 1 заявка, ответы уходят по очереди.'],
    [3, 'Найдено 3 заявки, ответы уходят по очереди.'],
    [12, 'Найдено 12 заявок, ответы уходят по очереди.'],
    [21, 'Найдена 21 заявка, ответы уходят по очереди.'],
  ])('Counts %i waiting', (taskCount, label) => {
    expect(getCheckResultLabel({ taskCount })).toBe(label);
  });

  test('Tells of a server that cannot be asked yet', () => {
    expect(getCheckResultLabel({ taskCount: 0, error: 'OLD_SERVER' }))
      .toBe('Проверка появится, когда сервер будет обновлён.');
  });

  test.each([
    ['none', 'Новых заявок, на которые у вас есть цены, нет.'],
    ['', 'Новых заявок, на которые у вас есть цены, нет.'],
    ['not_found', 'Новых заявок, на которые у вас есть цены, нет.'],
    ['disabled', 'Автоответ выключен.'],
    ['server_disabled', 'Автоответ выключен на сервере.'],
    ['schedule', 'Сейчас время вне расписания.'],
    ['paused', 'Действует пауза после ограничения Telegram.'],
    ['spam_check', 'Telegram отклонил несколько ответов подряд. Спрашиваем у @SpamBot, ограничен ли аккаунт.'],
  ] as const)('Explains the reason "%s"', (reason, label) => {
    expect(getCheckResultLabel({ taskCount: 0, reason })).toBe(label);
  });

  // A seller who sends one text to everybody has no prices to speak of
  test.each(['none', '', 'not_found'] as const)('Says nothing of prices to a seller of one text: "%s"', (reason) => {
    expect(getCheckResultLabel({ taskCount: 0, reason }, 'text')).toBe('Новых заявок нет.');
    expect(getCheckResultLabel({ taskCount: 0, reason }, 'pricelist'))
      .toBe('Новых заявок, на которые у вас есть цены, нет.');
  });

  test('Says of a refusal this build does not know that the page is to be reloaded', () => {
    const label = 'Сервер сейчас не выдаёт ответы, а почему — эта версия страницы не знает. Обновите страницу.';

    expect(getCheckResultLabel({ taskCount: 0, reason: 'other' })).toBe(label);
    expect(getCheckResultLabel({ taskCount: 0, reason: 'other' }, 'text')).toBe(label);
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
      + 'и клиент попробует снова.',
    ],
    [
      { status: 'failed', detail: 'FLOOD_WAIT_30' },
      'Папка не создана: FLOOD_WAIT_30. Клиент попробует снова через несколько минут, потом реже.',
    ],
    [{ status: 'failed' }, 'Папка не создана. Клиент попробует снова через несколько минут, потом реже.'],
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
    ['spam_limited', 'Telegram не дал написать (антиспам)'],
    ['unknown', 'Итог неизвестен'],
    ['failed', 'Ошибка'],
  ])('Calls the outcome "%s" in Russian', (status, label) => {
    expect(getJournalOutcomeLabel({ type: 'autoreply', status })).toBe(label);
    expect(getJournalEventLabel({ type: 'autoreply' })).toBe('Автоответ');
  });

  test('Tells what @SpamBot said, with the end of the limit by the clock of Moscow', () => {
    const until = Date.UTC(2026, 11, 22, 21, 16);

    expect(getJournalEventLabel({ type: 'spamCheck' })).toBe('Проверка в @SpamBot');
    expect(getJournalOutcomeLabel({ type: 'spamCheck', status: 'limited', until }))
      .toBe('Telegram ограничил аккаунт до 00:16 23.12 мск');
    expect(getJournalOutcomeLabel({ type: 'spamCheck', status: 'limited' })).toBe('Telegram ограничил аккаунт');
    expect(getJournalOutcomeLabel({ type: 'spamCheck', status: 'open', until })).toBe('Бот ограничений не назвал');
    expect(getJournalOutcomeLabel({ type: 'spamCheck', status: 'failed' })).toBe('Бот не ответил');
    expect(getJournalOutcomeLabel({ type: 'spamCheck', status: 'retry' }))
      .toBe('У аккаунта Telegram Premium: отклонённые ответы отправляются ещё раз, ответов:');
    expect(getJournalOutcomeLabel({ type: 'spamCheck', status: 'something_new' })).toBe('something_new');
  });

  test.each([
    ['limited', true, false],
    ['failed', true, false],
    ['open', false, true],
    ['retry', false, true],
  ])('Shows the word of @SpamBot "%s" as a failure: %j, as a note: %j', (status, isFailure, isSkip) => {
    expect(getIsJournalFailure({ type: 'spamCheck', status })).toBe(isFailure);
    expect(getIsJournalSkip({ type: 'spamCheck', status })).toBe(isSkip);
  });

  test('Names a binding and how it ended', () => {
    expect(getJournalEventLabel({ type: 'bound' })).toBe('Подключение к боту');
    expect(getJournalOutcomeLabel({ type: 'bound' })).toBe('Подключено');
    expect(getJournalEventLabel({ type: 'bindingFailed' })).toBe('Подключение к боту');
    expect(getJournalOutcomeLabel({ type: 'bindingFailed' })).toBe('Ошибка');
  });

  test.each([
    ['noMessage', 'Не поставлена: уведомление бота не найдено'],
    ['failed', 'Не поставлена'],
  ])('Names a mark that was not put on an answered notification (%s)', (status, label) => {
    expect(getJournalEventLabel({ type: 'mark' })).toBe(`Отметка ${ANSWER_MARK_SIGN} на уведомлении`);
    expect(getJournalOutcomeLabel({ type: 'mark', status })).toBe(label);
    expect(getIsJournalFailure({ type: 'mark', status })).toBe(true);
  });

  test('Uses the writing hand without a variation selector as the sign of the mark', () => {
    expect(Array.from(ANSWER_MARK_SIGN).map((char) => char.codePointAt(0))).toEqual([0x270D]);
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

  test('Tells an answer left unwritten by the seller\'s own limit apart from a failure', () => {
    const entry = { type: 'autoreply', status: 'repeat' };

    expect(getJournalEventLabel(entry)).toBe('Автоответ');
    expect(getJournalOutcomeLabel(entry)).toBe('Не отправлено: этот пользователь уже получал текст');
    expect(getIsJournalSkip(entry)).toBe(true);
    expect(getIsJournalFailure(entry)).toBe(false);
  });

  test('Takes nothing else for such an answer', () => {
    expect(getIsJournalSkip({ type: 'autoreply', status: 'sent' })).toBe(false);
    expect(getIsJournalSkip({ type: 'autoreply', status: 'failed' })).toBe(false);
    expect(getIsJournalSkip({ type: 'autoreply' })).toBe(false);
    // The word means it in an answer only
    expect(getIsJournalSkip({ type: 'mark', status: 'repeat' })).toBe(false);
    expect(getIsJournalFailure({ type: 'mark', status: 'repeat' })).toBe(true);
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

  test('Writes its moments by the clock of Moscow, to the second, and says so over them', () => {
    expect(formatJournalTime(Date.parse('2026-11-27T09:05:07Z'))).toBe('12:05:07 27.11');
    // Past midnight in Moscow is the next day there
    expect(formatJournalTime(Date.parse('2026-11-27T21:30:00Z'))).toBe('00:30:00 28.11');
    expect(JOURNAL_TIME_TITLE).toBe('Время, мск');
  });
});

describe('List of the users of the client', () => {
  const NOW = Date.parse('2026-12-25T12:00:00Z');
  const USER: GbClientUser = {
    telegram_user_id: 1001,
    first_name: 'Иван',
    last_name: 'Петров',
    username: 'ivan',
    online: true,
    seen_at: NOW / 1000,
    first_seen_at: NOW / 1000,
    paid: false,
    autoreply: { enabled: true },
    sent_today: 0,
  };

  test('Names a user by what is known of them', () => {
    expect(getClientUserName(USER)).toBe('Иван Петров');
    expect(getClientUserName({ ...USER, last_name: '' })).toBe('Иван');
    expect(getClientUserName({ ...USER, first_name: '', last_name: '' })).toBe('@ivan');
    expect(getClientUserName({ ...USER, first_name: '', last_name: '', username: '' })).toBe('id 1001');
  });

  test('Tells whether the answers are on, and what keeps them from going out', () => {
    const pausedUntil = Date.parse('2026-12-25T15:30:00Z') / 1000;

    expect(getClientUserAnswers(USER, NOW)).toEqual({ tone: 'going', text: 'Включены' });
    expect(getClientUserAnswers({ ...USER, autoreply: { enabled: false, reason: 'disabled' } }, NOW))
      .toEqual({ tone: 'off', text: 'Выключены' });
    expect(getClientUserAnswers({ ...USER, autoreply: { enabled: true, reason: 'schedule' } }, NOW))
      .toEqual({ tone: 'waiting', text: 'Включены', note: 'не идут: вне расписания' });
    expect(getClientUserAnswers({
      ...USER, autoreply: { enabled: true, reason: 'paused', paused_until: pausedUntil },
    }, NOW)).toEqual({ tone: 'waiting', text: 'Включены', note: 'не идут: пауза Telegram до 18:30 25.12' });
    expect(getClientUserAnswers({ ...USER, autoreply: { enabled: true, reason: 'spam_check' } }, NOW).note)
      .toBe('не идут: проверка в @SpamBot');
    expect(getClientUserAnswers({ ...USER, autoreply: { enabled: true, reason: 'unpaid' } }, NOW).note)
      .toBe('не идут: нет Pro-тарифа');
    expect(getClientUserAnswers({ ...USER, autoreply: { enabled: true, reason: 'server_disabled' } }, NOW).note)
      .toBe('не идут: выключены на сервере для всех');
    // A word of a newer server
    expect(getClientUserAnswers({ ...USER, autoreply: { enabled: true, reason: 'other' } }, NOW).note).toBe('не идут');
  });

  test('Does not say of a client that is online that it is not there', () => {
    const autoreply = { enabled: true, reason: 'away' as const };

    expect(getClientUserAnswers({ ...USER, online: false, autoreply }, NOW).note).toBe('не идут: клиент не на связи');
    expect(getClientUserAnswers({ ...USER, online: true, autoreply }, NOW).note)
      .toBe('не идут: нет связи с Telegram или страница не на экране');
  });

  // His own switch may be on, and means nothing
  test.each([true, false])('Tells a user the server denies the answers to, with his switch %s', (isEnabled) => {
    expect(getClientUserAnswers({ ...USER, autoreply: { enabled: isEnabled, reason: 'denied' } }, NOW))
      .toEqual({ tone: 'off', text: 'Запрещены', note: 'в списке запрещённых на сервере' });
  });

  test('A switch that is off is told first, when the server has the answers off for everybody', () => {
    expect(getClientUserAnswers({ ...USER, autoreply: { enabled: false, reason: 'server_disabled' } }, NOW))
      .toEqual({ tone: 'off', text: 'Выключены' });
  });

  test('Counts the list in one line', () => {
    expect(getClientUsersSummary([
      USER,
      { ...USER, autoreply: { enabled: true, reason: 'schedule' } },
      { ...USER, online: false, autoreply: { enabled: true, reason: 'away' } },
      { ...USER, online: false, autoreply: { enabled: false, reason: 'disabled' } },
      { ...USER, online: false, autoreply: { enabled: true, reason: 'denied' } },
    ], NOW)).toBe('Всего: 5, онлайн: 2. Автоответы включены: 3, идут сейчас: 1.');
  });

  test('Counts the answers of the day, and says nothing of a day without any', () => {
    expect(getClientUserTodayLabel({ ...USER, sent_today: 12 })).toBe('сегодня: 12');
    expect(getClientUserTodayLabel(USER)).toBeUndefined();
  });

  test('Says what "online" is, by what the server goes by', () => {
    expect(getClientUsersHint(180))
      .toBe('Онлайн — клиент открыт и обращался к серверу за последние 3 минуты. Время везде московское.');
    expect(getClientUsersHint(60)).toContain('за последнюю 1 минуту');
    expect(getClientUsersHint(301)).toContain('за последние 6 минут.');
  });

  test('Tells why there is no list', () => {
    expect(getClientUsersErrorLabel(403, 'the list is for the admins'))
      .toBe('Список пользователей доступен только администраторам.');
    expect(getClientUsersErrorLabel(401, 'Not bound')).toBe('Бот не подключён.');
    expect(getClientUsersErrorLabel(0, 'Failed to fetch'))
      .toBe('Сервер не ответил. Список обновится, когда он ответит.');
    expect(getClientUsersErrorLabel(500, 'internal error')).toBe('Не удалось получить список: internal error');
  });

  test('Writes its moments by the clock of Moscow, and names the year of another one', () => {
    expect(formatUserMoment(Date.parse('2026-12-25T11:05:07Z'), NOW)).toBe('14:05 25.12');
    expect(formatUserMoment(Date.parse('2025-12-25T11:05:07Z'), NOW)).toBe('14:05 25.12.2025');
    // The new year comes to Moscow three hours before it does to the clock of the server
    const newYear = Date.parse('2026-12-31T21:31:00Z');
    expect(formatUserMoment(Date.parse('2026-12-31T21:30:00Z'), newYear)).toBe('00:30 01.01');
    expect(formatUserMoment(Date.parse('2026-12-31T20:30:00Z'), newYear)).toBe('23:30 31.12.2026');
  });

  test('Writes a day with its year', () => {
    expect(formatUserDay(Date.parse('2026-12-02T09:00:00Z'))).toBe('02.12.2026');
    expect(formatUserDay(Date.parse('2026-12-31T21:30:00Z'))).toBe('01.01.2027');
  });
});

describe('How often one buyer gets the one text', () => {
  test('Offers periods that read on after "не чаще 1 раза в"', () => {
    expect(getRepeatPeriodOptions(24)).toEqual([
      { value: 1, label: 'час' },
      { value: 3, label: '3 часа' },
      { value: 6, label: '6 часов' },
      { value: 12, label: '12 часов' },
      { value: 24, label: 'сутки' },
      { value: 72, label: '3 дня' },
      { value: 168, label: 'неделю' },
      { value: 336, label: '2 недели' },
      { value: 720, label: '30 дней' },
      { value: 2160, label: '90 дней' },
      { value: 8760, label: 'год' },
    ]);
  });

  test('Shows a limit that is none of its periods in hours, in its place among them', () => {
    const options = getRepeatPeriodOptions(5);

    expect(options.length).toBe(12);
    expect(options.slice(1, 4)).toEqual([
      { value: 3, label: '3 часа' }, { value: 5, label: '5 ч' }, { value: 6, label: '6 часов' },
    ]);
  });

  test('Adds nothing for no limit', () => {
    expect(getRepeatPeriodOptions(0).length).toBe(11);
  });

  test('Counts those the text has gone to', () => {
    expect(getRecipientsLabel(0)).toBe('Список получателей пуст.');
    expect(getRecipientsLabel(1)).toBe('Получателей в списке: 1.');
    expect(getRecipientsLabel(1250)).toBe('Получателей в списке: 1250.');
  });
});

describe('Clock of the device against the real time', () => {
  const MINUTE = 60000;
  const HOUR = 60 * MINUTE;

  test.each([
    ['ahead by ten hours', 10 * HOUR, 'Часы этого устройства спешат на 10 ч.'],
    ['ahead by nine and a half hours', 9.5 * HOUR + 20000, 'Часы этого устройства спешат на 9 ч 30 мин.'],
    ['behind by five minutes', -5 * MINUTE, 'Часы этого устройства отстают на 5 мин.'],
    ['behind by an hour and a minute', -61 * MINUTE, 'Часы этого устройства отстают на 1 ч 1 мин.'],
  ])('Is told to a seller whose device is %s', (_, lead, start) => {
    const warning = getDeviceClockWarning(lead);

    expect(warning?.startsWith(start)).toBe(true);
    expect(warning).toContain('Расписание считается по точному времени');
  });

  test.each([0, 1500, -1500, 2 * MINUTE - 1, -(2 * MINUTE - 1)])('Is right when it is off by %i ms', (lead) => {
    expect(getDeviceClockWarning(lead)).toBeUndefined();
  });

  test('Says in the window of the hours that they are read in Moscow, and what time it is there', () => {
    expect(getScheduleClockLabel(Date.UTC(2026, 11, 18, 10, 57)))
      .toBe('Расписание считается по московскому времени. Сейчас в Москве 13:57.');
    // Past midnight there, while it is still the evening before by the clock of the server
    expect(getScheduleClockLabel(Date.UTC(2026, 11, 18, 21, 5)))
      .toBe('Расписание считается по московскому времени. Сейчас в Москве 00:05.');
  });

  test('Reads hours and minutes in a zone, or nothing in one the browser does not know', () => {
    const now = Date.UTC(2026, 11, 18, 10, 57);

    expect(formatClock(now, 'Europe/Moscow')).toBe('13:57');
    expect(formatClock(now, 'America/New_York')).toBe('05:57');
    expect(formatClock(Date.UTC(2026, 11, 18, 21, 5), 'Europe/Moscow')).toBe('00:05');
    expect(formatClock(now, 'Mars/Olympus')).toBeUndefined();
  });
});

describe('Passcode of the app', () => {
  const MINUTE_MS = 60 * 1000;

  test('Is a note while the app locks only by the hand of the seller', () => {
    for (const duration of [undefined, 0]) {
      const { text, isWarning } = getPasscodeNotice(duration);

      expect(isWarning).toBe(false);
      expect(text).toContain('Пока клиент заблокирован кодом-паролем, автоответы не работают');
      expect(text).toContain('Клиент блокируется кнопкой с замком, а после закрытия вкладки или перезапуска '
        + 'браузера просит код-пароль при открытии.');
      expect(text).toContain('Автоблокировка сейчас выключена');
    }
  });

  test('Is a warning when the app locks itself, and says after how long and where that is switched off', () => {
    const { text, isWarning } = getPasscodeNotice(5 * MINUTE_MS);

    expect(isWarning).toBe(true);
    expect(text).toContain('Включена автоблокировка: через 5 минут без ваших действий клиент заблокируется');
    expect(text).toContain('автоответы остановятся, пока вы не введёте код-пароль');
    expect(text).toContain('выключите автоблокировку в настройках приложения: главное меню → Настройки → '
      + 'Конфиденциальность → Код-пароль.');
  });

  // The times the app offers, and one it does not
  test.each([
    [MINUTE_MS, 'через 1 минуту '],
    [5 * MINUTE_MS, 'через 5 минут '],
    [30 * MINUTE_MS, 'через 30 минут '],
    [60 * MINUTE_MS, 'через 1 час '],
    [120 * MINUTE_MS, 'через 2 часа '],
    [2 * MINUTE_MS, 'через 2 минуты '],
    [1000, 'через 1 минуту '],
  ])('Names the time of %i ms', (duration, words) => {
    expect(getPasscodeNotice(duration).text).toContain(words);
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
  };
  const OFF_ON_SERVER = { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false } };
  const PAUSED_BY_SELLER = { ...SETTINGS, autoreply_enabled: false };
  // The server says "off" to such a seller as well, so that a client older than the list asks for nothing
  const DENIED = { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false, denied: true } };

  test.each([
    ['works', {}, 'working', 'Автоответы работают, пока открыта эта вкладка', 'pause'],
    ['works in the browser of a phone', { isMobile: true }, 'working',
      'Автоответы работают, пока вы видите эту вкладку', 'pause'],
    ['is held back by the seller', { settings: PAUSED_BY_SELLER }, 'paused',
      'Автоматические ответы на паузе', 'enable'],
    ['is held back by the seller, whatever the service does', { settings: PAUSED_BY_SELLER, serviceStatus: 'offline' },
      'paused', 'Автоматические ответы на паузе', 'enable'],
    ['is off on the server', { config: OFF_ON_SERVER }, 'paused',
      'Автоматические ответы выключены на сервере', undefined],
    ['is denied to this account', { config: DENIED }, 'paused',
      'Автоматические ответы для вашего аккаунта отключены', undefined],
    ['is denied to this account, with nothing for the seller to turn on',
      { config: DENIED, settings: PAUSED_BY_SELLER }, 'paused',
      'Автоматические ответы для вашего аккаунта отключены', undefined],
    ['is starting', { serviceStatus: 'starting' }, 'waiting', 'Автоматические ответы подключаются', 'pause'],
    ['has lost Telegram', { serviceStatus: 'offline' }, 'problem', 'Нет связи с Telegram, ответы ждут', 'pause'],
    ['sits out a limit of Telegram', { pausedUntil: PAUSED_UNTIL }, 'paused',
      'Пауза до 21:30 27.11 мск после ограничения Telegram', 'pause'],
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
      'Автоответы работают, пока открыта эта вкладка', 'pause'],
    ['is built without a server', { isConfigured: false, isBound: false }, 'problem',
      'Автоматические ответы не настроены', undefined],
  ])('Says that the auto-reply %s', (_, change, tone, text, action) => {
    const { extraAction, isOneRow, ...status } = getStatusBarStatus({ ...KNOWN, ...change });

    expect(status).toEqual({ tone, text, action });
    // The line that names the tab is the only one that keeps to one row on a phone
    expect(isOneRow).toBe(tone === 'working' ? true : undefined);
    // @SpamBot can be asked only about a limit of Telegram that holds the answers back
    expect(extraAction).toBe('pausedUntil' in change ? 'check' : undefined);
  });

  // The payment is what gives the answers back, so the switch of the seller is not named and there is no button.
  // The config says "denied" as well, for the clients that do not know the word.
  test.each([
    ['his own switch is on', {}],
    ['his own switch is off', { settings: PAUSED_BY_SELLER }],
    ['the service is not up', { serviceStatus: 'offline' as ServiceStatus }],
    ['another tab holds the connection', { serviceStatus: 'otherTab' as ServiceStatus }],
  ])('Tells a seller who has to pay what gives the answers back, when %s', (_, change) => {
    const config = { ...DENIED, autoreply: { ...DENIED.autoreply, unpaid: true } };

    expect(getStatusBarStatus({ ...KNOWN, ...change, config })).toEqual({
      tone: 'paused',
      text: 'Автоматические ответы работают только на Pro-тарифе',
      note: 'Подключить или продлить: /pay в боте',
    });
  });

  // The button writes to @SpamBot, so it stands only where the press can come to something
  test.each([
    ['a server that takes no word it did not ask for',
      { config: { ...CONFIG, autoreply: { ...CONFIG.autoreply, protocol: 3 } } }],
    ['a server that names no way of asking',
      { config: { ...CONFIG, autoreply: { ...CONFIG.autoreply, protocol: undefined } } }],
    ['a tab that does not send the answers', { serviceStatus: 'otherTab' as ServiceStatus }],
  ])('Tells of a limit of Telegram with no button to ask about it for %s', (_, change) => {
    expect(getStatusBarStatus({ ...KNOWN, pausedUntil: PAUSED_UNTIL, ...change }))
      .toEqual({ tone: 'paused', text: 'Пауза до 21:30 27.11 мск после ограничения Telegram', action: 'pause' });
  });

  test.each([
    ['the bot names a limit that holds', { status: 'limited', until: PAUSED_UNTIL, isProbing: false },
      'Telegram ещё не снял ограничение: @SpamBot ответил, что оно действует до 21:30 27.11 мск. '
      + 'Пауза продлится до этого времени.'],
    ['the bot names a limit, and the answers are tried all the same',
      { status: 'limited', until: PAUSED_UNTIL, isProbing: true },
      'Telegram ещё не снял ограничение: @SpamBot ответил, что оно действует до 21:30 27.11 мск. '
      + 'С Telegram Premium обращение к боту иногда снимает ограничение раньше срока, поэтому клиент попробует '
      + 'ответить на следующие заявки. Если Telegram снова откажет, пауза вернётся.'],
    ['the bot did not answer', { status: 'failed', detail: 'NO_ANSWER' },
      '@SpamBot не ответил. Пауза остаётся как была, попробуйте позже.'],
    ['Telegram is not reached', { status: 'failed', detail: 'OFFLINE' },
      'Нет связи с Telegram. Пауза остаётся как была.'],
    ['the service runs in another tab', { status: 'failed', detail: 'NOT_RUNNING' },
      'Служба работает в другой вкладке или ещё подключается.'],
    ['the bot could not be written to', { status: 'failed', detail: 'PEER_FLOOD' },
      'Не удалось спросить @SpamBot: PEER_FLOOD. Пауза остаётся как была.'],
    ['nothing is known of why the bot was not asked', { status: 'failed' },
      'Не удалось спросить @SpamBot. Пауза остаётся как была.'],
    ['the server could not be told', { status: 'unreported' },
      '@SpamBot ответил, но передать его ответ на сервер не удалось. Пауза остаётся как была. '
      + 'Нажмите «Проверить» ещё раз.'],
    ['the bot was asked a moment ago', { status: 'tooSoon' },
      '@SpamBot только что спрашивали. Telegram считает каждое обращение к нему, '
      + 'поэтому спросить снова можно через минуту.'],
  ] as const)('Tells what the check of the limit came to when %s', (_, outcome, text) => {
    expect(getSpamCheckLabel(outcome)).toBe(text);
  });

  // The line said that the answers were working for as long as the server was down
  test.each([
    ['in the tab that sends the answers', {}],
    ['in a tab that does not send them', { serviceStatus: 'otherTab' as ServiceStatus }],
    ['whatever was known of a pause', { pausedUntil: PAUSED_UNTIL }],
    ['whatever was known of a wait', { waitUntil: PAUSED_UNTIL }],
    ['whatever the hours are', { isScheduleOpen: false }],
  ])('Says that the server gives no answer and the answers wait, %s', (_, change) => {
    expect(getStatusBarStatus({ ...KNOWN, isServerSilent: true, ...change })).toEqual({
      tone: 'problem', text: 'Сервер автоответов не отвечает, ответы ждут', action: 'pause',
    });
  });

  test('Says that the server gives no answer, and not that its answer is on the way, when nothing is known', () => {
    expect(getStatusBarStatus({ ...KNOWN, isServerSilent: true, settings: undefined }))
      .toEqual({ tone: 'problem', text: 'Сервер автоответов не отвечает' });
  });

  test.each([
    ['the answers the seller holds back', { settings: PAUSED_BY_SELLER }, 'Автоматические ответы на паузе'],
    ['an account that is not bound', { isBound: false }, 'Бот не подключён'],
    ['a service that has lost Telegram', { serviceStatus: 'offline' as ServiceStatus },
      'Нет связи с Telegram, ответы ждут'],
  ])('A silent server changes nothing in the line about %s', (_, change, text) => {
    expect(getStatusBarStatus({ ...KNOWN, isServerSilent: true, ...change }).text).toBe(text);
  });

  // Telegram names the time itself, and @SpamBot knows nothing of it: there is nobody to ask
  test.each([
    ['this client waits it out', { waitUntil: PAUSED_UNTIL }],
    ['the server keeps it as a pause', { pausedUntil: PAUSED_UNTIL, pausedBy: 'flood_wait' as const }],
    ['both do, and the server ends it sooner',
      { pausedUntil: PAUSED_UNTIL - 30000, pausedBy: 'flood_wait' as const, waitUntil: PAUSED_UNTIL }],
    ['both do, and the client ends it sooner',
      { pausedUntil: PAUSED_UNTIL, pausedBy: 'flood_wait' as const, waitUntil: PAUSED_UNTIL - 30000 }],
  ])('Says until when Telegram has asked to wait, with no button to ask about it, when %s', (_, change) => {
    expect(getStatusBarStatus({ ...KNOWN, ...change })).toEqual({
      tone: 'paused', text: 'Telegram просит подождать до 21:30 27.11 мск, ответы ждут', action: 'pause',
    });
  });

  test('A pause after the refusals of Telegram is told first, with its button, whatever is waited out', () => {
    expect(getStatusBarStatus({ ...KNOWN, pausedUntil: PAUSED_UNTIL, waitUntil: PAUSED_UNTIL + 60000 })).toEqual({
      tone: 'paused',
      text: 'Пауза до 21:30 27.11 мск после ограничения Telegram',
      action: 'pause',
      extraAction: 'check',
    });
  });

  test('A wait outside the hours of the answers is still what the line tells', () => {
    expect(getStatusBarStatus({ ...KNOWN, waitUntil: PAUSED_UNTIL, isScheduleOpen: false }).text)
      .toBe('Telegram просит подождать до 21:30 27.11 мск, ответы ждут');
  });

  test.each([
    ['is gone', { status: 'open' }],
    ['was not there to ask about', { status: 'idle' }],
  ] as const)('Says nothing of a limit that %s: the line of the bar tells it', (_, outcome) => {
    expect(getSpamCheckLabel(outcome)).toBeUndefined();
  });

  // Closing such a tab stops nothing, so the line does not ask to keep it open
  test.each([
    ['of a computer', false],
    ['of a phone', true],
  ])('Says only that the answers go out in a tab %s that does not send them, and names the other', (_, isMobile) => {
    expect(getStatusBarStatus({ ...KNOWN, serviceStatus: 'otherTab', isMobile })).toEqual({
      tone: 'working',
      text: 'Автоматические ответы работают',
      note: 'Отвечает другая вкладка',
      action: 'pause',
    });
  });

  test('Leads to the hours from the line that says the auto-reply is outside them', () => {
    const status = getStatusBarStatus({ ...KNOWN, isScheduleOpen: false });

    expect(status).toEqual({
      tone: 'waiting',
      text: 'Сейчас время вне расписания ответов',
      link: { words: 'расписания', view: 'schedule' },
      action: 'pause',
    });
    // The link is made of words the line has
    expect(status.text).toContain(status.link!.words);
  });

  test('Tells what time it is in Moscow, where the hours are read, when the auto-reply is outside them', () => {
    // Half past nine in the evening in Moscow
    const now = Date.UTC(2026, 10, 27, 18, 30);

    expect(getStatusBarStatus({ ...KNOWN, isScheduleOpen: false, now }).note).toBe('Сейчас 21:30 по Москве');
    // Settings kept by a server that still let the seller pick a zone name another one
    expect(getStatusBarStatus({
      ...KNOWN, settings: { ...SETTINGS, timezone: 'Asia/Tashkent' }, isScheduleOpen: false, now,
    }).note).toBe('Сейчас 21:30 по Москве');
  });

  test('Says nothing of the time while the hours are open', () => {
    expect(getStatusBarStatus({ ...KNOWN, now: Date.UTC(2026, 10, 27, 18, 30) }).note).toBeUndefined();
  });

  test.each([
    [32, 174, 'За последний час отвечено на 32 запроса, с начала дня — на 174 запроса'],
    [1, 21, 'За последний час отвечено на 1 запрос, с начала дня — на 21 запрос'],
    [0, 5, 'За последний час отвечено на 0 запросов, с начала дня — на 5 запросов'],
  ])('Counts %d answers of the hour and %d of the day', (lastHour, today, expected) => {
    expect(getStatsLabel({ sent_last_hour: lastHour, sent_today: today })).toBe(expected);
  });

  test('Counts the same in short words for a bar that has no room for the full ones', () => {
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

// The window described the answers of a price list to every seller. One who sends the same text to
// everybody agreed to "a request you have prices for", and the client wrote to every author the bot told of.
describe('What the seller agrees to when the answers are turned on', () => {
  test('Tells a seller of a price list that the buyers he has prices for are written to', () => {
    for (const text of [getConsentText(), getConsentText('pricelist')]) {
      expect(text).toContain('о заявке, на которую у вас есть цены');
      expect(text).toContain('текст с вашими ценами');
      expect(text).not.toContain('каждому');
    }
  });

  test('Tells a seller of one text that everybody the bot tells of is written to', () => {
    const text = getConsentText('text');

    expect(text).toContain('ваш текст — каждому, о ком сообщит бот');
    expect(text).toContain('в том числе когда в вашем прайс-листе для него нет цены');
    expect(text).not.toContain('текст с вашими ценами');
  });

  test.each(['pricelist', 'text'] as const)('Says the rest the same for "%s"', (mode) => {
    const text = getConsentText(mode);

    expect(text.startsWith('Клиент будет сам отправлять сообщения от вашего имени. ')).toBe(true);
    expect(text).toContain(`поставит от вашего имени реакцию ${ANSWER_MARK_SIGN}: так во всех`);
    expect(text).toContain('Telegram может ограничить аккаунт');
    expect(text.endsWith('все отправки видны в журнале.')).toBe(true);
  });
});

// The journal said "Ошибка skipped: stale" in red of an answer the client itself had not written because
// the request had grown too old: nothing went wrong, and nothing went to the buyer
describe('An answer the client did not write because it would have come too late', () => {
  test.each([
    ['skipped: stale', 'Не отправлено: заявка устарела, пока ждала своей очереди'],
    ['skipped: late', 'Не отправлено: ответ опоздал — страница спала или сервер долго не отвечал'],
  ])('Is told in the seller\'s words, and is no failure: "%s"', (detail, label) => {
    const entry = { type: 'autoreply', status: 'failed', detail };

    expect(getJournalOutcomeLabel(entry)).toBe(label);
    expect(getIsJournalSkip(entry)).toBe(true);
    expect(getIsJournalFailure(entry)).toBe(false);
    // The word of the code is not said after it
    expect(getJournalDetail(entry)).toBeUndefined();
  });

  test('An answer that failed for another reason stays a failure, with what the code says of it', () => {
    const entry = { type: 'autoreply', status: 'failed', detail: 'CHAT_WRITE_FORBIDDEN' };

    expect(getJournalOutcomeLabel(entry)).toBe('Ошибка');
    expect(getIsJournalSkip(entry)).toBe(false);
    expect(getIsJournalFailure(entry)).toBe(true);
    expect(getJournalDetail(entry)).toBe('CHAT_WRITE_FORBIDDEN');
  });

  // The buyer has the beginning of the answer, which is a failure
  test('A long answer that was cut short by the time stays a failure', () => {
    const entry = { type: 'autoreply', status: 'failed', detail: 'part 2/3: skipped: late' };

    expect(getJournalOutcomeLabel(entry)).toBe('Ошибка');
    expect(getIsJournalFailure(entry)).toBe(true);
    expect(getJournalDetail(entry)).toBe('part 2/3: skipped: late');
  });

  test('The same words mean nothing in a line of another kind', () => {
    const entry = { type: 'mark', status: 'failed', detail: 'skipped: stale' };

    expect(getIsJournalSkip(entry)).toBe(false);
    expect(getIsJournalFailure(entry)).toBe(true);
    expect(getJournalDetail(entry)).toBe('skipped: stale');
  });

  test('A line without a detail has none to show', () => {
    expect(getJournalDetail({ type: 'autoreply' })).toBeUndefined();
  });
});

describe('An account that was deleted on the site', () => {
  test('Is told why the bot is not connected, and how to bring the account back', () => {
    expect(BINDING_ERROR_LABELS.accountDeleted)
      .toBe('Аккаунт удалён на сайте. Чтобы вернуть его, нажмите «Подключить к боту».');
  });
});
