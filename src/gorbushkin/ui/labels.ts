import type { ApiUser } from '../../api/types';
import type { CheckResult, SpamCheckOutcome } from '../autoReply';
import type { BindingError } from '../binding';
import type { FolderState } from '../folder';
import type { GbJournalEntry } from '../journal';
import type {
  GbAutoreplyMode, GbAutoreplyStats, GbAutoreplyStatus, GbClientConfig, GbClientSettings, GbClientUser,
  GbClientUserReason, GbMissedRequests, GbPauseCause,
} from '../types';
import { GB_MANUAL_CHECK_PROTOCOL } from '../types';

import { SCHEDULE_TIMEZONE } from '../schedule';

export const SCHEDULE_CLOCK_TEXT = 'Расписание считается по московскому времени.';

const SECOND_MS = 1000;
const SECONDS_IN_MINUTE = 60;
const MINUTES_IN_HOUR = 60;
const MINUTE_MS = 60000;
// A device clock that is this close to the server's is right: an answer of the server takes its time to
// arrive, and no hours open or close by so little
const CLOCK_LEAD_NOTICE_MS = 2 * MINUTE_MS;
const STATUS_NO_ANSWER = 0;
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;

// Where the service of the module is, as seen from this tab
export type ServiceStatus = 'active' | 'offline' | 'otherTab' | 'starting';

// How the bar over the page is doing: the colour of its dot, and whether the dot pulses
export type StatusBarTone = 'working' | 'waiting' | 'paused' | 'problem';
// What the button of the bar does
export type StatusBarAction = 'pause' | 'enable' | 'connect';
// A second button, next to that one: @SpamBot is asked now whether the limit of Telegram still holds
export type StatusBarExtraAction = 'check';

export type StatusBarStatus = {
  tone: StatusBarTone;
  text: string;
  // What the text leaves out to stay short. The tall bar says it in its second line.
  note?: string;
  // Words of the text that lead to a window of the module
  link?: { words: string; view: ModuleView };
  // The text stands in one row in a window of any width, a phone included, where the others may take two
  isOneRow?: boolean;
  action?: StatusBarAction;
  extraAction?: StatusBarExtraAction;
};

export const STATUS_BAR_LABEL = 'Автоматические ответы';
// The line of the tab the answers go from names what keeps them going: closed, it stops them. On a phone it is
// not enough that the tab is open, because a phone stops a page it does not show.
export const WORKING_TEXT = 'Автоответы работают, пока открыта эта вкладка';
export const WORKING_MOBILE_TEXT = 'Автоответы работают, пока вы видите эту вкладку';
// What the page says to a seller who was closing that tab and has stayed
export const CLOSE_NOTICE = 'Автоответы отключатся при закрытии этой вкладки';
// The line a phone shows over the bar
export const MOBILE_NOTICE = 'Автоответы на телефоне работают только пока вы держите этот сайт открытым на телефоне';
export const MISSED_TITLE = 'Пропущенные автоответы';
export const MISSED_DECLINE_LABEL = 'Не отвечать';
export const STATUS_BAR_ACTION_LABELS: Record<StatusBarAction, string> = {
  pause: 'Пауза',
  enable: 'Включить',
  connect: 'Подключить',
};
export const STATUS_BAR_CHECK_LABEL = 'Проверить';
// While @SpamBot is being asked: it answers in seconds, twenty at the longest
export const STATUS_BAR_CHECKING_LABEL = 'Проверяю…';
export const SPAM_CHECK_TITLE = 'Ограничение Telegram';
export const SPAM_CHECK_CLOSE_LABEL = 'Понятно';
// The windows of the module, each behind a link of the bar. The link of the users is for the admins.
export type ModuleView = 'schedule' | 'journal' | 'settings' | 'users';

export const MODULE_VIEW_LABELS: Record<ModuleView, string> = {
  schedule: 'Расписание',
  journal: 'Журнал',
  settings: 'Настройки',
  users: 'Список пользователей',
};
// A link says one word in a bar that is all about the answers; a window says of what
export const MODULE_VIEW_TITLES: Record<ModuleView, string> = {
  schedule: 'Расписание автоответов',
  journal: 'Журнал автоответов',
  settings: 'Настройки',
  users: 'Список пользователей',
};

export const NO_SETTINGS_HINT = 'Настройки ещё не получены с сервера.';
// A seller the server hands out no answer to. Nothing here turns the answers on, so the bar has no button.
export const AUTOREPLY_DENIED_TEXT = 'Автоматические ответы для вашего аккаунта отключены';
// A seller who has to pay for them first. The payment is made in the bot, and the answers come back with it,
// so there is no button here either. The tariff and the command are named as the bot names them.
export const AUTOREPLY_UNPAID_TEXT = 'Автоматические ответы работают только на Pro-тарифе';
export const AUTOREPLY_UNPAID_NOTE = 'Подключить или продлить: /pay в боте';
// What an answer is made of, for the sellers the server lets choose
export const ANSWER_MODE_TITLE = 'Что отправлять';
export const ANSWER_MODE_LABELS: Record<GbAutoreplyMode, string> = {
  pricelist: 'Рассылать по прайс-листу',
  text: 'Рассылать один текст всем',
};
export const ANSWER_MODE_HINTS: Record<GbAutoreplyMode, string> = {
  pricelist: 'Ответ уходит покупателю, для заявки которого в вашем прайс-листе есть цена: '
    + 'это черновик «Копи в ЛС» с вашими ценами.',
  text: 'Этот текст уйдёт автору каждого сообщения, о котором вам сообщит бот, — в том числе когда '
    + 'в вашем прайс-листе для него нет цены.',
};
export const ANSWER_TEXT_LABEL = 'Текст, который получит каждый';
// How often one buyer gets the one text. The label ends where the period begins: "…не чаще 1 раза в" and
// then "сутки", so every period is worded to follow it.
export const REPEAT_LIMIT_LABEL = 'Рассылать одному пользователю не чаще 1 раза в';
export const REPEAT_PERIOD_LABEL = 'Период, за который один пользователь получает текст один раз';
export const REPEAT_LIMIT_HINT = 'Пока это время не прошло, новые запросы того же пользователя остаются без '
  + 'ответа. Кому текст уже ушёл, хранит список получателей.';
