import type { GbAutoreplyMode, GbClientSettings } from '../types';

// What Telegram takes as one message. It counts in UTF-16 units, as the length of a string here does.
export const ANSWER_TEXT_MAX_LENGTH = 4096;

// What the seller picks in the settings: what an answer is made of, and the one text when it is a text
export type AnswerModeForm = {
  mode: GbAutoreplyMode;
  text: string;
};

export function buildAnswerModeForm(settings: GbClientSettings): AnswerModeForm {
  return { mode: settings.autoreply_mode || 'pricelist', text: settings.autoreply_text || '' };
}

// The text is saved in either mode: a seller who goes back to the prices finds it there the next time
export function applyAnswerModeForm(settings: GbClientSettings, form: AnswerModeForm): GbClientSettings {
  return { ...settings, autoreply_mode: form.mode, autoreply_text: form.text.trim() };
}

export function getAnswerModeFormError({ text }: AnswerModeForm) {
  if (text.trim().length <= ANSWER_TEXT_MAX_LENGTH) return undefined;

  return `Текст длиннее ${ANSWER_TEXT_MAX_LENGTH} знаков: Telegram не отправит его одним сообщением.`;
}

// One text with no text in it is nothing to save, and nothing to blame the seller for while they type
export function getIsAnswerModeFormReady(form: AnswerModeForm) {
  return !getAnswerModeFormError(form) && (form.mode !== 'text' || Boolean(form.text.trim()));
}

export function getIsAnswerModeFormChanged(settings: GbClientSettings, form: AnswerModeForm) {
  const kept = buildAnswerModeForm(settings);

  return kept.mode !== form.mode || kept.text !== form.text.trim();
}
