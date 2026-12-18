import { describe, expect, test } from 'vitest';

import type { GbClientSettings } from '../types';

import {
  applyScheduleForm,
  buildScheduleForm,
  describeTimeRange,
  getIsScheduleFormChanged,
  getScheduleFormError,
  getScheduleFormWarning,
  isValidTime,
  joinTime,
  type ScheduleForm,
  splitTime,
  TIME_PART_OPTIONS,
} from './scheduleForm';

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
  ingest_enabled: false,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'week',
    week: { from: '10:00', to: '21:00' },
    days: {
      mon: DAY,
      tue: DAY,
      wed: DAY,
      thu: DAY,
      fri: { enabled: true, from: '22:00', to: '02:00' },
      sat: { enabled: false, from: '11:00', to: '18:00' },
      sun: { enabled: false, from: '00:00', to: '00:00' },
    },
  },
};

function buildForm(change?: (form: ScheduleForm) => void) {
  const form = buildScheduleForm(SETTINGS);
  change?.(form);

  return form;
}

describe('Settings and the form', () => {
  test('Fills the form from the settings', () => {
    const form = buildScheduleForm(SETTINGS);

    expect(form.mode).toBe('week');
    // The zone is not the seller's to pick, and the form holds none
    expect(form).not.toHaveProperty('timezone');
    expect(form.week).toEqual({ from: '10:00', to: '21:00' });
    expect(form.days.fri).toEqual({ isEnabled: true, from: '22:00', to: '02:00' });
    expect(form.days.sat).toEqual({ isEnabled: false, from: '11:00', to: '18:00' });
  });

  test('Gives back the same settings when nothing has been edited', () => {
    expect(applyScheduleForm(SETTINGS, buildScheduleForm(SETTINGS))).toEqual(SETTINGS);
  });

  test('Puts the edited hours into the settings and leaves the switches alone', () => {
    const form = buildForm((draft) => {
      draft.mode = 'days';
      draft.week = { from: '08:30', to: '23:15' };
      draft.days.sat = { isEnabled: true, from: '12:00', to: '16:00' };
      draft.days.mon.isEnabled = false;
    });

    const settings = applyScheduleForm(SETTINGS, form);

    expect(settings.autoreply_enabled).toBe(true);
    expect(settings.ingest_enabled).toBe(false);
    expect(settings.timezone).toBe('Europe/Moscow');
    expect(settings.schedule.mode).toBe('days');
    expect(settings.schedule.week).toEqual({ from: '08:30', to: '23:15' });
    expect(settings.schedule.days.sat).toEqual({ enabled: true, from: '12:00', to: '16:00' });
    expect(settings.schedule.days.mon).toEqual({ enabled: false, from: '09:00', to: '22:00' });
    expect(settings.schedule.days.fri).toEqual(SETTINGS.schedule.days.fri);
  });

  test('Names the zone of Moscow whatever zone the settings were kept under', () => {
    // A server that still reads the hours in the zone it is told, and a seller who once picked his own
    const kept = { ...SETTINGS, timezone: 'America/New_York' };

    expect(applyScheduleForm(kept, buildScheduleForm(kept)).timezone).toBe('Europe/Moscow');
  });

  test('Sends the saved hours for what the form holds no time for', () => {
    const form = buildForm((draft) => {
      draft.week = { from: '', to: '21:00' };
      draft.days.sat = { isEnabled: false, from: '11:00', to: '' };
    });

    const { schedule } = applyScheduleForm(SETTINGS, form);

    expect(schedule.week).toEqual(SETTINGS.schedule.week);
    expect(schedule.days.sat).toEqual(SETTINGS.schedule.days.sat);
  });

  test('Tells an edited form from an untouched one', () => {
    expect(getIsScheduleFormChanged(SETTINGS, buildForm())).toBe(false);

    const changes: ((form: ScheduleForm) => void)[] = [
      (form) => { form.mode = 'days'; },
      (form) => { form.week.to = '21:01'; },
      (form) => { form.days.sun.isEnabled = true; },
      (form) => { form.days.wed.from = ''; },
    ];
    changes.forEach((change) => {
      expect(getIsScheduleFormChanged(SETTINGS, buildForm(change))).toBe(true);
    });
  });
});

