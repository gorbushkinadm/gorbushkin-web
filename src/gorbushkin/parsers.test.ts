import { describe, expect, test } from 'vitest';

import type { GbClientConfig, GbClientSettings, GbClientUser } from './types';

import {
  parseApprovedChatIds,
  parseAuthResponse,
  parseAutoreplyResults,
  parseAutoreplyStats,
  parseClaimResponse,
  parseClientConfig,
  parseClientSettings,
  parseClientUsers,
  parseFolder,
  parseIngestResponse,
  parseRecipientCount,
  parseSpamCheckResponse,
  parseWatchResponse,
} from './parsers';

const DAY = { enabled: true, from: '09:00', to: '22:00' };

const SETTINGS: GbClientSettings = {
  autoreply_enabled: false,
  ingest_enabled: false,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'week',
    week: { from: '09:00', to: '22:00' },
    days: {
      mon: DAY,
      tue: DAY,
      wed: DAY,
      thu: DAY,
      fri: DAY,
      sat: { enabled: false, from: '10:00', to: '18:30' },
      sun: { enabled: false, from: '00:00', to: '23:59' },
    },
  },
};

const CONFIG: GbClientConfig = {
  autoreply: { enabled: true, min_interval_seconds: 3, max_age_seconds: 900 },
  ingest: {
    allowed: true, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
  },
};

function buildSettings(schedule: object) {
  return { ...SETTINGS, schedule: { ...SETTINGS.schedule, ...schedule } };
}

const TASK = {
  notification_id: 1,
  author_link: 'https://t.me/buyer',
  message_link: 'https://t.me/c/1993415687/55',
  text: 'iPhone 17 Pro 256 — 95 000',
  source_text: 'куплю срочно\n17 pro 256',
  author_fingerprint: 'a'.repeat(64),
};

