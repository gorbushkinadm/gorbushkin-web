import { describe, expect, test } from 'vitest';

import type { GbClientSettings } from '../types';

import {
  ANSWER_TEXT_MAX_LENGTH,
  applyAnswerModeForm,
  buildAnswerModeForm,
  getAnswerModeFormError,
  getIsAnswerModeFormChanged,
  getIsAnswerModeFormReady,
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

describe('What an answer is made of, as the seller picks it', () => {
  test('Opens on what the server keeps', () => {
    expect(buildAnswerModeForm(SETTINGS)).toEqual({ mode: 'pricelist', text: '' });
    expect(buildAnswerModeForm({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT }))
      .toEqual({ mode: 'text', text: TEXT });
  });

  test('Saves the choice with the rest of the settings untouched, the text without the spaces around it', () => {
    expect(applyAnswerModeForm(SETTINGS, { mode: 'text', text: `  ${TEXT}\n` }))
      .toEqual({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT });
  });

  test('Keeps the text when the seller goes back to the prices', () => {
    expect(applyAnswerModeForm(SETTINGS, { mode: 'pricelist', text: TEXT }))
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
  ] as const)('Can be saved or not: %s', (_, form, isReady) => {
    expect(getIsAnswerModeFormReady(form)).toBe(isReady);
  });

  test('Blames a text that is too long, and not one that is not typed yet', () => {
    expect(getAnswerModeFormError({ mode: 'text', text: '' })).toBeUndefined();
    expect(getAnswerModeFormError({ mode: 'text', text: TEXT })).toBeUndefined();
    expect(getAnswerModeFormError({ mode: 'text', text: 'я'.repeat(ANSWER_TEXT_MAX_LENGTH + 1) }))
      .toBe('Текст длиннее 4096 знаков: Telegram не отправит его одним сообщением.');
    // The spaces around are not sent, so they are not counted
    expect(getAnswerModeFormError({ mode: 'text', text: ` ${'я'.repeat(ANSWER_TEXT_MAX_LENGTH)} ` })).toBeUndefined();
  });

  test('Tells a choice that differs from the kept one', () => {
    const kept = { ...SETTINGS, autoreply_mode: 'text' as const, autoreply_text: TEXT };

    expect(getIsAnswerModeFormChanged(kept, { mode: 'text', text: TEXT })).toBe(false);
    expect(getIsAnswerModeFormChanged(kept, { mode: 'text', text: ` ${TEXT} ` })).toBe(false);
    expect(getIsAnswerModeFormChanged(kept, { mode: 'pricelist', text: TEXT })).toBe(true);
    expect(getIsAnswerModeFormChanged(kept, { mode: 'text', text: `${TEXT}!` })).toBe(true);
  });
});
