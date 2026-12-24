import {
  GB_WEEKDAYS,
  type GbClientSettings,
  type GbSchedule,
  type GbSettingsField,
  type GbTimeRange,
  type GbWeekday,
} from '../types';

import { SCHEDULE_TIMEZONE } from '../schedule';

// What a save of this form changes of the seller's settings: the hours, and the zone they are read in.
// The switches are not the form's to touch, though it sends them with the rest (`applyScheduleForm`).
export const SCHEDULE_FIELDS: GbSettingsField[] = ['schedule', 'timezone'];

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_LENGTH = 5;
const HOUR_COUNT = 24;
const MINUTE_COUNT = 60;

function buildTimeParts(count: number) {
  return Array.from({ length: count }, (_, index) => String(index).padStart(2, '0'));
}

// What the two lists of a time offer: every hour of the 24 and every minute
export const TIME_PART_OPTIONS = {
  hours: buildTimeParts(HOUR_COUNT),
  minutes: buildTimeParts(MINUTE_COUNT),
};

export type TimeRangeFields = {
  from: string;
  to: string;
};

export type DayFields = TimeRangeFields & {
  isEnabled: boolean;
};

// The hours as the form holds them: whatever the inputs give, a time or not yet
export type ScheduleForm = {
  mode: GbSchedule['mode'];
  week: TimeRangeFields;
  days: Record<GbWeekday, DayFields>;
};

export const WEEKDAY_LABELS: Record<GbWeekday, string> = {
  mon: 'Понедельник',
  tue: 'Вторник',
  wed: 'Среда',
  thu: 'Четверг',
  fri: 'Пятница',
  sat: 'Суббота',
  sun: 'Воскресенье',
};

export function buildScheduleForm({ schedule }: GbClientSettings): ScheduleForm {
  const { mode, week, days } = schedule;
  const buildDay = (weekday: GbWeekday): DayFields => ({
    isEnabled: days[weekday].enabled,
    from: days[weekday].from,
    to: days[weekday].to,
  });

  return {
    mode,
    week: { from: week.from, to: week.to },
    days: {
      mon: buildDay('mon'),
      tue: buildDay('tue'),
      wed: buildDay('wed'),
      thu: buildDay('thu'),
      fri: buildDay('fri'),
      sat: buildDay('sat'),
      sun: buildDay('sun'),
    },
  };
}

// The switches stay as the server has them: the form edits the hours only. The zone is not the seller's
// to pick: the hours of everybody are read by the clock of Moscow, and the settings say so to a server
// that still reads them in the zone it is told.
// The server keeps both the hours of the week and the hours of the days whatever the mode is, so the part
// the form does not show, or a day that is off, goes back as it was when the form holds no time for it.
export function applyScheduleForm(settings: GbClientSettings, form: ScheduleForm): GbClientSettings {
  const { week, days } = settings.schedule;
  const buildDay = (weekday: GbWeekday) => ({
    enabled: form.days[weekday].isEnabled,
    ...pickTimeRange(form.days[weekday], days[weekday]),
  });

  return {
    ...settings,
    timezone: SCHEDULE_TIMEZONE,
    schedule: {
      mode: form.mode,
      week: pickTimeRange(form.week, week),
      days: {
        mon: buildDay('mon'),
        tue: buildDay('tue'),
        wed: buildDay('wed'),
        thu: buildDay('thu'),
        fri: buildDay('fri'),
        sat: buildDay('sat'),
        sun: buildDay('sun'),
      },
    },
  };
}

// What stops the form from being saved, in the seller's words. Only what the seller sees and has turned on
// is checked: the rest is saved as it was.
export function getScheduleFormError(form: ScheduleForm) {
  if (form.mode === 'week') {
    return isValidTimeRange(form.week) ? undefined : 'Укажите время «с» и «по».';
  }

  const brokenDay = GB_WEEKDAYS.find((weekday) => (
    form.days[weekday].isEnabled && !isValidTimeRange(form.days[weekday])
  ));

  return brokenDay ? `${WEEKDAY_LABELS[brokenDay]}: укажите время «с» и «по».` : undefined;
}

// A schedule that is correct and still lets no answer out
export function getScheduleFormWarning(form: ScheduleForm) {
  if (form.mode !== 'days' || GB_WEEKDAYS.some((weekday) => form.days[weekday].isEnabled)) return undefined;

  return 'Ни один день не включён: автоответ не будет работать.';
}

export function getIsScheduleFormChanged(settings: GbClientSettings, form: ScheduleForm) {
  const saved = buildScheduleForm(settings);

  return form.mode !== saved.mode
    || !isSameTimeRange(form.week, saved.week)
    || GB_WEEKDAYS.some((weekday) => (
      form.days[weekday].isEnabled !== saved.days[weekday].isEnabled
      || !isSameTimeRange(form.days[weekday], saved.days[weekday])
    ));
}

// How the server reads hours that are not a plain stretch of one day
export function describeTimeRange({ from, to }: TimeRangeFields) {
  if (!isValidTime(from) || !isValidTime(to)) return undefined;
  if (from === to) return 'круглые сутки';
  // Times of one format compare as strings
  if (to < from) return `до ${to} следующего дня`;

  return undefined;
}

export function isValidTime(value: string) {
  return TIME_RE.test(value);
}

// The hours and the minutes of a time, each as the two digits its list shows. Empty for what is not a time:
// the lists then show that nothing is picked.
export function splitTime(value: string) {
  const time = value.slice(0, TIME_LENGTH);
  if (!isValidTime(time)) return { hours: '', minutes: '' };

  const [hours, minutes] = time.split(':');

  return { hours, minutes };
}

// A time out of what the two lists hold. The list that was not touched yet counts as its first line, so
// that the first pick already gives a time.
export function joinTime(hours: string, minutes: string) {
  return `${hours || TIME_PART_OPTIONS.hours[0]}:${minutes || TIME_PART_OPTIONS.minutes[0]}`;
}

function isValidTimeRange({ from, to }: TimeRangeFields) {
  return isValidTime(from) && isValidTime(to);
}

function isSameTimeRange(a: TimeRangeFields, b: TimeRangeFields) {
  return a.from === b.from && a.to === b.to;
}

function pickTimeRange(fields: TimeRangeFields, saved: GbTimeRange): GbTimeRange {
  return isValidTimeRange(fields) ? { from: fields.from, to: fields.to } : { from: saved.from, to: saved.to };
}