describe('Client settings parsing', () => {
  test('Accepts the contract shape', () => {
    expect(parseClientSettings(SETTINGS)).toEqual(SETTINGS);
  });

  test('Survives a JSON round trip and drops unknown fields', () => {
    const raw: unknown = JSON.parse(JSON.stringify({ ...SETTINGS, extra: 1 }));

    expect(parseClientSettings(raw)).toEqual(SETTINGS);
  });

  test('Accepts the per-day mode', () => {
    expect(parseClientSettings(buildSettings({ mode: 'days' }))?.schedule.mode).toBe('days');
  });

  test.each([
    ['a missing flag', { ...SETTINGS, autoreply_enabled: undefined }],
    ['a non-boolean flag', { ...SETTINGS, ingest_enabled: 'yes' }],
    ['an empty timezone', { ...SETTINGS, timezone: '' }],
    ['an unknown mode', buildSettings({ mode: 'month' })],
    ['a time without leading zero', buildSettings({ week: { from: '9:00', to: '22:00' } })],
    ['an hour out of range', buildSettings({ week: { from: '09:00', to: '24:00' } })],
    ['a missing day', buildSettings({ days: { ...SETTINGS.schedule.days, sun: undefined } })],
    ['a day without the flag', buildSettings({
      days: { ...SETTINGS.schedule.days, mon: { from: '09:00', to: '22:00' } },
    })],
    ['no schedule', { ...SETTINGS, schedule: undefined }],
    ['an array', [SETTINGS]],
    ['a string', 'settings'],
    ['nothing', undefined],
  ])('Rejects %s', (_, value) => {
    expect(parseClientSettings(value)).toBeUndefined();
  });

  test.each([true, false])('Keeps the seller’s answer about the folder: %s', (isFolderEnabled) => {
    expect(parseClientSettings({ ...SETTINGS, folder_enabled: isFolderEnabled })?.folder_enabled)
      .toBe(isFolderEnabled);
  });

  test.each(['pricelist', 'text'] as const)('Keeps what an answer is made of: %s, with the text', (mode) => {
    const settings = { ...SETTINGS, autoreply_mode: mode, autoreply_text: 'Всё в наличии' };

    expect(parseClientSettings(settings)).toEqual(settings);
  });

  test('Has no such choice from a server that knows none', () => {
    const parsed = parseClientSettings({ ...SETTINGS, autoreply_text: 'Всё в наличии' });

    expect(parsed).toEqual(SETTINGS);
    expect(parsed && 'autoreply_mode' in parsed).toBe(false);
  });

  test('Leaves out a mode it does not know, and its text: saved back, they would change what is kept', () => {
    expect(parseClientSettings({ ...SETTINGS, autoreply_mode: 'everybody', autoreply_text: 'Всё в наличии' }))
      .toEqual(SETTINGS);
  });

  test.each([0, 1, 24, 8760])('Keeps how often one buyer gets the text: once in %s h', (hours) => {
    const settings = {
      ...SETTINGS, autoreply_mode: 'text', autoreply_text: 'Всё в наличии', autoreply_text_repeat_hours: hours,
    };

    expect(parseClientSettings(settings)).toEqual(settings);
  });

  test.each([
    ['none', ''],
    ['null', '"autoreply_text_repeat_hours":null,'],
    ['a text', '"autoreply_text_repeat_hours":"24",'],
    ['hours below nothing', '"autoreply_text_repeat_hours":-1,'],
    ['a part of an hour', '"autoreply_text_repeat_hours":1.5,'],
  ])('Has no such limit from a server that tells %s', (_, field) => {
    const kept = { ...SETTINGS, autoreply_mode: 'text', autoreply_text: 'Всё в наличии' };
    const raw: unknown = JSON.parse(JSON.stringify(kept).replace('{', `{${field}`));

    const parsed = parseClientSettings(raw);

    expect(parsed).toEqual(kept);
    expect(parsed && 'autoreply_text_repeat_hours' in parsed).toBe(false);
  });

  test('Reads a text that is not a text as none', () => {
    expect(parseClientSettings({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: 42 }))
      .toEqual({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: '' });
  });

  test('Tells a seller who has not been asked about the folder from a server that knows no folders', () => {
    const raw: unknown = JSON.parse(JSON.stringify(SETTINGS).replace('{', '{"folder_enabled":null,'));
    expect(parseClientSettings(raw)?.folder_enabled).toBe('unasked');

    const parsed = parseClientSettings(SETTINGS);
    expect(parsed && 'folder_enabled' in parsed).toBe(false);
  });

  // The copy kept in the browser is read by the same parser
  test('Reads back its own word for "not asked"', () => {
    const kept: unknown = JSON.parse(JSON.stringify({ ...SETTINGS, folder_enabled: 'unasked' }));

    expect(parseClientSettings(kept)?.folder_enabled).toBe('unasked');
  });

  test.each(['yes', 1, {}])('Offers no folder when the server says %j about it', (value) => {
    const parsed = parseClientSettings({ ...SETTINGS, folder_enabled: value });

    expect(parsed).toEqual(SETTINGS);
    expect(parsed && 'folder_enabled' in parsed).toBe(false);
  });
});

describe('Count of those the one text has gone to', () => {
  test('Reads the count', () => {
    expect(parseRecipientCount({ count: 12 })).toBe(12);
    expect(parseRecipientCount({ count: 0 })).toBe(0);
  });

  test.each([
    'null', '"12"', '[12]', '{}', '{"count":"12"}', '{"count":-1}', '{"count":1.5}', '{"count":null}',
  ])('Takes %s for no count', (json) => {
    expect(parseRecipientCount(JSON.parse(json))).toBeUndefined();
  });
});

