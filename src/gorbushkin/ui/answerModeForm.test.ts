import { describe, expect, test } from 'vitest';

import type { GbClientConfig, GbClientSettings } from '../types';

import {
  ANSWER_TEXT_MAX_LENGTH,
  type AnswerModeForm,
  applyAnswerModeForm,
  buildAnswerModeForm,
  DEFAULT_REPEAT_HOURS,
  getAnswerMode,
  getAnswerModeFormError,
  getIsAnswerModeFormChanged,
  getIsAnswerModeFormReady,
  getIsRepeatLimitKnown,
} from './answerModeForm';

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
  autoreply_mode: 'pricelist',
  autoreply_text: '',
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
const TEXT = 'Всё в наличии, пишите';
// A server that keeps the limit of how often one buyer gets the text
const LIMITED: GbClientSettings = {
  ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT, autoreply_text_repeat_hours: 0,
};

const CONFIG: GbClientConfig = {
  autoreply: {
    enabled: true, min_interval_seconds: 3, max_age_seconds: 900, protocol: 4,
  },
  ingest: {
    allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
  },
};
const LISTED: GbClientConfig = { ...CONFIG, autoreply: { ...CONFIG.autoreply, one_text_allowed: true } };

describe('What the answers are made of, as the server makes them', () => {
  test.each([
    ['one text, for a seller the server lists', LISTED, LIMITED, 'text'],
    // The choice stays kept, and the server answers with the prices
    ['the prices, for a seller who chose one text and is listed no more', CONFIG, LIMITED, 'pricelist'],
    ['the prices, for a listed seller who chose them', LISTED, SETTINGS, 'pricelist'],
    ['the prices, when the settings name no mode', LISTED, { ...SETTINGS, autoreply_mode: undefined }, 'pricelist'],
    ['the prices, while nothing is known of the settings', LISTED, undefined, 'pricelist'],
    ['the prices, while nothing is known of what the server allows', undefined, LIMITED, 'pricelist'],
  ] as const)('%s', (_, config, settings, mode) => {
    expect(getAnswerMode(config, settings)).toBe(mode);
  });
});

// A form with no limit ticked, as it opens for a seller who has set none
function form(mode: AnswerModeForm['mode'], text: string, hours = 0): AnswerModeForm {
  return {
    mode, text, isRepeatLimited: hours > 0, repeatHours: hours || DEFAULT_REPEAT_HOURS,
  };
}

describe('What an answer is made of, as the seller picks it', () => {
  test('Opens on what the server keeps', () => {
    expect(buildAnswerModeForm(SETTINGS)).toEqual(form('pricelist', ''));
    expect(buildAnswerModeForm({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT }))
      .toEqual(form('text', TEXT));
  });

  test('Saves the choice with the rest of the settings untouched, the text without the spaces around it', () => {
    expect(applyAnswerModeForm(SETTINGS, form('text', `  ${TEXT}\n`)))
      .toEqual({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT });
  });

  test('Keeps the text when the seller goes back to the prices', () => {
    expect(applyAnswerModeForm(SETTINGS, form('pricelist', TEXT)))
      .toEqual({ ...SETTINGS, autoreply_mode: 'pricelist', autoreply_text: TEXT });
  });

  test.each([
    ['one text with a text', { mode: 'text', text: TEXT }, true],
    ['one text without a text', { mode: 'text', text: '' }, false],
    ['one text of spaces', { mode: 'text', text: ' \n ' }, false],
    ['the prices without a text', { mode: 'pricelist', text: '' }, true],
    ['a text of a whole message', { mode: 'text', text: 'я'.repeat(ANSWER_TEXT_MAX_LENGTH) }, true],
    ['a text longer than a message', { mode: 'text', text: 'я'.repeat(ANSWER_TEXT_MAX_LENGTH + 1) }, false],
    ['a long text kept beside the prices', { mode: 'pricelist', text: 'я'.repeat(ANSWER_TEXT_MAX_LENGTH + 1) }, false],
  ] as const)('Can be saved or not: %s', (_, { mode, text }, isReady) => {
    expect(getIsAnswerModeFormReady(form(mode, text))).toBe(isReady);
  });

  test('Blames a text that is too long, and not one that is not typed yet', () => {
    expect(getAnswerModeFormError(form('text', ''))).toBeUndefined();
    expect(getAnswerModeFormError(form('text', TEXT))).toBeUndefined();
    expect(getAnswerModeFormError(form('text', 'я'.repeat(ANSWER_TEXT_MAX_LENGTH + 1))))
      .toBe('Текст длиннее 4096 знаков: Telegram не отправит его одним сообщением.');
    // The spaces around are not sent, so they are not counted
    expect(getAnswerModeFormError(form('text', ` ${'я'.repeat(ANSWER_TEXT_MAX_LENGTH)} `))).toBeUndefined();
  });

  test('Tells a choice that differs from the kept one', () => {
    const kept = { ...SETTINGS, autoreply_mode: 'text' as const, autoreply_text: TEXT };

    expect(getIsAnswerModeFormChanged(kept, form('text', TEXT))).toBe(false);
    expect(getIsAnswerModeFormChanged(kept, form('text', ` ${TEXT} `))).toBe(false);
    expect(getIsAnswerModeFormChanged(kept, form('pricelist', TEXT))).toBe(true);
    expect(getIsAnswerModeFormChanged(kept, form('text', `${TEXT}!`))).toBe(true);
  });
});

