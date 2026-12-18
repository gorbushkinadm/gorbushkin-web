import { GB_WEEKDAYS, type GbSchedule, type GbTimeRange } from './types';

// Whether the seller's hours of the answers are open at a moment. The server decides it for every answer
// and tells the client only when a claim comes back empty, which may be hours after the hours have opened
// or closed. What stays on the screen all day counts the hours itself, by the rules of `scheduleAllows`
// in `notification_api/client_logic.go`.

// The hours of every seller are read by the clock of Moscow, on the server and here. A seller could once
// pick a zone, and only the one of his device: a laptop set to a zone it is not in put the hours ten
// hours away from what he meant, and nothing on the page said so.
export const SCHEDULE_TIMEZONE = 'Europe/Moscow';

const MINUTES_IN_HOUR = 60;
// `Intl` names the days in English, the settings by their first three letters
const WEEKDAY_LENGTH = 3;

// `date` is in milliseconds. A timezone the browser does not know leaves the question to the server.
export function getIsScheduleOpen(schedule: GbSchedule, timeZone: string, date: number) {
  const now = readClock(date, timeZone);
  if (!now) return true;

  if (schedule.mode !== 'days') {
    const { from, to } = readRange(schedule.week);
    if (from === to) return true;

    return from < to ? now.minute >= from && now.minute < to : now.minute >= from || now.minute < to;
  }

  const today = schedule.days[now.weekday];
  if (today.enabled) {
    const { from, to } = readRange(today);
    if (from === to || (from < to && now.minute >= from && now.minute < to) || (from > to && now.minute >= from)) {
      return true;
    }
  }

  // Hours that run past midnight belong to the day they start on
  const yesterdayIndex = (GB_WEEKDAYS.indexOf(now.weekday) + GB_WEEKDAYS.length - 1) % GB_WEEKDAYS.length;
  const yesterday = schedule.days[GB_WEEKDAYS[yesterdayIndex]];
  if (!yesterday.enabled) return false;

  const { from, to } = readRange(yesterday);

  return from > to && now.minute < to;
}

function readClock(date: number, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || '';
    const weekday = GB_WEEKDAYS.find((day) => day === get('weekday').slice(0, WEEKDAY_LENGTH).toLowerCase());
    if (!weekday) return undefined;

    return { weekday, minute: Number(get('hour')) * MINUTES_IN_HOUR + Number(get('minute')) };
  } catch {
    return undefined;
  }
}

function readRange({ from, to }: GbTimeRange) {
  return { from: readMinute(from), to: readMinute(to) };
}

// The settings hold times as "HH:MM", checked when they are read from the server
function readMinute(time: string) {
  const [hours, minutes] = time.split(':');

  return Number(hours) * MINUTES_IN_HOUR + Number(minutes);
}
