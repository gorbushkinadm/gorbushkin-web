import { describe, expect, test } from 'vitest';

import type { GbDaySchedule, GbSchedule } from './types';

import { getIsScheduleOpen } from './schedule';

const MOSCOW = 'Europe/Moscow';
const MOSCOW_OFFSET_HOURS = 3;
const DAY: GbDaySchedule = { enabled: true, from: '09:00', to: '18:00' };
const DAY_OFF: GbDaySchedule = { ...DAY, enabled: false };

// 7 December 2026 is a Monday. The time is the clock of Moscow, which keeps one offset all year.
function atMoscow(dayOfDecember: number, time: string) {
  const [hours, minutes] = time.split(':').map(Number);

  return Date.UTC(2026, 11, dayOfDecember, hours - MOSCOW_OFFSET_HOURS, minutes);
}

function buildWeek(from: string, to: string): GbSchedule {
  return {
    mode: 'week',
    week: { from, to },
    days: {
      mon: DAY_OFF, tue: DAY_OFF, wed: DAY_OFF, thu: DAY_OFF, fri: DAY_OFF, sat: DAY_OFF, sun: DAY_OFF,
    },
  };
}

function buildDays(days: Partial<GbSchedule['days']>): GbSchedule {
  return {
    mode: 'days',
    week: { from: '00:00', to: '00:00' },
    days: {
      mon: DAY_OFF, tue: DAY_OFF, wed: DAY_OFF, thu: DAY_OFF, fri: DAY_OFF, sat: DAY_OFF, sun: DAY_OFF, ...days,
    },
  };
}

describe('Hours that are the same all week', () => {
  test.each([
    ['inside the hours', '09:00', '22:00', '12:00', true],
    ['at their first minute', '09:00', '22:00', '09:00', true],
    ['a minute before them', '09:00', '22:00', '08:59', false],
    ['at their end', '09:00', '22:00', '22:00', false],
    ['at any time when the ends are equal', '00:00', '00:00', '03:17', true],
    ['in the evening of hours that run past midnight', '22:00', '02:00', '23:30', true],
    ['in the night of hours that run past midnight', '22:00', '02:00', '01:59', true],
    ['at the end of hours that run past midnight', '22:00', '02:00', '02:00', false],
    ['in the day of hours that run past midnight', '22:00', '02:00', '12:00', false],
  ])('Are told %s', (_, from, to, time, expected) => {
    expect(getIsScheduleOpen(buildWeek(from, to), MOSCOW, atMoscow(7, time))).toBe(expected);
  });

  test('Take no notice of the days, which belong to the other mode', () => {
    // Every day is switched off there
    expect(getIsScheduleOpen(buildWeek('09:00', '22:00'), MOSCOW, atMoscow(8, '12:00'))).toBe(true);
  });

  test('Are counted on the clock of the seller, wherever the browser is', () => {
    const schedule = buildWeek('09:00', '22:00');
    // Half past eight in Moscow is half past ten in Tashkent
    const date = Date.UTC(2026, 11, 7, 5, 30);

    expect(getIsScheduleOpen(schedule, MOSCOW, date)).toBe(false);
    expect(getIsScheduleOpen(schedule, 'Asia/Tashkent', date)).toBe(true);
  });
});

describe('Hours of every day of the week', () => {
  const schedule = buildDays({
    mon: DAY,
    thu: DAY,
    fri: { enabled: true, from: '22:00', to: '02:00' },
    sun: { enabled: true, from: '22:00', to: '03:00' },
  });

  test.each([
    ['inside the hours of a day', 7, '10:00', true],
    ['at the end of the hours of a day', 7, '18:00', false],
    ['on a day that is switched off', 8, '10:00', false],
    ['in the evening the hours start on', 11, '23:00', true],
    ['before the hours of that evening, in the night that belongs to the day before', 11, '01:00', false],
    ['after midnight, on a day that is itself switched off', 12, '01:00', true],
    ['at the end of the hours that came over midnight', 12, '02:00', false],
    ['in the evening of the day the hours came over to', 12, '23:00', false],
    ['on Monday night, in the hours that Sunday started', 14, '01:00', true],
    ['on Monday night, after those hours and before the ones of Monday', 14, '04:00', false],
  ])('Are told %s', (_, dayOfDecember, time, expected) => {
    expect(getIsScheduleOpen(schedule, MOSCOW, atMoscow(dayOfDecember, time))).toBe(expected);
  });

  test('Are the whole day for a day whose ends are equal', () => {
    const wholeDay = buildDays({ tue: { enabled: true, from: '10:00', to: '10:00' } });

    expect(getIsScheduleOpen(wholeDay, MOSCOW, atMoscow(8, '03:00'))).toBe(true);
    // And not a minute of the next day
    expect(getIsScheduleOpen(wholeDay, MOSCOW, atMoscow(9, '03:00'))).toBe(false);
  });
});

describe('Timezone the browser does not know', () => {
  test('Leaves the question to the server', () => {
    expect(getIsScheduleOpen(buildWeek('09:00', '10:00'), 'Mars/Olympus', atMoscow(7, '23:00'))).toBe(true);
  });
});