const REPEAT_PERIODS: [number, string][] = [
  [1, 'час'],
  [3, '3 часа'],
  [6, '6 часов'],
  [12, '12 часов'],
  [24, 'сутки'],
  [72, '3 дня'],
  [168, 'неделю'],
  [336, '2 недели'],
  [720, '30 дней'],
  [2160, '90 дней'],
  [8760, 'год'],
];
export const RECIPIENTS_CLEAR_LABEL = 'Очистить список получателей';
export const RECIPIENTS_CLEAR_TITLE = 'Очистить список получателей?';
export const RECIPIENTS_CLEAR_TEXT = 'Все, кому текст уже уходил, получат его снова — в ответ на свой '
  + 'следующий запрос.';
export const RECIPIENTS_CLEAR_CONFIRM = 'Очистить';
export const RECIPIENTS_CLEARED_LABEL = 'Список очищен.';
export const RECIPIENTS_CLEAR_FAILED = 'Не удалось очистить список. Попробуйте ещё раз.';
// The journal reads the clock the hours of the answers are read by, and says so over its column of time
export const JOURNAL_TIME_TITLE = 'Время, мск';
export const JOURNAL_EVENT_TITLE = 'Событие';
export const ANSWER_MODE_SAVE_LABEL = 'Сохранить';
export const ANSWER_MODE_SAVED_LABEL = 'Сохранено';
// The hours are kept on the server, which has to know whose they are
export const SCHEDULE_NOT_BOUND_HINT = 'Расписание появится, когда бот будет подключён.';

// The list of the users of the client. What a fact is of is said by the title over its column, and on a
// phone, where every user is a card, by the words before the fact.
export const USERS_LOADING_LABEL = 'Загружаю список…';
export const USERS_EMPTY_LABEL = 'В клиент ещё никто не входил.';
export const USERS_NAME_TITLE = 'Пользователь';
export const USERS_STATUS_TITLE = 'Статус';
export const USERS_SEEN_TITLE = 'Последняя активность';
// In a card, next to the status
export const USERS_SEEN_LABEL = 'активность';
export const USERS_ANSWERS_TITLE = 'Автоответы';
export const USERS_LAST_ANSWER_TITLE = 'Последний автоответ';
export const USERS_SINCE_TITLE = 'В клиенте с';
export const USERS_ONLINE_LABEL = 'Онлайн';
export const USERS_OFFLINE_LABEL = 'Офлайн';
export const USERS_NO_ANSWERS_LABEL = 'ещё не было';
// Paid access to the bot, by the name the bot gives it
export const USERS_PAID_LABEL = 'Pro';
export const USERS_PAID_TITLE = 'Действует Pro-тариф';
// Answers that are on and do not go out at the moment. Told the same way whatever the reason is, so that
// the eye finds them in the column.
const USERS_WAITING_LABEL = 'не идут';
const USERS_WAITING_REASONS: Partial<Record<GbClientUserReason, string>> = {
  server_disabled: 'выключены на сервере для всех',
  unpaid: 'нет Pro-тарифа',
  paused: 'пауза Telegram',
  schedule: 'вне расписания',
  spam_check: 'проверка в @SpamBot',
  away: 'клиент не на связи',
};
// A client that asks the server things and does not answer for all that. "Not there" would contradict the
// "online" of the same row.
const USERS_ONLINE_AWAY_REASON = 'нет связи с Telegram или страница не на экране';

// The seller has no switch for the forwarding: the service turns it on and off for everybody, and the
// settings only tell what may leave the device
export const INGEST_TITLE = 'Пересылка чатов';
export const INGEST_NOTICE = 'Клиент может отправлять на сервер Горбушкина новые сообщения из одобренных '
  + 'сервисом групп, в которых вы состоите: текст сообщения, его номер, а также имя, username и id автора. '
  + 'Личные диалоги и остальные чаты не отправляются. Пересылку включает и выключает сервис.';

// The passcode is the app's own setting. A seller who keeps one is told what a lock does to the answers.
export const PASSCODE_TITLE = 'Код-пароль';
// The way starts at the menu of the app: the window this is read in is called settings too, and has no
// passcode in it
const PASSCODE_SETTINGS_PATH = 'главное меню → Настройки → Конфиденциальность → Код-пароль';

