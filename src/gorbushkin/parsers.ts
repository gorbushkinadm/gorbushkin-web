import {
  GB_WEEKDAYS,
  type GbAuthResponse,
  type GbAutoreplyStats,
  type GbAutoreplyStatus,
  type GbAutoreplyTask,
  type GbClaimReason,
  type GbClaimResponse,
  type GbClientConfig,
  type GbClientSettings,
  type GbClientUser,
  type GbClientUserReason,
  type GbClientUsers,
  type GbDaySchedule,
  type GbFolder,
  type GbFolderChat,
  type GbIngestResponse,
  type GbKeptReport,
  type GbMissedRequests,
  type GbPauseCause,
  type GbSchedule,
  type GbSpamCheckResponse,
  type GbTimeRange,
  type GbWatchResponse,
} from './types';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const AUTOREPLY_STATUSES = new Set<string>([
  'sent', 'buyer_not_found', 'buyer_refused', 'flood_wait', 'spam_limited', 'unknown', 'failed',
] satisfies GbAutoreplyStatus[]);
// The words of the server. `other` is this client's own, and a server that sent it would be read the same.
const CLAIM_REASONS = new Set<string>([
  'server_disabled', 'denied', 'disabled', 'schedule', 'paused', 'none', 'not_found', 'missed', 'spam_check',
] satisfies GbClaimReason[]);
const UNKNOWN_REASON = 'other' satisfies GbClaimReason;
// The same for what the admins are told of a user
const CLIENT_USER_REASONS = new Set<string>([
  'server_disabled', 'denied', 'disabled', 'unpaid', 'paused', 'schedule', 'spam_check', 'away',
] satisfies GbClientUserReason[]);
const UNKNOWN_USER_REASON = 'other' satisfies GbClientUserReason;

// Server answers and cached copies are checked before use: the server is developed separately,
// and a cache can outlive a format change

export function parseAuthResponse(value: unknown): GbAuthResponse | undefined {
  if (!isRecord(value)) return undefined;

  const { token, telegram_user_id: telegramUserId } = value;
  if (typeof token !== 'string' || !token || !isNonNegativeNumber(telegramUserId)) return undefined;

  return { token, telegram_user_id: telegramUserId };
}

export function parseClientConfig(value: unknown): GbClientConfig | undefined {
  if (!isRecord(value) || !isRecord(value.autoreply) || !isRecord(value.ingest)) return undefined;

  const {
    enabled: isAutoreplyEnabled, min_interval_seconds: minIntervalSeconds, max_age_seconds: maxAgeSeconds, protocol,
    denied: isDenied, unpaid: isUnpaid, one_text_allowed: isOneTextAllowed, close_warning: isCloseWarning,
  } = value.autoreply;
  const {
    allowed: isIngestAllowed, interval_seconds: intervalSeconds, max_batch: maxBatch, resync_seconds: resyncSeconds,
  } = value.ingest;
  if (
    typeof isAutoreplyEnabled !== 'boolean' || typeof isIngestAllowed !== 'boolean'
    || !isNonNegativeNumber(minIntervalSeconds) || !isNonNegativeNumber(maxAgeSeconds)
    || !isNonNegativeNumber(intervalSeconds) || !isNonNegativeNumber(maxBatch) || !isNonNegativeNumber(resyncSeconds)
  ) {
    return undefined;
  }

  return {
    ...(isPositiveInteger(value.server_time) && { server_time: value.server_time }),
    ...(value.is_admin === true && { is_admin: true }),
    autoreply: {
      enabled: isAutoreplyEnabled,
      // A server that knows nothing of these says nothing, which is "no" to each
      ...(isDenied === true && { denied: true }),
      ...(isUnpaid === true && { unpaid: true }),
      ...(isOneTextAllowed === true && { one_text_allowed: true }),
      // The other way round: a server from before this switch says nothing, and the question it switches
      // off was asked then. Only a plain "no" takes it away.
      ...(isCloseWarning === false && { close_warning: false }),
      min_interval_seconds: minIntervalSeconds,
      max_age_seconds: maxAgeSeconds,
      ...(isPositiveInteger(protocol) && { protocol }),
    },
    ingest: {
      allowed: isIngestAllowed,
      interval_seconds: intervalSeconds,
      max_batch: maxBatch,
      resync_seconds: resyncSeconds,
    },
    // A server that renews no tokens says nothing of it
    ...(isRecord(value.session) && isPositiveInteger(value.session.lifetime_days) && {
      session: { lifetime_days: value.session.lifetime_days },
    }),
  };
}

