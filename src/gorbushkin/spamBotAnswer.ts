// What @SpamBot of Telegram says about the account, read out of its answer.
//
// The bot answers in the language of the seller's Telegram, and nothing in its message is meant for a
// program. Its words change with the language and may change with time. What stays is the moment the
// limit ends: in the answers seen so far, in English and in Russian alike, "29 Dec 2025, 15:43 UTC". So
// the answer is searched for a date with a time and not for words, and for more shapes of them than the
// bot has used yet: the month by its name in other languages or in figures, the year first, a clock of
// twelve hours, a zone that is not UTC, no zone at all. An answer with a moment that is still ahead is a
// limit until then. Any other answer names no end: there is no limit, or the bot did not say how long it
// lasts.

export type SpamBotVerdict = {
  status: 'limited';
  // The end of the limit, in milliseconds
  limitedUntil: number;
} | {
  // The bot named no end that is still ahead
  status: 'open';
};

type DateParts = {
  year: number;
  // From 0, or nothing when the name of the month was not understood
  month?: number;
  day: number;
};

type TimeParts = {
  hours: number;
  minutes: number;
  // The bot said by which clock the time is. Where it does not, the time is taken as UTC.
  hasZone: boolean;
  // How far that clock is ahead of UTC
  offsetMinutes: number;
};

const MINUTE_MS = 60000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MONTH_COUNT = 12;
const HALF_DAY_HOURS = 12;
// No clock of the world is further from UTC
const MAX_OFFSET_HOURS = 14;
// How far before a time the date it belongs to is looked for
const DATE_REACH = 48;
// A time of the day and what may follow it: seconds, which are not read, "am" or "pm", and the zone with
// how far it is from UTC, as in "UTC+3"
const TIME_PATTERN = new RegExp(
  '(?<![\\d:.])(\\d{1,2})([:.])(\\d{2})(?::\\d{2})?(?![\\d:])'
  + '(?:\\s*([ap])\\.?\\s?m\\.?(?!\\p{L}))?'
  + '(?:\\s*\\(?(UTC|GMT)(?:([+\\-\u2212])(\\d{1,2})(?::?(\\d{2}))?(?!\\d))?)?',
  'giu',
);
// The year first, as "2026-12-22" and as the languages that count this way write it, and the year last
const YEAR_FIRST_PATTERN = /(?<!\d)(\d{4})\D{1,3}(\d{1,2})\D{1,3}(\d{1,2})\D{0,6}$/;
const YEAR_LAST_PATTERN = /(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{4})\D{0,6}$/;
const YEAR_PATTERN = /(?<!\d)(20\d{2})(?!\d)/g;
const DAY_PATTERN = /(?<!\d)(\d{1,2})(?!\d)/g;
const WORD_PATTERN = /\p{L}+/gu;

// The beginnings of the names of the months, as far as they are needed to tell one from another. The same
// three letters mean the same month in every language listed, but for those given in full.
const MONTH_PREFIXES: [string, number][] = [
  // en, de, nl, id, pt
  ['jan', 0], ['feb', 1], ['mar', 2], ['apr', 3], ['may', 4], ['jun', 5], ['jul', 6], ['aug', 7], ['sep', 8],
  ['oct', 9], ['nov', 10], ['dec', 11],
  ['mär', 2], ['mrt', 2], ['mai', 4], ['mei', 4], ['okt', 9], ['dez', 11], ['des', 11], ['agu', 7],
  // es, pt, it, fr
  ['ene', 0], ['gen', 0], ['fev', 1], ['fév', 1], ['abr', 3], ['avr', 3], ['mag', 4], ['giu', 5], ['juin', 5],
  ['lug', 6], ['juil', 6], ['ago', 7], ['aoû', 7], ['aou', 7], ['set', 8], ['out', 9], ['ott', 9], ['dic', 11],
  ['déc', 11],
  // ru
  ['янв', 0], ['фев', 1], ['мар', 2], ['апр', 3], ['мая', 4], ['май', 4], ['июн', 5], ['июл', 6], ['авг', 7],
  ['сен', 8], ['окт', 9], ['ноя', 10], ['дек', 11],
  // uk
  ['січ', 0], ['лют', 1], ['бер', 2], ['кві', 3], ['тра', 4], ['чер', 5], ['лип', 6], ['сер', 7], ['вер', 8],
  ['жов', 9], ['лис', 10], ['гру', 11],
  // tr
  ['oca', 0], ['şub', 1], ['nis', 3], ['haz', 5], ['tem', 6], ['ağu', 7], ['eyl', 8], ['eki', 9], ['kas', 10],
  ['ara', 11],
  // uz
  ['yan', 0], ['iyn', 5], ['iyl', 6], ['avg', 7], ['sen', 8], ['noy', 10], ['dek', 11],
];