// `autolockDuration` is how long the app waits without a touch of the seller before it locks itself, in
// milliseconds; none when it never does. With it the page that was left to answer alone locks while the
// seller is away, which is the very time the answers are for: that is a warning, the rest is a note.
//
// Without it the app locks by its button, and asks for the passcode when it is opened with no tab of it
// left: the key of its data outlives a reload of the page by seconds and is handed over by the other tabs,
// so a reload does not lock and a closed tab or a restarted browser does.
export function getPasscodeNotice(autolockDuration?: number) {
  if (!autolockDuration) {
    return {
      isWarning: false,
      text: 'Пока клиент заблокирован кодом-паролем, автоответы не работают: на заявки никто не отвечает. '
        + 'Клиент блокируется кнопкой с замком, а после закрытия вкладки или перезапуска браузера просит '
        + 'код-пароль при открытии. Автоблокировка сейчас выключена; не включайте её, если ответы должны идти '
        + 'без вас.',
    };
  }

  return {
    isWarning: true,
    text: `Включена автоблокировка: через ${formatAutolock(autolockDuration)} без ваших действий клиент `
      + 'заблокируется, и автоответы остановятся, пока вы не введёте код-пароль. Чтобы ответы шли без вас, '
      + `выключите автоблокировку в настройках приложения: ${PASSCODE_SETTINGS_PATH}.`,
  };
}

// As it follows "через": the app offers a minute, five, thirty and an hour
function formatAutolock(duration: number) {
  const minutes = Math.max(Math.round(duration / MINUTE_MS), 1);
  if (minutes % MINUTES_IN_HOUR === 0) {
    const hours = minutes / MINUTES_IN_HOUR;

    return `${hours} ${pluralize(hours, 'час', 'часа', 'часов')}`;
  }

  return `${minutes} ${pluralize(minutes, 'минуту', 'минуты', 'минут')}`;
}

// The main site as its owner writes it. Any other site is named by its host.
const SITE_LABELS: Record<string, string> = {
  'gorbushkinbot.ru': 'GorbushkinBot.ru',
};
const WWW_PREFIX_RE = /^www\./;
// What the link to the main site says where its name does not fit
export const SITE_SHORT_LABEL = 'Сайт';

export const BINDING_ERROR_LABELS: Record<BindingError, string> = {
  notConfigured: 'Клиент собран без адреса сервера или имени бота.',
  notReady: 'Клиент ещё подключается к Telegram или работает в другой вкладке.',
  botNotFound: 'Бот не найден в Telegram.',
  noLaunchData: 'Telegram не выдал данные для входа.',
  sendFailed: 'Не удалось отправить боту команду /login.',
  noLink: 'Бот не прислал ссылку для входа.',
  linkExpired: 'Ссылка для входа истекла или уже использована. Попробуйте ещё раз.',
  serverUnavailable: 'Сервер не ответил. Попробуйте позже.',
  accountMismatch: 'Бот выдал ссылку для другого аккаунта.',
  // Said of an attempt nobody asked for: one the seller asks for brings the account back
  accountDeleted: 'Аккаунт удалён на сайте. Чтобы вернуть его, нажмите «Подключить к боту».',
  unexpected: 'Не удалось подключиться.',
};

// What the seller agrees to when the answers are turned on. Whom the client writes to depends on what
// an answer is made of, and a seller who sends one text to everybody is told that it goes to everybody.
const CONSENT_INTRO = 'Клиент будет сам отправлять сообщения от вашего имени. ';
const CONSENT_ANSWERS: Record<GbAutoreplyMode, string> = {
  pricelist: 'Когда бот пришлёт уведомление о заявке, на которую у вас есть цены, клиент напишет её автору '
    + 'в личные сообщения текст с вашими ценами. ',
  text: 'Когда бот пришлёт уведомление о сообщении, клиент напишет его автору в личные сообщения ваш текст '
    + '— каждому, о ком сообщит бот, в том числе когда в вашем прайс-листе для него нет цены. ',
};
const CONSENT_MARK = 'На уведомление бота, по которому ушёл ответ, клиент поставит от вашего имени реакцию';
const CONSENT_REST = 'так во всех ваших приложениях Telegram видно, на какие заявки уже отвечено. '
  + 'Сообщения уходят с вашего аккаунта: если получатели пожалуются на спам, Telegram может ограничить аккаунт. '
  + 'Выключить автоответ можно здесь в любой момент, все отправки видны в журнале.';

export function getConsentText(mode: GbAutoreplyMode = 'pricelist') {
  return `${CONSENT_INTRO}${CONSENT_ANSWERS[mode]}${CONSENT_MARK} ${ANSWER_MARK_SIGN}: ${CONSENT_REST}`;
}

export const AUTOREPLY_STATUS_LABELS: Record<GbAutoreplyStatus, string> = {
  sent: 'Отправлено',
  buyer_not_found: 'Покупатель не найден',
  buyer_refused: 'Покупатель закрыл личку',
  flood_wait: 'Telegram попросил подождать',
  spam_limited: 'Telegram не дал написать (антиспам)',
  unknown: 'Итог неизвестен',
  failed: 'Ошибка',
};

// The name the folder of the answers gets in Telegram, which takes 12 characters for it
export const FOLDER_TITLE = '🤖Re';
export const FOLDER_SWITCH_LABEL = 'Собирать диалоги автоответчика в отдельную папку';
export const FOLDER_HINT = `Папка «${FOLDER_TITLE}» появится во всех ваших приложениях Telegram, второй после `
  + '«Все чаты». В ней закреплён бот и собраны диалоги, в которых ответил автоответчик. Telegram ограничивает '
  + 'число чатов в папке: когда место закончится, из папки в других приложениях уйдут чаты, в которых дольше '
  + 'всего не было новых сообщений, в том числе добавленные вами вручную, а здесь останутся в ней все. '
  + 'Ушедший чат вернётся туда, когда в нём появится новое сообщение. Закреплённые в папке чаты из неё не уходят.';
export const FOLDER_CONSENT_LABEL = 'Собирать эти диалоги в отдельную папку';
export const FOLDER_CONSENT_HINT = `Папка «${FOLDER_TITLE}» появится во всех ваших приложениях Telegram. `
  + 'Выключить можно в настройках автоответов.';

