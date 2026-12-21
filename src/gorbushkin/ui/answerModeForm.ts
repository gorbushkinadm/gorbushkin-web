import type { GbAutoreplyMode, GbClientSettings } from '../types';

// What Telegram takes as one message. It counts in UTF-16 units, as the length of a string here does.
export const ANSWER_TEXT_MAX_LENGTH = 4096;
// What the list offers first to a seller who ticks the limit: once a day
export const DEFAULT_REPEAT_HOURS = 24;

// What the seller picks in the settings: what an answer is made of, the one text when it is a text, and
// how often one buyer gets that text. The period is kept apart from the tick, so that taking the tick
// off and putting it back loses nothing.
export type AnswerModeForm = {
  mode: GbAutoreplyMode;
  text: string;
  isRepeatLimited: boolean;
  repeatHours: number;
};

export function buildAnswerModeForm(settings: GbClientSettings): AnswerModeForm {
  const hours = settings.autoreply_text_repeat_hours || 0;

  return {
    mode: settings.autoreply_mode || 'pricelist',
    text: settings.autoreply_text || '',
    isRepeatLimited: hours > 0,
    repeatHours: hours || DEFAULT_REPEAT_HOURS,
  };
}

// Whether the server keeps such a limit. One that does not gets no such key in a save and offers no choice.
export function getIsRepeatLimitKnown(settings: GbClientSettings) {
  return settings.autoreply_text_repeat_hours !== undefined;
}

// The text is saved in either mode: a seller who goes back to the prices finds it there the next time.
// So is the limit.
export function applyAnswerModeForm(settings: GbClientSettings, form: AnswerModeForm): GbClientSettings {
  return {
    ...settings,
    autoreply_mode: form.mode,
    autoreply_text: form.text.trim(),
    ...(getIsRepeatLimitKnown(settings) && { autoreply_text_repeat_hours: getRepeatHours(form) }),
  };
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

  return kept.mode !== form.mode || kept.text !== form.text.trim()
    || (getIsRepeatLimitKnown(settings) && getRepeatHours(kept) !== getRepeatHours(form));
}

// The limit as the server keeps it: no hours at all without the tick
function getRepeatHours({ isRepeatLimited, repeatHours }: AnswerModeForm) {
  return isRepeatLimited ? repeatHours : 0;
}