describe('How often one buyer gets the one text', () => {
  test('Is offered only by a server that keeps such a limit', () => {
    expect(getIsRepeatLimitKnown(SETTINGS)).toBe(false);
    expect(getIsRepeatLimitKnown(LIMITED)).toBe(true);
  });

  test('Opens without the tick and on once a day when no limit is kept', () => {
    expect(buildAnswerModeForm(LIMITED)).toEqual({
      mode: 'text', text: TEXT, isRepeatLimited: false, repeatHours: 24,
    });
  });

  test('Opens on the limit the server keeps', () => {
    expect(buildAnswerModeForm({ ...LIMITED, autoreply_text_repeat_hours: 168 })).toEqual({
      mode: 'text', text: TEXT, isRepeatLimited: true, repeatHours: 168,
    });
  });

  test('Saves the hours with the tick and no hours without it', () => {
    expect(applyAnswerModeForm(LIMITED, form('text', TEXT, 72)).autoreply_text_repeat_hours).toBe(72);
    expect(applyAnswerModeForm(LIMITED, { ...form('text', TEXT, 72), isRepeatLimited: false })
      .autoreply_text_repeat_hours).toBe(0);
  });

  test('Keeps the limit when the seller goes back to the prices', () => {
    const kept = { ...LIMITED, autoreply_text_repeat_hours: 72 };

    expect(applyAnswerModeForm(kept, { ...buildAnswerModeForm(kept), mode: 'pricelist' })).toEqual({
      ...kept, autoreply_mode: 'pricelist',
    });
  });

  test('Leaves the limit out of a save for a server that keeps none', () => {
    expect('autoreply_text_repeat_hours' in applyAnswerModeForm(SETTINGS, form('text', TEXT, 72))).toBe(false);
  });

  test('Tells a limit that differs from the kept one', () => {
    const kept = { ...LIMITED, autoreply_text_repeat_hours: 24 };

    expect(getIsAnswerModeFormChanged(kept, form('text', TEXT, 24))).toBe(false);
    expect(getIsAnswerModeFormChanged(kept, form('text', TEXT, 72))).toBe(true);
    expect(getIsAnswerModeFormChanged(kept, form('text', TEXT))).toBe(true);
    expect(getIsAnswerModeFormChanged(LIMITED, form('text', TEXT, 24))).toBe(true);
  });

  test('Takes another period under no tick for no change: nothing of it would be kept', () => {
    expect(getIsAnswerModeFormChanged(LIMITED, { ...form('text', TEXT), repeatHours: 168 })).toBe(false);
  });

  test('Takes a tick for no change on a server that keeps no limit', () => {
    const kept = { ...SETTINGS, autoreply_mode: 'text' as const, autoreply_text: TEXT };

    expect(getIsAnswerModeFormChanged(kept, form('text', TEXT, 72))).toBe(false);
  });
});