// What the seller reads when a change they made to the folder by hand has not gone through
export const FOLDER_EDIT_FAILED = `Не удалось изменить папку «${FOLDER_TITLE}». Попробуйте ещё раз.`;
export const FOLDER_LAST_CHAT = `Это последний чат папки «${FOLDER_TITLE}» в Telegram, а пустую папку Telegram `
  + 'не сохраняет.';

// An answer the server did not let be written: the buyer has had the seller's one text not long enough ago
const REPEAT_JOURNAL_STATUS = 'repeat';
const REPEAT_JOURNAL_LABEL = 'Не отправлено: этот пользователь уже получал текст';
// An answer the client itself did not write, by its `detail`: it would have come too late to be of use.
// Nothing went wrong there, and nothing went to the buyer; the journal used to say "error" in red with
// the word of the code after it.
const LATE_JOURNAL_LABELS: Record<string, string> = {
  'skipped: stale': 'Не отправлено: заявка устарела, пока ждала своей очереди',
  'skipped: late': 'Не отправлено: ответ опоздал — страница спала или сервер долго не отвечал',
};

// The reaction the client puts on a notification of the bot it has answered
export const ANSWER_MARK_SIGN = '\u270D';
// The number of the requests follows in the line
const MISSED_JOURNAL_LABELS: Record<string, string> = {
  answer: 'Вы согласились ответить, запросов:',
  decline: 'Вы отказались отвечать, запросов:',
};
const MARK_JOURNAL_LABELS: Record<string, string> = {
  noMessage: 'Не поставлена: уведомление бота не найдено',
  failed: 'Не поставлена',
};

// What @SpamBot of Telegram said when the client asked it after several answers Telegram had refused.
// With `retry` the number of the answers follows in the line.
const SPAM_CHECK_JOURNAL_TYPE = 'spamCheck';
const SPAM_CHECK_JOURNAL_LABELS: Record<string, string> = {
  limited: 'Telegram ограничил аккаунт',
  open: 'Бот ограничений не назвал',
  failed: 'Бот не ответил',
  retry: 'У аккаунта Telegram Premium: отклонённые ответы отправляются ещё раз, ответов:',
};
const SPAM_CHECK_FAILURES = new Set<string>(['limited', 'failed']);

const FOLDER_FAILURES = new Set<string>(['noRoom', 'noBot', 'failed', 'notSaved']);
const FOLDER_JOURNAL_LABELS: Record<string, string> = {
  created: 'Создана',
  removed: 'Удалена в Telegram, сбор диалогов выключен',
  noRoom: 'Не создана: в Telegram нет места для новой папки',
  failed: 'Не создана',
  notSaved: 'Telegram не принял изменение папки',
};

export function getServiceStatus({
  isActive, isOnline, isMasterTab,
}: {
  isActive: boolean;
  isOnline: boolean;
  isMasterTab: boolean;
}): ServiceStatus {
  // Telegram updates reach one tab only, and the service runs there
  if (!isMasterTab) return 'otherTab';
  if (!isActive) return 'starting';

  return isOnline ? 'active' : 'offline';
}

