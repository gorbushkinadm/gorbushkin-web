import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientConfig, GbClientSettings, GbPauseCause } from './types';

import { getStatusBarStatus } from './ui/labels';
import { getIsAnswering } from './answering';
import { getIsScheduleOpen, SCHEDULE_TIMEZONE } from './schedule';

const WORKING = 'Автоответы работают, пока открыта эта вкладка';
const DAY = { enabled: true, from: '09:00', to: '22:00' };
const CONFIG: GbClientConfig = {
  autoreply: {
    enabled: true, min_interval_seconds: 3, max_age_seconds: 900, protocol: 4,
  },
  ingest: {
    allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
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
// Noon in Moscow, inside the hours of `SETTINGS`, and eleven in the evening, outside them
const NOON = Date.UTC(2026, 11, 7, 9);
const LATE_EVENING = Date.UTC(2026, 11, 7, 20);
const HALF_AN_HOUR_MS = 1800000;

type Scene = {
  isConfigured: boolean;
  isBound: boolean;
  config?: GbClientConfig;
  settings?: GbClientSettings;
  isOnline: boolean;
  isServerSilent: boolean;
  pausedUntil?: number;
  pausedBy?: GbPauseCause;
  waitUntil?: number;
  now: number;
};

// A tab whose answers go out
const ANSWERING: Scene = {
  isConfigured: true,
  isBound: true,
  config: CONFIG,
  settings: SETTINGS,
  isOnline: true,
  isServerSilent: false,
  now: NOON,
};

const mocks = vi.hoisted(() => ({ scene: undefined as unknown as Scene }));

vi.mock('./config', () => ({
  get IS_GB_CONFIGURED() {
    return mocks.scene.isConfigured;
  },
}));
vi.mock('./ui/moduleState', () => ({
  getServerSnapshot: () => ({
    config: mocks.scene.config, settings: mocks.scene.settings, isBound: mocks.scene.isBound,
  }),
}));
vi.mock('./autoReply', () => ({
  getAutoReplyState: () => ({
    isEnabled: true,
    pausedUntil: mocks.scene.pausedUntil,
    pausedBy: mocks.scene.pausedBy,
    waitUntil: mocks.scene.waitUntil,
  }),
}));
vi.mock('./backend', () => ({ getIsServerSilent: () => mocks.scene.isServerSilent }));
vi.mock('./clock', () => ({ getServerNow: () => mocks.scene.now }));
vi.mock('./lifecycle', () => ({ getIsOnline: () => mocks.scene.isOnline }));

// What the bar of the tab the answers go from says at the same moment, asked the way the bar asks
function getLine({
  isConfigured, isBound, config, settings, isOnline, isServerSilent, pausedUntil, pausedBy, waitUntil, now,
}: Scene) {
  return getStatusBarStatus({
    isConfigured,
    isBound,
    config,
    settings,
    serviceStatus: isOnline ? 'active' : 'offline',
    isServerSilent,
    pausedUntil,
    pausedBy,
    waitUntil,
    isScheduleOpen: settings ? getIsScheduleOpen(settings.schedule, SCHEDULE_TIMEZONE, now) : true,
    now,
  }).text;
}

beforeEach(() => {
  mocks.scene = ANSWERING;
});

describe('Whether the answers go out of the tab at this moment', () => {
  test('They do when nothing holds them back, and the line of the bar asks to keep the tab open', () => {
    expect(getIsAnswering()).toBe(true);
    expect(getLine(mocks.scene)).toBe(WORKING);
  });

  test.each<[string, Partial<Scene>]>([
    ['the seller has switched them off', { settings: { ...SETTINGS, autoreply_enabled: false } }],
    ['the server has them off for everybody',
      { config: { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false } } }],
    ['the server hands none out to the seller',
      { config: { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false, denied: true } } }],
    ['the seller has to pay for them',
      { config: { ...CONFIG, autoreply: { ...CONFIG.autoreply, enabled: false, denied: true, unpaid: true } } }],
    ['a limit of Telegram holds them back', { pausedUntil: NOON + HALF_AN_HOUR_MS }],
    ['Telegram has told the account to wait', { waitUntil: NOON + HALF_AN_HOUR_MS }],
    ['the server keeps such a wait as a pause', { pausedUntil: NOON + HALF_AN_HOUR_MS, pausedBy: 'flood_wait' }],
    ['the hours of the seller are over', { now: LATE_EVENING }],
    ['Telegram is out of reach', { isOnline: false }],
    ['the server gives no answer', { isServerSilent: true }],
    ['the settings of the server have not come', { settings: undefined }],
    ['what the server allows has not come', { config: undefined }],
    ['the account is not bound to the bot', { isBound: false }],
    ['the client is built without a server', { isConfigured: false }],
  ])('They do not while %s, and the line says something else', (_, change) => {
    mocks.scene = { ...ANSWERING, ...change };

    expect(getIsAnswering()).toBe(false);
    expect(getLine(mocks.scene)).not.toBe(WORKING);
  });

  test('They do again once what held them back is over', () => {
    mocks.scene = { ...ANSWERING, pausedUntil: NOON + HALF_AN_HOUR_MS };
    expect(getIsAnswering()).toBe(false);

    mocks.scene = ANSWERING;
    expect(getIsAnswering()).toBe(true);
  });
});