describe('Folder parsing', () => {
  const CHAT = { chat_id: 701, added_at: 1796630400, in_telegram: true };

  test('Accepts the contract shape and drops unknown fields', () => {
    const raw: unknown = JSON.parse(JSON.stringify({
      folder_id: 2,
      chats: [CHAT, { ...CHAT, chat_id: 702, in_telegram: false, extra: 1 }],
      extra: 1,
    }));

    expect(parseFolder(raw)).toEqual({ folder_id: 2, chats: [CHAT, { ...CHAT, chat_id: 702, in_telegram: false }] });
  });

  // The seller puts what he likes into the folder by hand, and the server keeps it. A folder with one
  // group in it used to be refused whole, and with it everything else the folder had.
  test.each([
    ['a group', -4123456789],
    ['a supergroup or a channel', -1001993415687],
  ])('Keeps %s the seller has put into the folder', (_, chatId) => {
    const chats = [CHAT, { ...CHAT, chat_id: chatId, in_telegram: true }];

    expect(parseFolder({ folder_id: 2, chats })).toEqual({ folder_id: 2, chats });
  });

  test('Has no id while no client has made the folder', () => {
    const raw: unknown = JSON.parse('{"folder_id":null,"chats":[]}');
    const parsed = parseFolder(raw);

    expect(parsed).toEqual({ chats: [] });
    expect(parsed?.folder_id).toBeUndefined();
  });

  test.each([
    ['"all chats" as the folder', { folder_id: 0, chats: [] }],
    ['the archive as the folder', { folder_id: 1, chats: [] }],
    ['a fractional folder id', { folder_id: 2.5, chats: [] }],
    ['a folder id as text', { folder_id: '2', chats: [] }],
    ['no folder id at all', { chats: [] }],
    ['no list of the dialogs', { folder_id: 2 }],
    ['a dialog without an id', { folder_id: 2, chats: [{ ...CHAT, chat_id: 0 }] }],
    ['a dialog with a fractional id', { folder_id: 2, chats: [{ ...CHAT, chat_id: 701.5 }] }],
    ['a dialog with an id as text', { folder_id: 2, chats: [{ ...CHAT, chat_id: '701' }] }],
    ['a dialog without the mark', { folder_id: 2, chats: [{ ...CHAT, in_telegram: undefined }] }],
    ['a dialog without the time', { folder_id: 2, chats: [{ ...CHAT, added_at: '2026-12-07' }] }],
    ['a dialog that is not an object', { folder_id: 2, chats: [701] }],
    ['an array', [{ folder_id: 2, chats: [] }]],
    ['nothing', undefined],
  ])('Rejects %s', (_, value) => {
    expect(parseFolder(value)).toBeUndefined();
  });
});

describe('Client config parsing', () => {
  test('Accepts the contract shape', () => {
    expect(parseClientConfig(CONFIG)).toEqual(CONFIG);
  });

  test('Keeps the way of asking a server that keeps a watch speaks', () => {
    const config = { ...CONFIG, autoreply: { ...CONFIG.autoreply, protocol: 2 } };

    expect(parseClientConfig(config)).toEqual(config);
  });

  test('Keeps the clock of the server', () => {
    const config = { ...CONFIG, server_time: 1797591427 };

    expect(parseClientConfig(config)).toEqual(config);
  });

  test.each([0, -5, 1.5, '1797591427', undefined])('Reads a clock of %j as none', (serverTime) => {
    expect(parseClientConfig({ ...CONFIG, server_time: serverTime })).toEqual(CONFIG);
  });

  test('Keeps that the account is an admin\'s, whom the bar offers the list of the users', () => {
    expect(parseClientConfig({ ...CONFIG, is_admin: true })).toEqual({ ...CONFIG, is_admin: true });
  });

  test.each([false, undefined, 1, 'true'])('Reads %j as no admin, as a server without the list says', (isAdmin) => {
    expect(parseClientConfig({ ...CONFIG, is_admin: isAdmin })).toEqual(CONFIG);
  });

  // By it the client knows a server that gives a new token in place of one that is in use
  test('Keeps how long the server lets a token live', () => {
    const config = { ...CONFIG, session: { lifetime_days: 180 } };

    expect(parseClientConfig(config)).toEqual(config);
    // What else the server may say there is not the client's to keep
    expect(parseClientConfig({ ...CONFIG, session: { lifetime_days: 180, renew_after_days: 1 } })).toEqual(config);
  });

  test.each([
    undefined, 180, 'yes', {}, { lifetime_days: 0 }, { lifetime_days: -1 }, { lifetime_days: '180' },
    { lifetime_days: 1.5 },
  ])('Reads a session of %j as a server that renews no tokens', (session) => {
    expect(parseClientConfig({ ...CONFIG, session })).toEqual(CONFIG);
  });

  test('Keeps what the server says of this seller: denied the answers, or let to answer with one text', () => {
    const config = { ...CONFIG, autoreply: { ...CONFIG.autoreply, denied: true, one_text_allowed: true } };

    expect(parseClientConfig(config)).toEqual(config);
  });

  test('Keeps that the seller is denied the answers for want of payment', () => {
    const config = { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false, denied: true, unpaid: true } };

    expect(parseClientConfig(config)).toEqual(config);
  });

  test.each([false, undefined, 1, 'true'])('Reads %j as "no" to each, as a server that knows none says', (value) => {
    const config = {
      ...CONFIG, autoreply: { ...CONFIG.autoreply, denied: value, unpaid: value, one_text_allowed: value },
    };

    expect(parseClientConfig(config)).toEqual(CONFIG);
  });

  // The one word of the config whose absence is "yes": the question was there before the switch was
  test('Keeps that the browser is not to ask before the tab of the answers is closed', () => {
    const config = { ...CONFIG, autoreply: { ...CONFIG.autoreply, close_warning: false } };

    expect(parseClientConfig(config)).toEqual(config);
  });

  test.each([true, undefined, 0, 'false'])('Reads a close_warning of %j as a question left on', (value) => {
    expect(parseClientConfig({ ...CONFIG, autoreply: { ...CONFIG.autoreply, close_warning: value } })).toEqual(CONFIG);
  });

  test.each([0, -1, 1.5, '2'])('Reads a protocol of %j as none: such a server is asked the old way', (protocol) => {
    expect(parseClientConfig({ ...CONFIG, autoreply: { ...CONFIG.autoreply, protocol } })).toEqual(CONFIG);
  });

  test.each([
    ['a missing section', { autoreply: CONFIG.autoreply }],
    ['a negative interval', { ...CONFIG, autoreply: { ...CONFIG.autoreply, min_interval_seconds: -1 } }],
    ['a non-numeric batch size', { ...CONFIG, ingest: { ...CONFIG.ingest, max_batch: '100' } }],
    ['a non-boolean permission', { ...CONFIG, ingest: { ...CONFIG.ingest, allowed: 1 } }],
  ])('Rejects %s', (_, value) => {
    expect(parseClientConfig(value)).toBeUndefined();
  });
});