export function parseClientSettings(value: unknown): GbClientSettings | undefined {
  if (!isRecord(value)) return undefined;

  const {
    autoreply_enabled: isAutoreplyEnabled, ingest_enabled: isIngestEnabled, folder_enabled: isFolderEnabled, timezone,
    autoreply_mode: autoreplyMode, autoreply_text: autoreplyText, autoreply_text_repeat_hours: repeatHours,
  } = value;
  const schedule = parseSchedule(value.schedule);
  if (
    typeof isAutoreplyEnabled !== 'boolean' || typeof isIngestEnabled !== 'boolean'
    || typeof timezone !== 'string' || !timezone || !schedule
  ) {
    return undefined;
  }

  return {
    autoreply_enabled: isAutoreplyEnabled,
    // A server that knows no such choice sends neither key, and both stay absent here. A mode this client
    // does not know is left out as well: saved back, it would be refused or would change what is kept.
    ...((autoreplyMode === 'pricelist' || autoreplyMode === 'text') && {
      autoreply_mode: autoreplyMode,
      autoreply_text: typeof autoreplyText === 'string' ? autoreplyText : '',
    }),
    // A server that knows no limit of how often a buyer is written to sends no such key
    ...(typeof repeatHours === 'number' && Number.isInteger(repeatHours) && repeatHours >= 0 && {
      autoreply_text_repeat_hours: repeatHours,
    }),
    ingest_enabled: isIngestEnabled,
    // A server that knows no folders sends no such key, and the key stays absent here. `null` is an answer
    // of a server that does, about a seller nobody has asked yet; a copy kept in the browser has it as a word.
    ...(typeof isFolderEnabled === 'boolean' && { folder_enabled: isFolderEnabled }),
    ...((isNull(isFolderEnabled) || isFolderEnabled === 'unasked') && { folder_enabled: 'unasked' as const }),
    timezone,
    schedule,
  };
}

export function parseFolder(value: unknown): GbFolder | undefined {
  if (!isRecord(value) || !Array.isArray(value.chats)) return undefined;

  const { folder_id: folderId } = value;
  if (!isNull(folderId) && !isFolderId(folderId)) return undefined;

  const chats: GbFolderChat[] = [];
  for (const item of value.chats) {
    if (!isRecord(item)) return undefined;

    const { chat_id: chatId, added_at: addedAt, in_telegram: isInTelegram } = item;
    if (!isChatId(chatId) || !isNonNegativeNumber(addedAt) || typeof isInTelegram !== 'boolean') return undefined;

    chats.push({ chat_id: chatId, added_at: addedAt, in_telegram: isInTelegram });
  }

  return { folder_id: isNull(folderId) ? undefined : folderId, chats };
}

export function parseClaimResponse(value: unknown): GbClaimResponse | undefined {
  if (!isRecord(value)) return undefined;

  const { tasks, reason, paused_until: pausedUntil } = value;
  if (tasks !== undefined && !Array.isArray(tasks)) return undefined;

  return {
    // The server has already assigned every returned task to this device, so the valid ones are kept
    // even when a broken one comes with them
    tasks: (tasks || []).map(parseAutoreplyTask).filter((task) => task !== undefined),
    reason: typeof reason === 'string' ? parseReason(reason) : '',
    paused_until: typeof pausedUntil === 'string' && pausedUntil ? pausedUntil : undefined,
    ...parsePauseCause(value.paused_by),
  };
}

export function parseSpamCheckResponse(value: unknown): GbSpamCheckResponse | undefined {
  if (!isRecord(value)) return undefined;

  const { reason, paused_until: pausedUntil, retry } = value;
  if (typeof reason !== 'string') return undefined;

  return {
    reason: parseReason(reason),
    paused_until: typeof pausedUntil === 'string' && pausedUntil ? pausedUntil : undefined,
    ...parsePauseCause(value.paused_by),
    retry: isNonNegativeNumber(retry) ? retry : 0,
  };
}

export function parseWatchResponse(value: unknown): GbWatchResponse | undefined {
  if (!isRecord(value)) return undefined;

  const { reason, paused_until: pausedUntil, live } = value;
  if (typeof reason !== 'string') return undefined;

  return {
    reason: parseReason(reason),
    paused_until: typeof pausedUntil === 'string' && pausedUntil ? pausedUntil : undefined,
    ...parsePauseCause(value.paused_by),
    live: isNonNegativeNumber(live) ? live : 0,
    // A count that does not read is no question to put to the seller
    missed: parseMissedRequests(value.missed),
  };
}

