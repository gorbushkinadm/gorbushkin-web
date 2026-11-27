import { describe, expect, test } from 'vitest';

import type { GbClientConfig, GbClientSettings } from './types';

import {
  parseApprovedChatIds,
  parseAuthResponse,
  parseAutoreplyResults,
  parseClaimResponse,
  parseClientConfig,
  parseClientSettings,
  parseIngestResponse,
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
});

describe('Client config parsing', () => {
  test('Accepts the contract shape', () => {
    expect(parseClientConfig(CONFIG)).toEqual(CONFIG);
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
    'server_disabled', 'disabled', 'schedule', 'paused', 'none', 'not_found',
  ])('Keeps the "%s" reason', (reason) => {
    expect(parseClaimResponse({ tasks: [], reason })?.reason).toBe(reason);
  });

  test('Treats a missing list and an unknown reason as an empty answer', () => {
    expect(parseClaimResponse({ reason: 'something_new' })).toEqual({
      tasks: [],
      reason: '',
      paused_until: undefined,
    });
  });

  test('Keeps valid tasks and drops the ones that cannot be answered', () => {
    const response = parseClaimResponse({
      tasks: [TASK, { ...TASK, text: '' }, { ...TASK, notification_id: undefined }],
    });

    expect(response?.tasks).toEqual([TASK]);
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

describe('Kept reports parsing', () => {
  test('Accepts a list of reports', () => {
    const reports = [
      { notification_id: 1, status: 'sent' },
      { notification_id: 2, status: 'failed', detail: 'CHAT_WRITE_FORBIDDEN' },
    ];

    expect(parseAutoreplyResults(JSON.parse(JSON.stringify(reports)))).toEqual(reports);
    expect(parseAutoreplyResults([])).toEqual([]);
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
});
