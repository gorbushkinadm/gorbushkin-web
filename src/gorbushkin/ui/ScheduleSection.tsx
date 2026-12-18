import {
  memo, useEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';

import { GB_WEEKDAYS, type GbClientSettings, type GbWeekday } from '../types';

import buildClassName from '../../util/buildClassName';
import { getDeviceClockLead, getServerNow } from '../clock';
import { getServerSettings } from '../serverState';
import { formatClock, getDeviceClockWarning } from './labels';
import {
  applyScheduleForm,
  buildScheduleForm,
  type DayFields,
  getIsScheduleFormChanged,
  getScheduleFormError,
  getScheduleFormWarning,
  type ScheduleForm,
  type TimeRangeFields,
} from './scheduleForm';

import useInterval from '../../hooks/schedulers/useInterval';
import useFlag from '../../hooks/useFlag';
import useForceUpdate from '../../hooks/useForceUpdate';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';
import RadioGroup, { type IRadioOption } from '../../components/ui/RadioGroup';
import ScheduleDayRow from './ScheduleDayRow';
import TimeRangeInputs from './TimeRangeInputs';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  settings: GbClientSettings;
  isSaving: boolean;
  onSave: (settings: GbClientSettings) => Promise<string | undefined>;
};

// The window shows what time it is where the hours are kept
const CLOCK_INTERVAL_MS = 10000;

const SAVE_LABEL = 'Сохранить расписание';
const SAVED_LABEL = 'Расписание сохранено';

const MODE_OPTIONS: IRadioOption[] = [
  { label: 'Одно время на всю неделю', value: 'week' },
  { label: 'По дням', value: 'days' },
];

const ScheduleSection = ({ settings, isSaving, onSave }: OwnProps) => {
  const [form, setForm] = useState(() => buildScheduleForm(settings));
  const [saveError, setSaveError] = useState<string | undefined>();
  // The button that has done its work would only go grey, as it is before anything is changed: the
  // seller could not tell a saved schedule from a press that did nothing. So it says that it saved,
  // until the hours are touched again.
  const [isSaved, markSaved, unmarkSaved] = useFlag();
  const prevSettingsRef = useRef(settings);
  const forceUpdate = useForceUpdate();

  useInterval(forceUpdate, CLOCK_INTERVAL_MS, true);

  // The settings are read from the server again every few minutes and after every save.
  // A form the seller has not touched follows them, and unsaved edits stay as they are.
  useEffect(() => {
    const prevSettings = prevSettingsRef.current;
    prevSettingsRef.current = settings;

    if (prevSettings !== settings && !getIsScheduleFormChanged(prevSettings, form)) {
      setForm(buildScheduleForm(settings));
    }
  }, [settings, form]);

  const browserTimezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  // Every edit starts from the form as it is by then: two edits can come before the form is drawn again.
  // What the server said about the previous attempt is not about the edited form.
  const updateForm = useLastCallback((change: (current: ScheduleForm) => ScheduleForm) => {
    setForm(change);
    setSaveError(undefined);
    unmarkSaved();
  });

  const handleModeChange = useLastCallback((mode: string) => {
    updateForm((current) => ({ ...current, mode: mode === 'days' ? 'days' : 'week' }));
  });

  const handleWeekChange = useLastCallback((patch: Partial<TimeRangeFields>) => {
    updateForm((current) => ({ ...current, week: { ...current.week, ...patch } }));
  });

  const handleDayChange = useLastCallback((weekday: GbWeekday, patch: Partial<DayFields>) => {
    updateForm((current) => ({
      ...current,
      days: { ...current.days, [weekday]: { ...current.days[weekday], ...patch } },
    }));
  });

  const handleTimezoneClick = useLastCallback(() => {
    updateForm((current) => ({ ...current, timezone: browserTimezone }));
  });

  const handleSave = useLastCallback(async () => {
    setSaveError(undefined);
    unmarkSaved();

    const error = await onSave(applyScheduleForm(settings, form));
    if (error) {
      setSaveError(error);
      return;
    }

    // The server answers with the hours as it has kept them
    const savedSettings = getServerSettings();
    if (savedSettings) setForm(buildScheduleForm(savedSettings));
    markSaved();
  });

  const formError = getScheduleFormError(form);
  const warning = getScheduleFormWarning(form);
  const zoneClock = form.timezone ? formatClock(getServerNow(), form.timezone) : undefined;
  const clockWarning = getDeviceClockWarning(getDeviceClockLead());
  const isChanged = getIsScheduleFormChanged(settings, form);
  // The button that says so cannot be pressed, so it never says so over hours that differ from the kept
  // ones: whatever led there, the seller has to be able to save them
  const isSavedShown = isSaved && !isChanged;

  return (
    <div className={styles.section}>
      <RadioGroup
        name="gb-schedule-mode"
        options={MODE_OPTIONS}
        selected={form.mode}
        onChange={handleModeChange}
      />
      {form.mode === 'week' ? (
        <div className={styles.dayRow}>
          <span className={styles.dayName}>Каждый день</span>
          <TimeRangeInputs from={form.week.from} to={form.week.to} onChange={handleWeekChange} />
        </div>
      ) : GB_WEEKDAYS.map((weekday) => (
        <ScheduleDayRow key={weekday} weekday={weekday} day={form.days[weekday]} onChange={handleDayChange} />
      ))}
      <p className={styles.hint}>
        Одинаковое время «с» и «по» — круглые сутки. Если «по» раньше «с», время переходит через полночь
        и относится к дню, в который началось.
      </p>
      <div className={styles.row}>
        <span className={styles.label}>Часовой пояс</span>
        {/* The hours are read at this time, whatever the clock of the device shows */}
        <span>{zoneClock ? `${form.timezone}, сейчас ${zoneClock}` : form.timezone}</span>
      </div>
      {form.timezone !== browserTimezone && (
        <Button
          className={buildClassName(styles.button, styles.tallButton)}
          color="translucent-primary"
          size="smaller"
          onClick={handleTimezoneClick}
        >
          {`Подставить пояс этого устройства: ${browserTimezone}`}
        </Button>
      )}
      {Boolean(clockWarning) && <p className={styles.warning}>{clockWarning}</p>}
      {Boolean(warning) && <p className={styles.warning}>{warning}</p>}
      {Boolean(formError || saveError) && <p className={styles.error}>{formError || saveError}</p>}
      <Button
        className={styles.button}
        color={isSavedShown ? 'green' : 'primary'}
        iconName={isSavedShown ? 'check' : undefined}
        isLoading={isSaving}
        disabled={!isSavedShown && (!isChanged || Boolean(formError) || isSaving)}
        // Not a greyed button: it is the message, and has to be read
        nonInteractive={isSavedShown}
        onClick={handleSave}
      >
        {isSavedShown ? SAVED_LABEL : SAVE_LABEL}
      </Button>
    </div>
  );
};

export default memo(ScheduleSection);