// A word this build does not know is still a word: the server has a reason to give no answer, one that
// was added after the build. The answer is kept and read as a refusal (`other`), not thrown away whole.
function parseReason(reason: string): GbClaimReason {
  if (!reason) return '';

  return CLAIM_REASONS.has(reason) ? reason as GbClaimReason : UNKNOWN_REASON;
}

// A cause this client does not know is left out: the pause is then told as any pause is
function parsePauseCause(value: unknown): { paused_by?: GbPauseCause } {
  return value === 'flood_wait' ? { paused_by: value } : {};
}

function parseMissedRequests(value: unknown): GbMissedRequests | undefined {
  if (!isRecord(value)) return undefined;

  const {
    watch, since, since_seconds: sinceSeconds, total, recent, window_seconds: windowSeconds,
  } = value;
  if (
    !isPositiveInteger(watch) || typeof since !== 'string' || Number.isNaN(Date.parse(since))
    || !isNonNegativeNumber(sinceSeconds) || !isNonNegativeNumber(total) || !isPositiveInteger(recent)
    || !isPositiveInteger(windowSeconds)
  ) {
    return undefined;
  }

  return {
    watch, since, since_seconds: sinceSeconds, total: Math.max(total, recent), recent, window_seconds: windowSeconds,
  };
}

// Reports kept in the browser until the server confirms them
export function parseAutoreplyResults(value: unknown): GbKeptReport[] | undefined {
  if (!Array.isArray(value)) return undefined;

  const results: GbKeptReport[] = [];
  for (const item of value) {
    if (!isRecord(item)) return undefined;

    const {
      notification_id: notificationId, status, detail, attempt, wait_seconds: waitSeconds, wait_until: waitUntil,
    } = item;
    if (!isNonNegativeNumber(notificationId) || typeof status !== 'string' || !AUTOREPLY_STATUSES.has(status)) {
      return undefined;
    }
    // A wait is kept whole or not at all: without its end nothing tells how much of it is left
    const isWaitKept = typeof waitSeconds === 'number' && waitSeconds > 0 && Number.isFinite(waitSeconds)
      && typeof waitUntil === 'number' && Number.isFinite(waitUntil);

    results.push({
      notification_id: notificationId,
      status: status as GbAutoreplyStatus,
      detail: typeof detail === 'string' ? detail : undefined,
      ...(isPositiveInteger(attempt) && { attempt }),
      ...(isWaitKept && { wait_seconds: waitSeconds, wait_until: waitUntil }),
    });
  }

  return results;
}

// How many buyers the one text of the seller has gone to
export function parseRecipientCount(value: unknown): number | undefined {
  if (!isRecord(value)) return undefined;

  const { count } = value;

  return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : undefined;
}

export function parseApprovedChatIds(value: unknown): number[] | undefined {
  if (!isRecord(value) || !Array.isArray(value.chat_ids)) return undefined;

  const chatIds = value.chat_ids;
  return chatIds.every(isNonNegativeNumber) ? chatIds : undefined;
}

export function parseIngestResponse(value: unknown): GbIngestResponse | undefined {
  if (!isRecord(value)) return undefined;

  const { accepted, duplicates, filtered } = value;
  if (!isNonNegativeNumber(accepted) || !isNonNegativeNumber(duplicates) || !isNonNegativeNumber(filtered)) {
    return undefined;
  }

  return { accepted, duplicates, filtered };
}

export function parseAutoreplyStats(value: unknown): GbAutoreplyStats | undefined {
  if (!isRecord(value)) return undefined;

  const { sent_last_hour: sentLastHour, sent_today: sentToday } = value;
  if (!isNonNegativeNumber(sentLastHour) || !isNonNegativeNumber(sentToday)) return undefined;

  return { sent_last_hour: sentLastHour, sent_today: sentToday };
}

// The list is shown whole or not at all: one that has quietly lost somebody would be taken for the truth
export function parseClientUsers(value: unknown): GbClientUsers | undefined {
  if (!isRecord(value) || !Array.isArray(value.users) || !isPositiveInteger(value.online_seconds)) return undefined;

  const users: GbClientUser[] = [];
  for (const item of value.users) {
    const user = parseClientUser(item);
    if (!user) return undefined;

    users.push(user);
  }

  return { online_seconds: value.online_seconds, users };
}