// What the bar over the page says about the answers, and what its button offers. The hours are counted
// by the client here: the bar stays on the screen all day, and the last answer of the server may be
// hours old.
export function getStatusBarStatus({
  isConfigured, isBound, isBindingAhead, config, settings, serviceStatus, isServerSilent, pausedUntil, pausedBy,
  waitUntil, isScheduleOpen, now, isMobile,
}: {
  isConfigured: boolean;
  isBound: boolean;
  // The client is about to bind the account by itself, or is at it
  isBindingAhead?: boolean;
  config?: GbClientConfig;
  settings?: GbClientSettings;
  serviceStatus: ServiceStatus;
  // The requests of this tab have had no answer of the server for a while
  isServerSilent?: boolean;
  // The end of a pause, and of what this client waits out for Telegram: server time in milliseconds
  pausedUntil?: number;
  pausedBy?: GbPauseCause;
  waitUntil?: number;
  isScheduleOpen: boolean;
  // The moment the hours were counted at, by the clock of the server and in milliseconds
  now?: number;
  // The client is in the browser of a phone or a tablet
  isMobile?: boolean;
}): StatusBarStatus {
  if (!isConfigured) return { tone: 'problem', text: 'Автоматические ответы не настроены' };
  if (!isBound) {
    // While the client binds the account by itself there is nothing for the seller to press
    return isBindingAhead
      ? { tone: 'waiting', text: 'Бот подключается' }
      : { tone: 'problem', text: 'Бот не подключён', action: 'connect' };
  }
  if (!config || !settings) {
    // "Not yet" is said of an answer that is on its way, and not of a server that gives none
    return isServerSilent
      ? { tone: 'problem', text: 'Сервер автоответов не отвечает' }
      : { tone: 'waiting', text: 'Настройки ещё не получены с сервера' };
  }
  // Before the server's own switch: the config of such a seller says "off" as well, and the reason is theirs.
  // One who has to pay is denied the answers too, and is told what gives them back.
  if (config.autoreply.unpaid) return { tone: 'paused', text: AUTOREPLY_UNPAID_TEXT, note: AUTOREPLY_UNPAID_NOTE };
  if (config.autoreply.denied) return { tone: 'paused', text: AUTOREPLY_DENIED_TEXT };
  if (!config.autoreply.enabled) return { tone: 'paused', text: 'Автоматические ответы выключены на сервере' };
  if (!settings.autoreply_enabled) {
    return { tone: 'paused', text: 'Автоматические ответы на паузе', action: 'enable' };
  }

  // Whatever holds the answers back from here on, the seller may still turn them off
  const action = 'pause';
  if (serviceStatus === 'starting') return { tone: 'waiting', text: 'Автоматические ответы подключаются', action };
  if (serviceStatus === 'offline') return { tone: 'problem', text: 'Нет связи с Telegram, ответы ждут', action };
  // Nothing is handed out by a server that is not there, and what the client knows of a pause or of the
  // hours is what the server said before it went silent. The line used to say that the answers worked.
  if (isServerSilent) return { tone: 'problem', text: 'Сервер автоответов не отвечает, ответы ждут', action };
  // Telegram has named the time itself: the client waits it out, and a server that knows of it keeps
  // it as a pause of that kind. @SpamBot knows nothing of such a wait, so there is nobody to ask. A pause
  // after the refusals of Telegram is told first, by its own line: it is the one that can be asked about.
  const floodPauseUntil = pausedBy === 'flood_wait' ? pausedUntil : undefined;
  const waitEnd = floodPauseUntil || !pausedUntil ? Math.max(floodPauseUntil ?? 0, waitUntil ?? 0) : 0;
  if (waitEnd) {
    return {
      tone: 'paused', text: `Telegram просит подождать до ${formatMoscowTime(waitEnd)} мск, ответы ждут`, action,
    };
  }
  if (pausedUntil) {
    const text = `Пауза до ${formatMoscowTime(pausedUntil)} мск после ограничения Telegram`;

    // The end of the pause is what Telegram named when it was asked, or a guess. It may have lifted the
    // limit since, and the seller can have it asked again without waiting: in the tab that sends the
    // answers, which is the one that knows of the pause, and of a server that takes such a word.
    const canCheck = serviceStatus === 'active' && (config.autoreply.protocol ?? 0) >= GB_MANUAL_CHECK_PROTOCOL;

    return canCheck ? {
      tone: 'paused', text, action, extraAction: 'check',
    } : { tone: 'paused', text, action };
  }
  if (!isScheduleOpen) {
    // The hours are read by the clock of Moscow, which does not have to be what the device shows: the
    // seller may be in another zone, or the clock of the device may be wrong. The time the hours are read
    // at tells why they are closed, in few words: a phone has room for some forty letters under the line.
    const clock = now === undefined ? undefined : formatClock(now, SCHEDULE_TIMEZONE);

    return {
      tone: 'waiting',
      text: 'Сейчас время вне расписания ответов',
      ...(clock && { note: `Сейчас ${clock} по Москве` }),
      // The hours are one click away from the line that blames them
      link: { words: 'расписания', view: 'schedule' },
      action,
    };
  }

  // Closing a tab that does not send the answers stops nothing. The tab of the service knows about its own
  // connection and pause, any other tab only that it is not the one.
  if (serviceStatus === 'otherTab') {
    return {
      tone: 'working', text: 'Автоматические ответы работают', note: 'Отвечает другая вкладка', action,
    };
  }

  return {
    tone: 'working', text: isMobile ? WORKING_MOBILE_TEXT : WORKING_TEXT, isOneRow: true, action,
  };
}

export function getStatsLabel({ sent_last_hour: lastHour, sent_today: today }: GbAutoreplyStats) {
  return `За последний час отвечено на ${formatRequestCount(lastHour)}, с начала дня — на ${formatRequestCount(today)}`;
}

// The same for a bar that has no room for the full line
export function getStatsShortLabel({ sent_last_hour: lastHour, sent_today: today }: GbAutoreplyStats) {
  return `За час: ${lastHour} · за день: ${today}`;
}

export function getSiteLabel(siteUrl: string) {
  const host = new URL(siteUrl).host.replace(WWW_PREFIX_RE, '');

  return SITE_LABELS[host] || host;
}

// The answer to "Check now", in the seller's words. `mode` is what the seller's answers are made of: only
// one who answers with his prices is answered for the requests he has prices for.
export function getCheckResultLabel({ taskCount, reason, error }: CheckResult, mode?: GbAutoreplyMode) {
  if (taskCount) {
    const found = pluralize(taskCount, 'Найдена', 'Найдено', 'Найдено');
    const requests = pluralize(taskCount, 'заявка', 'заявки', 'заявок');

    return `${found} ${taskCount} ${requests}, ответы уходят по очереди.`;
  }

  if (error === 'NOT_RUNNING') return 'Служба работает в другой вкладке или ещё подключается.';
  if (error === 'OFFLINE') return 'Нет связи с Telegram.';
  if (error === 'OLD_SERVER') return 'Проверка появится, когда сервер будет обновлён.';
  if (error) return `Не удалось спросить сервер: ${error}`;

  switch (reason) {
    case 'server_disabled':
      return 'Автоответ выключен на сервере.';
    case 'denied':
      return 'Автоответ для вашего аккаунта отключён.';
    case 'disabled':
      return 'Автоответ выключен.';
    case 'schedule':
      return 'Сейчас время вне расписания.';
    case 'paused':
      return 'Действует пауза после ограничения Telegram.';
    case 'spam_check':
      return 'Telegram отклонил несколько ответов подряд. Спрашиваем у @SpamBot, ограничен ли аккаунт.';
    case 'other':
      return 'Сервер сейчас не выдаёт ответы, а почему — эта версия страницы не знает. Обновите страницу.';
    default:
      return mode === 'text' ? 'Новых заявок нет.' : 'Новых заявок, на которые у вас есть цены, нет.';
  }
}