describe('Auth response parsing', () => {
  test('Accepts a token with a user id', () => {
    const response = { token: 'jwt', telegram_user_id: 123 };

    expect(parseAuthResponse({ ...response, extra: true })).toEqual(response);
  });

  test.each([
    ['an empty token', { token: '', telegram_user_id: 123 }],
    ['a string user id', { token: 'jwt', telegram_user_id: '123' }],
    ['an error body', { error: 'Ссылка истекла или уже использована' }],
  ])('Rejects %s', (_, value) => {
    expect(parseAuthResponse(value)).toBeUndefined();
  });
});

describe('Claim response parsing', () => {
  test('Accepts tasks', () => {
    expect(parseClaimResponse({ tasks: [TASK], reason: '' })).toEqual({
      tasks: [TASK],
      reason: '',
      paused_until: undefined,
    });
  });

  test('Accepts an empty answer with a reason', () => {
    expect(parseClaimResponse({ tasks: [], reason: 'paused', paused_until: '2026-11-27T18:00:00+03:00' })).toEqual({
      tasks: [],
      reason: 'paused',
      paused_until: '2026-11-27T18:00:00+03:00',
    });
  });

  test.each([
    'server_disabled', 'denied', 'disabled', 'schedule', 'paused', 'none', 'not_found', 'missed', 'spam_check',
  ])('Keeps the "%s" reason', (reason) => {
    expect(parseClaimResponse({ tasks: [], reason })?.reason).toBe(reason);
  });

  test('Treats a missing list as an empty answer', () => {
    expect(parseClaimResponse({})).toEqual({
      tasks: [],
      reason: '',
      paused_until: undefined,
    });
  });

  // A newer server may refuse for a reason this build has not heard of. Read as "no reason", it was an
  // empty answer to ask about again at once; and with a sign of life it was a broken answer, an error at
  // every one of them.
  test('Keeps a reason it does not know as a refusal, without its name', () => {
    expect(parseClaimResponse({ tasks: [], reason: 'something_new' })).toEqual({
      tasks: [],
      reason: 'other',
      paused_until: undefined,
    });
    // What is no word at all is no reason
    expect(parseClaimResponse({ tasks: [], reason: 7 })?.reason).toBe('');
  });

  test('Keeps valid tasks and drops the ones that cannot be answered', () => {
    const response = parseClaimResponse({
      tasks: [TASK, { ...TASK, text: '' }, { ...TASK, notification_id: undefined }],
    });

    expect(response?.tasks).toEqual([TASK]);
  });

  test('Keeps the number of the taking, which the server is told back', () => {
    expect(parseClaimResponse({ tasks: [{ ...TASK, attempt: 2 }] })?.tasks).toEqual([{ ...TASK, attempt: 2 }]);
  });

  test.each([0, -1, 1.5, '2', undefined])('Reads a taking of %j as a task of a server that names none', (attempt) => {
    expect(parseClaimResponse({ tasks: [{ ...TASK, attempt }] })?.tasks).toEqual([TASK]);
  });

  test('Fills absent optional fields with empty strings', () => {
    const response = parseClaimResponse({ tasks: [{ notification_id: 2, text: 'Привет' }] });

    expect(response?.tasks).toEqual([{
      notification_id: 2, author_link: '', message_link: '', text: 'Привет', source_text: '', author_fingerprint: '',
    }]);
  });

  test.each([
    ['a non-list', { tasks: 'none' }],
    ['a string', 'ok'],
  ])('Rejects %s', (_, value) => {
    expect(parseClaimResponse(value)).toBeUndefined();
  });
});

