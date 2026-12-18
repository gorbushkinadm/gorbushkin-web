import type { ChangeEvent } from 'react';
import {
  memo, useEffect, useRef, useState,
} from '../../lib/teact/teact';

import type { GbClientSettings } from '../types';

import { getServerSettings } from '../serverState';
import {
  type AnswerModeForm,
  applyAnswerModeForm,
  buildAnswerModeForm,
  getAnswerModeFormError,
  getIsAnswerModeFormChanged,
  getIsAnswerModeFormReady,
} from './answerModeForm';
import {
  ANSWER_MODE_HINTS,
  ANSWER_MODE_LABELS,
  ANSWER_MODE_SAVE_LABEL,
  ANSWER_MODE_SAVED_LABEL,
  ANSWER_MODE_TITLE,
  ANSWER_TEXT_LABEL,
} from './labels';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';
import RadioGroup, { type IRadioOption } from '../../components/ui/RadioGroup';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  settings: GbClientSettings;
  isSaving: boolean;
  onSave: (settings: GbClientSettings) => Promise<string | undefined>;
};

const MODE_OPTIONS: IRadioOption[] = [
  { label: ANSWER_MODE_LABELS.pricelist, value: 'pricelist' },
  { label: ANSWER_MODE_LABELS.text, value: 'text' },
];

// What an answer is made of: the draft with the seller's prices, or one text for everybody the bot tells
// them about. Shown only to the sellers the server lets choose, and saved by a button: a switch that took
// effect at once would start writing to everybody with whatever text was there.
const AnswerModeSection = ({ settings, isSaving, onSave }: OwnProps) => {
  const [form, setForm] = useState(() => buildAnswerModeForm(settings));
  const [saveError, setSaveError] = useState<string | undefined>();
  // The window has other things that save; the wheel turns on this button for its own save only
  const [isOwnSaving, markOwnSaving, unmarkOwnSaving] = useFlag();
  // As with the hours: a button that only went grey would not tell a save from a press that did nothing
  const [isSaved, markSaved, unmarkSaved] = useFlag();
  const prevSettingsRef = useRef(settings);

  // The settings are read from the server again every few minutes and after every save.
  // A form the seller has not touched follows them, and unsaved edits stay as they are.
  useEffect(() => {
    const prevSettings = prevSettingsRef.current;
    prevSettingsRef.current = settings;

    if (prevSettings !== settings && !getIsAnswerModeFormChanged(prevSettings, form)) {
      setForm(buildAnswerModeForm(settings));
    }
  }, [settings, form]);

  const updateForm = useLastCallback((patch: Partial<AnswerModeForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    setSaveError(undefined);
    unmarkSaved();
  });

  const handleModeChange = useLastCallback((mode: string) => {
    updateForm({ mode: mode === 'text' ? 'text' : 'pricelist' });
  });

  const handleTextChange = useLastCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    updateForm({ text: e.currentTarget.value });
  });

  const handleSave = useLastCallback(async () => {
    setSaveError(undefined);
    unmarkSaved();
    markOwnSaving();

    const error = await onSave(applyAnswerModeForm(settings, form));
    unmarkOwnSaving();
    if (error) {
      setSaveError(error);
      return;
    }

    // The server answers with the text as it has kept it
    const savedSettings = getServerSettings();
    if (savedSettings) setForm(buildAnswerModeForm(savedSettings));
    markSaved();
  });

  const formError = getAnswerModeFormError(form);
  const isChanged = getIsAnswerModeFormChanged(settings, form);
  // The button that says so cannot be pressed, so it never says so over a choice that differs from the
  // kept one
  const isSavedShown = isSaved && !isChanged;

  return (
    <div className={styles.section}>
      <h4 className={styles.title}>{ANSWER_MODE_TITLE}</h4>
      <RadioGroup
        name="gb-answer-mode"
        options={MODE_OPTIONS}
        selected={form.mode}
        onChange={handleModeChange}
      />
      {form.mode === 'text' && (
        <textarea
          className={styles.textArea}
          aria-label={ANSWER_TEXT_LABEL}
          placeholder={ANSWER_TEXT_LABEL}
          rows={4}
          value={form.text}
          onChange={handleTextChange}
        />
      )}
      <p className={styles.hint}>{ANSWER_MODE_HINTS[form.mode]}</p>
      {Boolean(formError || saveError) && <p className={styles.error}>{formError || saveError}</p>}
      <Button
        className={styles.button}
        color={isSavedShown ? 'green' : 'primary'}
        iconName={isSavedShown ? 'check' : undefined}
        isLoading={isOwnSaving}
        disabled={!isSavedShown && (!isChanged || !getIsAnswerModeFormReady(form) || isSaving)}
        // Not a greyed button: it is the message, and has to be read
        nonInteractive={isSavedShown}
        onClick={handleSave}
      >
        {isSavedShown ? ANSWER_MODE_SAVED_LABEL : ANSWER_MODE_SAVE_LABEL}
      </Button>
    </div>
  );
};

export default memo(AnswerModeSection);