export function parseSpamBotAnswer(text: string, now: number): SpamBotVerdict {
  let limitedUntil: number | undefined;

  for (const match of text.matchAll(TIME_PATTERN)) {
    const time = readTime(match);
    const date = time && findDate(text.slice(Math.max(match.index - DATE_REACH, 0), match.index));
    if (!time || !date) continue;
    // Figures with a colon are taken for the end of a limit when the bot names the zone, as it always
    // has, or else when the date before them leaves no doubt. A month that is only guessed is not that.
    if (!time.hasZone && date.month === undefined) continue;

    const local = buildMoment(date, time.hours, time.minutes, now);
    if (local === undefined) continue;

    const moment = local - time.offsetMinutes * MINUTE_MS;
    // The bot names the end twice. Should it ever name two, the answers wait for the later one.
    if (moment > now && (limitedUntil === undefined || moment > limitedUntil)) limitedUntil = moment;
  }

  return limitedUntil === undefined ? { status: 'open' } : { status: 'limited', limitedUntil };
}

function readTime(match: RegExpMatchArray): TimeParts | undefined {
  const [, hoursText, separator, minutesText, half, zone, sign, offsetHoursText, offsetMinutesText] = match;
  // "22.12" is a time only when a zone follows it. Without one it is the beginning of a date in figures.
  if (separator === '.' && !zone) return undefined;

  let hours = Number(hoursText);
  const minutes = Number(minutesText);
  if (hours > 23 || minutes > 59) return undefined;
  // The clock of twelve hours: 12 am is midnight and 12 pm is noon
  if (half && hours >= 1 && hours <= HALF_DAY_HOURS) {
    hours = (hours % HALF_DAY_HOURS) + (half.toLowerCase() === 'p' ? HALF_DAY_HOURS : 0);
  }

  let offsetMinutes = 0;
  if (sign) {
    const offsetHours = Number(offsetHoursText);
    const offsetRest = Number(offsetMinutesText || 0);
    if (offsetHours > MAX_OFFSET_HOURS || offsetRest > 59) return undefined;

    offsetMinutes = (sign === '+' ? 1 : -1) * (offsetHours * 60 + offsetRest);
  }

  return {
    hours, minutes, hasZone: Boolean(zone), offsetMinutes,
  };
}

// The date written right before a time: in figures, or with the month by its name
function findDate(before: string): DateParts | undefined {
  const yearFirst = YEAR_FIRST_PATTERN.exec(before);
  if (yearFirst) return { year: Number(yearFirst[1]), month: Number(yearFirst[2]) - 1, day: Number(yearFirst[3]) };

  const yearLast = YEAR_LAST_PATTERN.exec(before);
  if (yearLast) return { year: Number(yearLast[3]), month: Number(yearLast[2]) - 1, day: Number(yearLast[1]) };

  const year = [...before.matchAll(YEAR_PATTERN)].pop();
  if (!year) return undefined;

  const dated = before.slice(0, year.index);
  const day = [...dated.matchAll(DAY_PATTERN)].pop();
  if (!day || Number(day[1]) < 1 || Number(day[1]) > 31) return undefined;

  // The month is named between the day and the year, or else right before the day. No other word of the
  // sentence is tried: "may" and "set" are months only where a month is expected.
  const inner = findWords(dated.slice(day.index + day[0].length));
  const month = inner.length
    ? inner.map(findMonth).find((found) => found !== undefined)
    : findMonth(findWords(dated.slice(0, day.index)).pop() || '');

  return { year: Number(year[1]), month, day: Number(day[1]) };
}

function findWords(text: string) {
  return [...text.matchAll(WORD_PATTERN)].map(([word]) => word);
}

function findMonth(word: string) {
  const lowered = word.toLowerCase();

  return MONTH_PREFIXES.find(([prefix]) => lowered.startsWith(prefix))?.[1];
}

function buildMoment({ year, month, day }: DateParts, hours: number, minutes: number, now: number) {
  if (month !== undefined) return buildUtc(year, month, day, hours, minutes);

  // A month in a language that is not listed. The end of a limit is ahead and not far, so it is the
  // first month in which such a day of such a year is not over yet. A time earlier today is one that has
  // passed, and not the same day a month later.
  for (let index = 0; index < MONTH_COUNT; index++) {
    const moment = buildUtc(year, index, day, hours, minutes);
    if (moment !== undefined && moment > now - DAY_MS) return moment;
  }

  return undefined;
}

// Nothing for a date there is no such day in, like the 31st of a month of thirty days
function buildUtc(year: number, month: number, day: number, hours: number, minutes: number) {
  if (month < 0 || month >= MONTH_COUNT) return undefined;

  const moment = Date.UTC(year, month, day, hours, minutes);

  return new Date(moment).getUTCDate() === day ? moment : undefined;
}