describe('Watch response parsing', () => {
  const MISSED = {
    watch: 7, since: '2026-12-09T10:05:00Z', since_seconds: 3600, total: 12, recent: 2, window_seconds: 900,
  };

  test('Accepts a quiet answer', () => {
    expect(parseWatchResponse({ reason: '', watch: 7, live: 0 })).toEqual({
      reason: '', live: 0, paused_until: undefined, missed: undefined,
    });
  });

  test('Accepts the requests that wait and the question about the missed ones', () => {
    expect(parseWatchResponse({
      reason: '', watch: 7, live: 3, missed: MISSED,
    })).toEqual({
      reason: '', live: 3, paused_until: undefined, missed: MISSED,
    });
  });

  test('Accepts the refusal to a seller who is denied the answers', () => {
    expect(parseWatchResponse({ reason: 'denied', live: 0 })).toEqual({
      reason: 'denied', live: 0, paused_until: undefined, missed: undefined,
    });
  });

  test('Accepts a refusal with the end of a pause', () => {
    expect(parseWatchResponse({ reason: 'paused', live: 0, paused_until: '2026-12-09T18:00:00Z' })).toEqual({
      reason: 'paused', live: 0, paused_until: '2026-12-09T18:00:00Z', missed: undefined,
    });
  });

  test('Accepts being sent to @SpamBot', () => {
    expect(parseWatchResponse({ reason: 'spam_check', live: 0 })).toEqual({
      reason: 'spam_check', live: 0, paused_until: undefined, missed: undefined,
    });
  });

  test('Counts no less missed than can still be answered', () => {
    expect(parseWatchResponse({ reason: '', live: 0, missed: { ...MISSED, total: 1 } })?.missed?.total).toBe(2);
  });

  test.each([
    ['no watch', { ...MISSED, watch: undefined }],
    ['a date that does not read', { ...MISSED, since: 'yesterday' }],
    ['nothing that can be answered', { ...MISSED, recent: 0 }],
    ['no length of what can be answered', { ...MISSED, window_seconds: 0 }],
    ['a negative gap', { ...MISSED, since_seconds: -1 }],
    ['a list', [MISSED]],
  ])('Puts no question from a count with %s', (_, missed) => {
    expect(parseWatchResponse({ reason: '', live: 1, missed })).toEqual({
      reason: '', live: 1, paused_until: undefined, missed: undefined,
    });
  });

  test('Reads a count that is not a number as nothing waiting', () => {
    expect(parseWatchResponse({ reason: '', live: '3' })?.live).toBe(0);
  });

  test.each([
    ['a string', 'ok'],
    ['an answer without a reason', { live: 1 }],
  ])('Rejects %s', (_, value) => {
    expect(parseWatchResponse(value)).toBeUndefined();
  });

  test('Takes a reason it does not know for a refusal: the watch is not being kept', () => {
    expect(parseWatchResponse({ reason: 'something_new', live: 1 })).toMatchObject({ reason: 'other', live: 1 });
  });
});

