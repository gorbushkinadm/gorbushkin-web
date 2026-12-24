import type {
  GbAutoreplyMode, GbClientConfig, GbClientSettings, GbSettingsField,
} from '../types';

// What Telegram takes as one message. It counts in UTF-16 units, as the length of a string here does.
export const ANSWER_TEXT_MAX_LENGTH = 4096;
// What the list offers first to a seller who ticks the limit: once a day
export const DEFAULT_REPEAT_HOURS = 24;

// What a save of this form changes of the seller's settings: the rest is not the form's to touch
export const ANSWER_MODE_FIELDS: GbSettingsField[] = [
  'autoreply_mode', 'autoreply_text', 'autoreply_text_repeat_hours',
];

// What the seller picks in the settings: what an answer is made of, the one text when it is a text, and
// how often one buyer gets that text. The period is kept apart from the tick, so that taking the tick
// off and putting it back loses nothing.
export type AnswerModeForm = {
  mode: GbAutoreplyMode;
  text: string;
  isRepeatLimited: boolean;
  repeatHours: number;
};

// What the answers of the seller are made of, as the server makes them. One text of their own is in
// force only for the sellers the server lists (`one_text_allowed`). A seller who was taken off the list
// keeps the choice in the settings, where nothing shows it to him any more, and is answered for with his
// prices. What he is told, in the consent and by "Проверить сейчас", goes by this and not by the choice
// that is kept: he was asked to agree that his text would go to everybody the bot tells of.
export function getAnswerMode(config?: GbClientConfig, settings?: GbClientSettings): GbAutoreplyMode {
  return settings?.autoreply_mode === 'text' && config?.autoreply.one_text_allowed ? 'text' : 'pricelist';
}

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