// One line about the folder of the answers while the seller has it switched on. The folder is made and
// filled by the tab of the service, so any other tab knows only that it is on.
export function getFolderStatusLabel(state: FolderState, serviceStatus: ServiceStatus) {
  if (serviceStatus === 'otherTab') return 'Включено, папку ведёт вкладка, в которой работает служба';
  if (serviceStatus === 'starting') return 'Включено, служба подключается';
  if (serviceStatus === 'offline') return 'Включено, ждёт связи с Telegram';

  switch (state.status) {
    case 'ready':
      return `Папка «${FOLDER_TITLE}» есть в Telegram`;
    case 'noRoom':
      return 'Папка не создана: в Telegram не осталось места для новых папок. Удалите одну из своих, '
        + 'и клиент попробует снова.';
    case 'noBot':
      return 'Папка не создана: бот не найден в Telegram.';
    case 'failed':
      return `Папка не создана${state.detail ? `: ${state.detail}` : ''}. `
        + 'Клиент попробует снова через несколько минут, потом реже.';
    case 'notSaved':
      return `Telegram не принял изменение папки${state.detail ? `: ${state.detail}` : ''}. `
        + 'Здесь диалоги в папке есть, а в Telegram клиент добавит их при следующей попытке.';
    default:
      return 'Включено, ждёт ответа сервера';
  }
}

export function getIsFolderFailure({ status }: FolderState, serviceStatus: ServiceStatus) {
  return serviceStatus === 'active' && FOLDER_FAILURES.has(status);
}

export function getSaveErrorLabel(status: number | undefined, message: string) {
  if (status === STATUS_BAD_REQUEST) return `Сервер не принял настройки: ${message}`;
  if (status === STATUS_UNAUTHORIZED) return 'Бот не подключён.';
  if (status === STATUS_NO_ANSWER) return 'Сервер не ответил. Попробуйте позже.';

  return `Не удалось сохранить: ${message}`;
}

export function getClientUserName({
  first_name: firstName, last_name: lastName, username, telegram_user_id: id,
}: GbClientUser) {
  return [firstName, lastName].filter(Boolean).join(' ') || (username ? `@${username}` : `id ${id}`);
}

// Whether the answers of a user are on, by his own switch, and what keeps them from going out at the moment.
// A user the server hands out no answers to is told apart: his switch may be on, and means nothing.
export function getClientUserAnswers({ autoreply, online: isOnline }: GbClientUser, now: number): {
  tone: 'going' | 'waiting' | 'off';
  text: string;
  note?: string;
} {
  const { enabled: isEnabled, reason, paused_until: pausedUntil } = autoreply;
  if (reason === 'denied') return { tone: 'off', text: 'Запрещены', note: 'в списке запрещённых на сервере' };
  if (!isEnabled) return { tone: 'off', text: 'Выключены' };
  if (!reason) return { tone: 'going', text: 'Включены' };

  const until = pausedUntil ? ` до ${formatUserMoment(pausedUntil * SECOND_MS, now)}` : '';
  const cause = reason === 'away' && isOnline ? USERS_ONLINE_AWAY_REASON : USERS_WAITING_REASONS[reason];

  return {
    tone: 'waiting',
    text: 'Включены',
    note: cause ? `${USERS_WAITING_LABEL}: ${cause}${until}` : USERS_WAITING_LABEL,
  };
}

// A press on a username that leads to another person by now, or to nobody
export function getUserNotFoundLabel(username: string) {
  return `Чат не открыт: @${username} больше не принадлежит этому пользователю.`;
}

export function getUserSearchErrorLabel(username: string, detail: string) {
  return `Не удалось открыть чат с @${username}: ${detail}`;
}

export function getClientUserTodayLabel({ sent_today: sentToday }: GbClientUser) {
  return sentToday ? `сегодня: ${sentToday}` : undefined;
}

// The list in one line. "On" are those the column calls so: not the ones the server denies the answers to.
export function getClientUsersSummary(users: GbClientUser[], now: number) {
  const online = users.filter((user) => user.online).length;
  const tones = users.map((user) => getClientUserAnswers(user, now).tone);
  const going = tones.filter((tone) => tone === 'going').length;
  const on = tones.filter((tone) => tone !== 'off').length;

  return `Всего: ${users.length}, онлайн: ${online}. Автоответы включены: ${on}, идут сейчас: ${going}.`;
}

// The server is told of no sign-out and of no closed tab. What it calls "online" is a client that has asked
// it something lately, and the list says so: the word alone would promise that somebody is at the screen.
export function getClientUsersHint(onlineSeconds: number) {
  const minutes = Math.max(Math.ceil(onlineSeconds / SECONDS_IN_MINUTE), 1);
  const period = `${pluralize(minutes, 'последнюю', 'последние', 'последние')} ${minutes} `
    + pluralize(minutes, 'минуту', 'минуты', 'минут');

  return `Онлайн — клиент открыт и обращался к серверу за ${period}. Время везде московское.`;
}

export function getClientUsersErrorLabel(status: number | undefined, message: string) {
  if (status === STATUS_FORBIDDEN) return 'Список пользователей доступен только администраторам.';
  if (status === STATUS_UNAUTHORIZED) return 'Бот не подключён.';
  // The window asks again by itself
  if (status === STATUS_NO_ANSWER) return 'Сервер не ответил. Список обновится, когда он ответит.';

  return `Не удалось получить список: ${message}`;
}