function parseClientUser(value: unknown): GbClientUser | undefined {
  if (!isRecord(value) || !isRecord(value.autoreply)) return undefined;

  const {
    telegram_user_id: telegramUserId, first_name: firstName, last_name: lastName, username, online: isOnline,
    seen_at: seenAt, first_seen_at: firstSeenAt, paid: isPaid, last_sent_at: lastSentAt, sent_today: sentToday,
  } = value;
  const { enabled: isEnabled, reason, paused_until: pausedUntil } = value.autoreply;
  if (
    !isPositiveInteger(telegramUserId) || typeof isOnline !== 'boolean' || typeof isEnabled !== 'boolean'
    || !isPositiveInteger(seenAt) || !isPositiveInteger(firstSeenAt)
  ) {
    return undefined;
  }

  return {
    telegram_user_id: telegramUserId,
    first_name: typeof firstName === 'string' ? firstName : '',
    last_name: typeof lastName === 'string' ? lastName : '',
    username: typeof username === 'string' ? username : '',
    online: isOnline,
    seen_at: seenAt,
    first_seen_at: firstSeenAt,
    paid: isPaid === true,
    autoreply: {
      enabled: isEnabled,
      ...(typeof reason === 'string' && reason && { reason: parseClientUserReason(reason) }),
      ...(isPositiveInteger(pausedUntil) && { paused_until: pausedUntil }),
    },
    // `null` on the wire of one who has not answered anybody yet
    ...(isPositiveInteger(lastSentAt) && { last_sent_at: lastSentAt }),
    sent_today: isNonNegativeNumber(sentToday) ? sentToday : 0,
  };
}

// Whatever the word is, the server says with it that the answers do not go out
function parseClientUserReason(reason: string): GbClientUserReason {
  return CLIENT_USER_REASONS.has(reason) ? reason as GbClientUserReason : UNKNOWN_USER_REASON;
}

function parseAutoreplyTask(value: unknown): GbAutoreplyTask | undefined {
  if (!isRecord(value)) return undefined;

  const {
    notification_id: notificationId, author_link: authorLink, message_link: messageLink, text,
    source_text: sourceText, author_fingerprint: authorFingerprint, attempt,
  } = value;
  if (!isNonNegativeNumber(notificationId) || typeof text !== 'string' || !text) return undefined;

  return {
    notification_id: notificationId,
    author_link: typeof authorLink === 'string' ? authorLink : '',
    message_link: typeof messageLink === 'string' ? messageLink : '',
    text,
    source_text: typeof sourceText === 'string' ? sourceText : '',
    author_fingerprint: typeof authorFingerprint === 'string' ? authorFingerprint : '',
    ...(isPositiveInteger(attempt) && { attempt }),
  };
}

function parseSchedule(value: unknown): GbSchedule | undefined {
  if (!isRecord(value)) return undefined;

  const { mode, days: rawDays } = value;
  const week = parseTimeRange(value.week);
  if ((mode !== 'week' && mode !== 'days') || !week || !isRecord(rawDays)) return undefined;

  const [mon, tue, wed, thu, fri, sat, sun] = GB_WEEKDAYS.map((weekday) => parseDaySchedule(rawDays[weekday]));
  if (!mon || !tue || !wed || !thu || !fri || !sat || !sun) return undefined;

  return {
    mode,
    week,
    days: {
      mon, tue, wed, thu, fri, sat, sun,
    },
  };
}

function parseDaySchedule(value: unknown): GbDaySchedule | undefined {
  const range = parseTimeRange(value);
  if (!range || !isRecord(value) || typeof value.enabled !== 'boolean') return undefined;

  return { enabled: value.enabled, from: range.from, to: range.to };
}

function parseTimeRange(value: unknown): GbTimeRange | undefined {
  if (!isRecord(value)) return undefined;

  const { from, to } = value;
  if (typeof from !== 'string' || typeof to !== 'string' || !TIME_RE.test(from) || !TIME_RE.test(to)) {
    return undefined;
  }

  return { from, to };
}

// The app keeps no `null` of its own, and the server sends it for "no folder" and for "not asked"
function isNull(value: unknown): value is null {
  // eslint-disable-next-line no-null/no-null
  return value === null;
}

// 0 is "all chats" and 1 the archive
function isFolderId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 2;
}

// The client puts only dialogs with buyers into the folder, and the seller adds what he likes to it by
// hand: a group or a channel has a negative id, and the server keeps it like any other chat. One such
// chat must not make the whole answer unreadable, so only what is no id of a chat at all is refused.
function isChatId(value: unknown): value is number {
  return Number.isSafeInteger(value) && value !== 0;
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && Boolean(value) && !Array.isArray(value);
}