describe('Form check', () => {
  test('Lets a correct form through', () => {
    expect(getScheduleFormError(buildForm())).toBeUndefined();
    expect(getScheduleFormError({ ...buildForm(), mode: 'days' })).toBeUndefined();
  });

  test('Asks for the hours of the week in the week mode, whatever the days hold', () => {
    const withoutWeekStart = buildForm((form) => {
      form.week.from = '';
    });
    const withoutDayEnd = buildForm((form) => {
      form.days.mon.to = '';
    });

    expect(getScheduleFormError(withoutWeekStart)).toBe('Укажите время «с» и «по».');
    expect(getScheduleFormError(withoutDayEnd)).toBeUndefined();
  });

  test('Names the day that is on and has no hours, and passes a day that is off', () => {
    const form = buildForm((draft) => {
      draft.mode = 'days';
      draft.week.from = '';
      draft.days.sat.to = '';
      draft.days.thu.from = '25:00';
    });

    expect(getScheduleFormError(form)).toBe('Четверг: укажите время «с» и «по».');
  });

  test('Warns about days that are all off', () => {
    const form = buildForm((draft) => {
      draft.mode = 'days';
      Object.values(draft.days).forEach((day) => {
        day.isEnabled = false;
      });
    });

    expect(getScheduleFormWarning(form)).toBe('Ни один день не включён: автоответ не будет работать.');
    expect(getScheduleFormWarning({ ...form, mode: 'week' })).toBeUndefined();
    expect(getScheduleFormWarning({ ...buildForm(), mode: 'days' })).toBeUndefined();
  });
});

describe('Time', () => {
  test.each(['00:00', '09:05', '23:59'])('Takes %s', (value) => {
    expect(isValidTime(value)).toBe(true);
  });

  test.each(['', '9:05', '24:00', '12:60', '12:5', '12:30:00', 'ab:cd', ' 12:30'])('Refuses "%s"', (value) => {
    expect(isValidTime(value)).toBe(false);
  });

  test('A time is split into the two parts its lists show, and what is not a time into none', () => {
    expect(splitTime('09:30')).toEqual({ hours: '09', minutes: '30' });
    expect(splitTime('23:59')).toEqual({ hours: '23', minutes: '59' });
    // A copy of the settings kept by an older page may carry seconds
    expect(splitTime('09:30:00')).toEqual({ hours: '09', minutes: '30' });
    expect(splitTime('')).toEqual({ hours: '', minutes: '' });
    expect(splitTime('9:30')).toEqual({ hours: '', minutes: '' });
    expect(splitTime('24:00')).toEqual({ hours: '', minutes: '' });
  });

  test('The lists offer all 24 hours and every minute, none of them by a 12-hour clock', () => {
    expect(TIME_PART_OPTIONS.hours).toHaveLength(24);
    expect(TIME_PART_OPTIONS.hours[0]).toBe('00');
    expect(TIME_PART_OPTIONS.hours[13]).toBe('13');
    expect(TIME_PART_OPTIONS.hours[23]).toBe('23');
    expect(TIME_PART_OPTIONS.minutes).toHaveLength(60);
    expect(TIME_PART_OPTIONS.minutes[59]).toBe('59');
  });

  test('What the lists hold is joined into a time the server takes', () => {
    expect(joinTime('21', '05')).toBe('21:05');
    // The first pick in an empty field already gives a time
    expect(joinTime('21', '')).toBe('21:00');
    expect(joinTime('', '45')).toBe('00:45');
    expect(isValidTime(joinTime('00', '00'))).toBe(true);
  });

  test('Explains hours that are not a plain stretch of one day', () => {
    expect(describeTimeRange({ from: '09:00', to: '09:00' })).toBe('круглые сутки');
    expect(describeTimeRange({ from: '22:00', to: '02:00' })).toBe('до 02:00 следующего дня');
    expect(describeTimeRange({ from: '09:00', to: '22:00' })).toBeUndefined();
    expect(describeTimeRange({ from: '', to: '22:00' })).toBeUndefined();
  });
});