// What happened, for a journal line
export function getJournalEventLabel({ type }: Pick<GbJournalEntry, 'type'>) {
  if (type === 'autoreply') return 'Автоответ';
  if (type === 'mark') return `Отметка ${ANSWER_MARK_SIGN} на уведомлении`;
  if (type === 'missed') return MISSED_TITLE;
  if (type === 'bound' || type === 'bindingFailed') return 'Подключение к боту';
  if (type === 'folder') return 'Папка диалогов';
  if (type === SPAM_CHECK_JOURNAL_TYPE) return 'Проверка в @SpamBot';

  return type;
}

// How it ended
export function getJournalOutcomeLabel({
  type, status, until, detail,
}: Pick<GbJournalEntry, 'type' | 'status' | 'until' | 'detail'>) {
  if (type === SPAM_CHECK_JOURNAL_TYPE) {
    const label = (status && SPAM_CHECK_JOURNAL_LABELS[status]) || status || '';

    return status === 'limited' && until ? `${label} до ${formatMoscowTime(until)} мск` : label;
  }
  if (type === 'bound') return 'Подключено';
  if (type === 'bindingFailed') return 'Ошибка';
  if (type === 'folder') return (status && FOLDER_JOURNAL_LABELS[status]) || status || '';
  if (type === 'mark') return (status && MARK_JOURNAL_LABELS[status]) || status || '';
  if (type === 'missed') return (status && MISSED_JOURNAL_LABELS[status]) || status || '';
  if (getIsJournalSkip({ type, status, detail })) return getLateLabel({ type, detail }) || REPEAT_JOURNAL_LABEL;

  return (status && AUTOREPLY_STATUS_LABELS[status as GbAutoreplyStatus]) || status || '';
}

// What the journal shows after the outcome, as the code has it. A detail the outcome has put into the
// seller's words is not said twice.
export function getJournalDetail({ type, detail }: Pick<GbJournalEntry, 'type' | 'detail'>) {
  return getLateLabel({ type, detail }) ? undefined : detail;
}

// What was not done because the seller's own settings say so, or what is only told: neither a success
// nor a failure
export function getIsJournalSkip({ type, status, detail }: Pick<GbJournalEntry, 'type' | 'status' | 'detail'>) {
  if (type === SPAM_CHECK_JOURNAL_TYPE) return !status || !SPAM_CHECK_FAILURES.has(status);
  if (type !== 'autoreply') return false;

  return status === REPEAT_JOURNAL_STATUS || Boolean(getLateLabel({ type, detail }));
}

function getLateLabel({ type, detail }: Pick<GbJournalEntry, 'type' | 'detail'>) {
  return type === 'autoreply' && detail ? LATE_JOURNAL_LABELS[detail] : undefined;
}

export function getIsJournalFailure({ type, status, detail }: Pick<GbJournalEntry, 'type' | 'status' | 'detail'>) {
  if (type === 'folder') return Boolean(status && FOLDER_FAILURES.has(status));

  // What the seller has said about the missed requests is no failure
  if (type === 'missed') return false;

  if (getIsJournalSkip({ type, status, detail })) return false;
  if (type === SPAM_CHECK_JOURNAL_TYPE) return true;

  // Only the marks that could not be put get into the journal
  return type === 'bindingFailed' || type === 'mark' || (type === 'autoreply' && status !== 'sent');
}

// The periods the seller picks from. A limit the server keeps that is none of them is shown in hours.
export function getRepeatPeriodOptions(hours: number) {
  const options = REPEAT_PERIODS.map(([value, label]) => ({ value, label }));
  if (hours > 0 && !options.some(({ value }) => value === hours)) {
    options.push({ value: hours, label: `${hours} ч` });
    options.sort((a, b) => a.value - b.value);
  }

  return options;
}

// How many buyers the one text has gone to, as the server has them on its list
export function getRecipientsLabel(count: number) {
  return count ? `Получателей в списке: ${count}.` : 'Список получателей пуст.';
}

// A moment of the journal by the clock of Moscow. A browser that does not know the zone shows its own.
export function formatJournalTime(moment: number) {
  return formatMoscowTime(moment, true);
}

// A moment in the list of the users. The journal is of the last days; somebody may not have been here since
// last year, and the year is then told.
export function formatUserMoment(moment: number, now: number) {
  const year = getMoscowYear(moment);

  return year === getMoscowYear(now) ? formatMoscowTime(moment) : `${formatMoscowTime(moment)}.${year}`;
}

// "02.12.2026": the day alone, which is told once and for all
export function formatUserDay(moment: number) {
  const day = formatMoscowTime(moment).split(' ')[1];

  return `${day}.${getMoscowYear(moment)}`;
}

function getMoscowYear(moment: number) {
  const format = (timeZone?: string) => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone }).format(moment);

  try {
    return format(SCHEDULE_TIMEZONE);
  } catch {
    return format();
  }
}

// Every time the module names is a time of Moscow, as the hours of the answers are, and says so next to
// it ("мск"): the seller may be in another zone, and the bot names the same moments by that clock.
function formatMoscowTime(moment: number, withSeconds = false) {
  try {
    return formatDateTime(moment, SCHEDULE_TIMEZONE, withSeconds);
  } catch {
    return formatDateTime(moment, undefined, withSeconds);
  }
}

// The name the seller knows the buyer by, or at least their id
export function getPeerName(user?: Pick<ApiUser, 'firstName' | 'lastName' | 'usernames'>, peerId?: string) {
  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  if (fullName) return fullName;

  const username = user?.usernames?.find(({ isActive }) => isActive)?.username;
  if (username) return `@${username}`;

  return peerId ? `id ${peerId}` : '';
}