describe('Kept reports parsing', () => {
  test('Accepts a list of reports', () => {
    const reports = [
      { notification_id: 1, status: 'sent' },
      { notification_id: 2, status: 'failed', detail: 'CHAT_WRITE_FORBIDDEN' },
      { notification_id: 3, status: 'sent', attempt: 2 },
    ];

    expect(parseAutoreplyResults(JSON.parse(JSON.stringify(reports)))).toEqual(reports);
    expect(parseAutoreplyResults([])).toEqual([]);
  });

  test('Keeps the wait Telegram has asked for together with the moment it ends', () => {
    const report = {
      notification_id: 4, status: 'flood_wait', detail: 'FLOOD_WAIT_40', wait_seconds: 40, wait_until: 1797000040000,
    };

    expect(parseAutoreplyResults([report])).toEqual([report]);
  });

  // Without its end nothing tells how much of the wait is left
  test.each([
    ['without its end', { wait_seconds: 40 }],
    ['without its length', { wait_until: 1797000040000 }],
    ['that is no number', { wait_seconds: '40', wait_until: 1797000040000 }],
    ['of no time', { wait_seconds: 0, wait_until: 1797000040000 }],
  ])('Drops a wait %s, and keeps the report', (_, wait) => {
    expect(parseAutoreplyResults([{ notification_id: 4, status: 'flood_wait', ...wait }])).toEqual([
      { notification_id: 4, status: 'flood_wait', detail: undefined },
    ]);
  });

  test.each([
    ['a non-list', { notification_id: 1, status: 'sent' }],
    ['an unknown status', [{ notification_id: 1, status: 'delivered' }]],
    ['a report without the notification', [{ status: 'sent' }]],
  ])('Rejects %s', (_, value) => {
    expect(parseAutoreplyResults(value)).toBeUndefined();
  });
});

describe('Ingest responses parsing', () => {
  test('Accepts approved chat ids', () => {
    expect(parseApprovedChatIds({ chat_ids: [1993415687] })).toEqual([1993415687]);
    expect(parseApprovedChatIds({ chat_ids: [] })).toEqual([]);
  });

  test('Rejects malformed chat ids', () => {
    expect(parseApprovedChatIds({ chat_ids: ['1993415687'] })).toBeUndefined();
    expect(parseApprovedChatIds({})).toBeUndefined();
  });

  test('Accepts ingest counters', () => {
    expect(parseIngestResponse({ accepted: 3, duplicates: 1, filtered: 0 })).toEqual({
      accepted: 3, duplicates: 1, filtered: 0,
    });
  });

  test('Rejects incomplete ingest counters', () => {
    expect(parseIngestResponse({ accepted: 3 })).toBeUndefined();
  });

  test('Accepts the count of the answers, and keeps only what the client shows', () => {
    expect(parseAutoreplyStats({ sent_last_hour: 32, sent_today: 174, day_start: 1796590800 })).toEqual({
      sent_last_hour: 32, sent_today: 174,
    });
    expect(parseAutoreplyStats({ sent_last_hour: 0, sent_today: 0 })).toEqual({ sent_last_hour: 0, sent_today: 0 });
  });

  test.each([
    [{ sent_last_hour: 32 }],
    [{ sent_last_hour: '32', sent_today: 174 }],
    [{ sent_last_hour: -1, sent_today: 174 }],
    [undefined],
  ])('Rejects a count of the answers that is not one: %j', (value) => {
    expect(parseAutoreplyStats(value)).toBeUndefined();
  });
});