// Hours and minutes in `timeZone`, or nothing for a zone the browser does not know
export function formatClock(date: number, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat('ru-RU', {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || '';

    return `${get('hour')}:${get('minute')}`;
  } catch {
    return undefined;
  }
}

// What the window of the hours says about the clock they are read by. `now` is the moment by the clock
// of the server, in milliseconds.
export function getScheduleClockLabel(now: number) {
  const clock = formatClock(now, SCHEDULE_TIMEZONE);

  return clock ? `${SCHEDULE_CLOCK_TEXT} Сейчас в Москве ${clock}.` : SCHEDULE_CLOCK_TEXT;
}

// What the seller is told when the clock of the device is not the real time. `lead` is how far it is
// ahead, in milliseconds. The hours are counted by the clock of the server either way: this explains why
// they open and close at other moments than the device shows.
export function getDeviceClockWarning(lead: number) {
  if (Math.abs(lead) < CLOCK_LEAD_NOTICE_MS) return undefined;

  const minutes = Math.round(Math.abs(lead) / MINUTE_MS);
  const hours = Math.floor(minutes / MINUTES_IN_HOUR);
  const rest = minutes % MINUTES_IN_HOUR;
  const amount = [hours ? `${hours} ч` : '', rest ? `${rest} мин` : ''].filter(Boolean).join(' ');

  return `Часы этого устройства ${lead > 0 ? 'спешат' : 'отстают'} на ${amount}. Расписание считается по точному `
    + 'времени, а не по ним: проверьте дату, время и часовой пояс в настройках устройства.';
}

// Day, month and time of the device, or of `timeZone`
export function formatDateTime(date: number, timeZone?: string, withSeconds = false) {
  const parts = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: withSeconds ? '2-digit' : undefined,
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || '';
  const time = [get('hour'), get('minute'), withSeconds ? get('second') : undefined].filter(Boolean).join(':');

  return `${time} ${get('day')}.${get('month')}`;
}

// What "Check" of the bar came to, when it is something the bar itself does not show. A limit that is
// gone needs no words: the line of the bar changes.
export function getSpamCheckLabel(outcome: SpamCheckOutcome) {
  switch (outcome.status) {
    case 'limited': {
      const text = 'Telegram ещё не снял ограничение: @SpamBot ответил, что оно действует '
        + `до ${formatMoscowTime(outcome.until)} мск.`;
      if (!outcome.isProbing) return `${text} Пауза продлится до этого времени.`;

      return `${text} С Telegram Premium обращение к боту иногда снимает ограничение раньше срока, поэтому `
        + 'клиент попробует ответить на следующие заявки. Если Telegram снова откажет, пауза вернётся.';
    }
    case 'failed':
      if (outcome.detail === 'NOT_RUNNING') return 'Служба работает в другой вкладке или ещё подключается.';
      if (outcome.detail === 'OFFLINE') return 'Нет связи с Telegram. Пауза остаётся как была.';
      if (outcome.detail === 'NO_ANSWER') return '@SpamBot не ответил. Пауза остаётся как была, попробуйте позже.';

      return outcome.detail
        ? `Не удалось спросить @SpamBot: ${outcome.detail}. Пауза остаётся как была.`
        : 'Не удалось спросить @SpamBot. Пауза остаётся как была.';
    case 'unreported':
      return '@SpamBot ответил, но передать его ответ на сервер не удалось. Пауза остаётся как была. '
        + 'Нажмите «Проверить» ещё раз.';
    case 'tooSoon':
      return '@SpamBot только что спрашивали. Telegram считает каждое обращение к нему, '
        + 'поэтому спросить снова можно через минуту.';
    default:
      return undefined;
  }
}

// The question about what came while nobody was answering, and the button that agrees to answer it.
// The seller is told since when there were no answers and how much of that time can still be answered:
// the server gives no request older than its window, and a gap shorter than the window is named itself.
export function getMissedLabels({
  since, since_seconds: sinceSeconds, total, recent, window_seconds: windowSeconds,
}: GbMissedRequests) {
  const isShort = sinceSeconds < windowSeconds;
  const minutes = Math.max(Math.ceil(Math.min(sinceSeconds, windowSeconds) / SECONDS_IN_MINUTE), 1);
  const period = `${pluralize(minutes, 'последнюю', 'последние', 'последние')} ${minutes} `
    + pluralize(minutes, 'минуту', 'минуты', 'минут');
  const start = `Автоответов не было с ${formatSince(Date.parse(since))} мск`;
  const count = isShort ? recent : total;
  const missed = `${pluralize(count, 'пропущен', 'пропущено', 'пропущено')} ${count} `
    + pluralize(count, 'автоответ', 'автоответа', 'автоответов');

  return {
    text: isShort
      ? `${start}. За это время ${missed}.`
      : `${start}. За это время ${missed}, за ${period} — ${recent}.`,
    button: `Автоответить на ${formatRequestCount(recent)} за ${period}`,
  };
}

// "13:05 9 декабря", by the clock of Moscow. A browser that does not know the zone shows its own.
function formatSince(date: number) {
  try {
    return formatSinceIn(date, SCHEDULE_TIMEZONE);
  } catch {
    return formatSinceIn(date);
  }
}

function formatSinceIn(date: number, timeZone?: string) {
  const parts = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || '';

  return `${get('hour')}:${get('minute')} ${get('day')} ${get('month')}`;
}

function formatRequestCount(count: number) {
  return `${count} ${pluralize(count, 'запрос', 'запроса', 'запросов')}`;
}

export function pluralize(count: number, one: string, few: string, many: string) {
  const lastTwo = Math.abs(count) % 100;
  const last = lastTwo % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;

  return last >= 2 && last <= 4 ? few : many;
}