describe('List of the users parsing', () => {
  const USER: GbClientUser = {
    telegram_user_id: 1001,
    first_name: 'Иван',
    last_name: 'Петров',
    username: 'ivan',
    online: true,
    seen_at: 1798200000,
    first_seen_at: 1796630400,
    paid: true,
    autoreply: { enabled: true, reason: 'paused', paused_until: 1798210800 },
    last_sent_at: 1798199000,
    sent_today: 12,
  };

  function parseOne(user: object) {
    return parseClientUsers({ online_seconds: 180, users: [user] })?.users[0];
  }

  test('Accepts the contract shape and drops unknown fields', () => {
    const list = { online_seconds: 180, users: [USER] };

    expect(parseClientUsers({ ...list, total: 1, users: [{ ...USER, phone: '+7' }] })).toEqual(list);
    expect(parseClientUsers({ online_seconds: 180, users: [] })).toEqual({ online_seconds: 180, users: [] });
  });

  test('Has no reason, no end of a pause and no last answer where the server has none', () => {
    const quiet = JSON.parse(
      JSON.stringify(USER)
        .replace('"reason":"paused","paused_until":1798210800', '"reason":"","paused_until":null')
        .replace('"last_sent_at":1798199000', '"last_sent_at":null'),
    ) as object;
    const { last_sent_at: _, ...rest } = USER;

    expect(parseOne(quiet)).toEqual({ ...rest, autoreply: { enabled: true } });
  });

  test.each([
    'server_disabled', 'denied', 'disabled', 'unpaid', 'schedule', 'spam_check', 'away',
  ])('Knows the reason "%s" of the contract', (reason) => {
    expect(parseOne({ ...USER, autoreply: { enabled: true, reason } })?.autoreply).toEqual({ enabled: true, reason });
  });

  test('Takes a reason it does not know for one: the answers do not go out', () => {
    expect(parseOne({ ...USER, autoreply: { enabled: true, reason: 'moonlight' } })?.autoreply)
      .toEqual({ enabled: true, reason: 'other' });
  });

  test('Reads what the server has not said as none', () => {
    expect(parseOne({
      telegram_user_id: 1002, online: false, seen_at: 5, first_seen_at: 4, autoreply: { enabled: false },
    })).toEqual({
      telegram_user_id: 1002, first_name: '', last_name: '', username: '', online: false, seen_at: 5,
      first_seen_at: 4, paid: false, autoreply: { enabled: false }, sent_today: 0,
    });
  });

  // A list that has quietly lost somebody would be taken for the truth
  test.each([
    ['no list', undefined],
    ['a list that is none', { online_seconds: 180, users: {} }],
    ['nothing of how recent "online" is', { users: [USER] }],
    ['somebody without an id', { online_seconds: 180, users: [USER, { ...USER, telegram_user_id: 0 }] }],
    ['somebody who may be here or not', { online_seconds: 180, users: [{ ...USER, online: undefined }] }],
    ['somebody never heard from', { online_seconds: 180, users: [{ ...USER, seen_at: '1798200000' }] }],
    ['somebody without the state of the answers', { online_seconds: 180, users: [{ ...USER, autoreply: undefined }] }],
    ['something that is nobody', { online_seconds: 180, users: ['ivan'] }],
  ])('Rejects %s', (_, value) => {
    expect(parseClientUsers(value)).toBeUndefined();
  });
});

describe('What the server decides after the word of @SpamBot', () => {
  test('Accepts a pause until the time the bot has named', () => {
    expect(parseSpamCheckResponse({
      tasks: [], reason: 'paused', paused_until: '2026-12-22T21:16:00Z', retry: 0,
    })).toEqual({ reason: 'paused', paused_until: '2026-12-22T21:16:00Z', retry: 0 });
  });

  test('Accepts the answers that go again', () => {
    expect(parseSpamCheckResponse({ tasks: [], reason: '', retry: 3 })).toEqual({
      reason: '', paused_until: undefined, retry: 3,
    });
  });

  test.each([
    ['no count', undefined], ['a negative count', -1], ['a count that is not a number', '3'],
  ])('Reads %s as nothing to try again', (_, retry) => {
    expect(parseSpamCheckResponse({ reason: '', retry })?.retry).toBe(0);
  });

  test.each([
    ['a string', 'ok'],
    ['nothing', undefined],
    ['no reason', { retry: 1 }],
  ])('Rejects %s', (_, value) => {
    expect(parseSpamCheckResponse(value)).toBeUndefined();
  });

  test('Takes a reason it does not know for a refusal', () => {
    expect(parseSpamCheckResponse({ reason: 'something_new', retry: 1 })).toEqual({
      reason: 'other', paused_until: undefined, retry: 1,
    });
  });
});
