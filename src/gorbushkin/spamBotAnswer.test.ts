import { describe, expect, test } from 'vitest';

import { parseSpamBotAnswer } from './spamBotAnswer';

const NOW = Date.UTC(2026, 11, 21, 16, 0);
const HOUR_MS = 3600000;

function limitedUntil(text: string, now = NOW) {
  const verdict = parseSpamBotAnswer(text, now);

  return verdict.status === 'limited' ? new Date(verdict.limitedUntil).toISOString() : verdict.status;
}

// What the bot has really answered, word for word but for the name it greets by
const REAL_ANSWERS = {
  englishLimited: 'I’m afraid some Telegram users found your messages annoying and forwarded them to our team of '
    + 'moderators for inspection. The moderators have confirmed the report and your account is now limited until '
    + '29 Dec 2025, 15:43 UTC.\n\nWhile the account is limited, you will not be able to do certain things on '
    + 'Telegram, like writing to strangers who haven’t contacted you first or adding them to groups and channels.'
    + '\n\nYour account will be automatically released on 29 Dec 2025, 15:43 UTC. Please note that if you repeat '
    + 'what got you limited and users report you again, the limitations will last longer next time. Subscribers '
    + 'of Telegram Premium have reduced times for initial limitations.',
  russianLimited: 'К сожалению, кто-то из пользователей Telegram посчитал Ваши сообщения нежелательными и переслал '
    + 'их на проверку команде модераторов. Модераторы подтвердили, что жалоба была обоснованной.\n\nВаш аккаунт '
    + 'временно ограничен: Вы не можете писать тем, кто не сохранил Ваш номер в список контактов, а также '
    + 'приглашать таких пользователей в группы или каналы. Если незнакомый пользователь напишет Вам первым, Вы '
    + 'сможете ему ответить.\n\nОграничения будут автоматически сняты 20 Feb 2024, 13:27 UTC (по московскому '
    + 'времени — на три часа позже). Обратите внимание, что если пользователи будут жаловаться на новые '
    + 'нежелательные сообщения от Вас, в следующий раз аккаунт будет ограничен на больший срок. Ограничения, '
    + 'наложенные впервые, снимаются быстрее при наличии действующей подписки Telegram Premium.',
  englishLimitedByName: 'Dear Ivan,\nI’m afraid some Telegram users found your messages annoying and forwarded '
    + 'them to our team of moderators for inspection. The moderators have confirmed the report and your account is '
    + 'now limited until 17 Jan 2026, 11:42 UTC.\n\nWhile the account is limited, you will not be able to do '
    + 'certain things on Telegram, like writing to strangers who haven’t contacted you first or adding them to '
    + 'groups and channels.\n\nYour account will be automatically released on 17 Jan 2026, 11:42 UTC. Please '
    + 'note, that if you keep doing what got you limited and users report you again, the limitations will last '
    + 'longer next time.',
  englishFree: 'Good news, no limits are currently applied to your account. You’re free as a bird!',
  russianFree: 'Ваш аккаунт свободен от каких-либо ограничений.',
};

describe('gorbushkin/spamBotAnswer', () => {
  test.each([
    ['in English', REAL_ANSWERS.englishLimited, Date.UTC(2025, 11, 22, 15, 43), '2025-12-29T15:43:00.000Z'],
    ['in Russian', REAL_ANSWERS.russianLimited, Date.UTC(2024, 1, 13, 13, 27), '2024-02-20T13:27:00.000Z'],
    ['with a greeting', REAL_ANSWERS.englishLimitedByName, Date.UTC(2026, 0, 10, 11, 42), '2026-01-17T11:42:00.000Z'],
  ])('Reads the end of the limit out of a real answer of the bot %s', (_name, text, now, expected) => {
    expect(limitedUntil(text, now)).toBe(expected);
    // A minute before the end it is still ahead, and at the end it is over
    expect(limitedUntil(text, Date.parse(expected) - 60000)).toBe(expected);
    expect(limitedUntil(text, Date.parse(expected))).toBe('open');
    expect(limitedUntil(text)).toBe('open');
  });

  test.each([
    ['in English', REAL_ANSWERS.englishFree],
    ['in Russian', REAL_ANSWERS.russianFree],
  ])('Finds no limit in a real answer of the bot about an account that is free, %s', (_name, text) => {
    expect(limitedUntil(text)).toBe('open');
  });

  test('Reads the end of the limit out of an answer in English', () => {
    const text = 'I’m afraid some Telegram users found your messages annoying and forwarded them to our team of '
      + 'moderators for inspection. The moderators have confirmed the report and your account is now limited '
      + 'until 22 Dec 2026, 21:16 UTC.\n\nWhile the account is limited, you will not be able to do certain '
      + 'things on Telegram.\n\nYour account will be automatically released on 22 Dec 2026, 21:16 UTC. Please '
      + 'note that if you repeat what got you limited, the limitations will last longer next time.';

    expect(limitedUntil(text)).toBe('2026-12-22T21:16:00.000Z');
  });

  test('An answer that names no moment names no end', () => {
    expect(limitedUntil('Good news, no limits are currently applied to your account. You’re free as a bird!'))
      .toBe('open');
    expect(limitedUntil('Ваш аккаунт ограничен. Мы не можем снять ограничение.')).toBe('open');
    expect(limitedUntil('')).toBe('open');
  });

  test.each([
    ['Russian, short month', 'Ваш аккаунт ограничен до 22 дек. 2026 г., 21:16 UTC.', '2026-12-22T21:16:00.000Z'],
    ['Russian, full month', 'Ограничения будут сняты 3 января 2027 г. в 08:05 UTC.', '2027-01-03T08:05:00.000Z'],
    ['Ukrainian', 'Обмеження діють до 22 груд. 2026 р., 21:16 UTC.', '2026-12-22T21:16:00.000Z'],
    ['Spanish', 'Tu cuenta está limitada hasta el 5 ene 2027, 09:30 UTC.', '2027-01-05T09:30:00.000Z'],
    ['German', 'Dein Konto ist bis zum 22. Dez. 2026, 21:16 UTC eingeschränkt.', '2026-12-22T21:16:00.000Z'],
    ['French', 'Votre compte est limité jusqu’au 14 juil. 2027, 07:00 UTC.', '2027-07-14T07:00:00.000Z'],
    ['Turkish', 'Hesabınız 22 Ara 2026, 21:16 UTC tarihine kadar kısıtlandı.', '2026-12-22T21:16:00.000Z'],
    ['the month before the day', 'Your account is limited until Dec 22, 2026, 21:16 UTC.', '2026-12-22T21:16:00.000Z'],
    ['figures with dots', 'Ограничение до 22.12.2026 21:16 UTC.', '2026-12-22T21:16:00.000Z'],
    ['figures with dashes', 'Limited until 2026-12-22 21:16 UTC.', '2026-12-22T21:16:00.000Z'],
    ['the year first', 'アカウントは 2026年12月22日 21:16 UTC まで制限されています。', '2026-12-22T21:16:00.000Z'],
    ['words around the month', 'Limitada hasta el 5 de enero de 2027, 09:30 UTC.', '2027-01-05T09:30:00.000Z'],
    ['GMT for UTC', 'Limited until 22 Dec 2026, 21:16 GMT.', '2026-12-22T21:16:00.000Z'],
    ['seconds in the time', 'Limited until 22 Dec 2026, 21:16:40 UTC.', '2026-12-22T21:16:00.000Z'],
  ])('Reads the end in another shape: %s', (_name, text, expected) => {
    expect(limitedUntil(text)).toBe(expected);
  });

  test.each([
    ['no zone', 'Limited until 22 Dec 2026, 21:16.', '2026-12-22T21:16:00.000Z'],
    ['no zone, the month in Russian', 'Ограничения снимут 22 декабря 2026 г. в 21:16.', '2026-12-22T21:16:00.000Z'],
    ['no zone, figures', 'Ограничение до 22.12.2026 21:16', '2026-12-22T21:16:00.000Z'],
    ['no zone, the year first', 'Limited until 2026-12-22 21:16', '2026-12-22T21:16:00.000Z'],
    ['the zone apart from the time', 'Ограничение до 22 Dec 2026, 21:16 по UTC.', '2026-12-22T21:16:00.000Z'],
    ['the zone in brackets', 'Limited until 22 Dec 2026, 21:16 (UTC).', '2026-12-22T21:16:00.000Z'],
    ['a dot in the time', 'Rajoitettu 22 Dec 2026, 21.16 UTC asti.', '2026-12-22T21:16:00.000Z'],
  ])('Reads the end should the bot write it another way: %s', (_name, text, expected) => {
    expect(limitedUntil(text)).toBe(expected);
  });

  test.each([
    ['ahead of UTC', '22 Dec 2026, 21:16 UTC+3', '2026-12-22T18:16:00.000Z'],
    ['ahead, with minutes', '22 Dec 2026, 21:16 GMT+03:00', '2026-12-22T18:16:00.000Z'],
    ['ahead, in four figures', '22 Dec 2026, 21:16 UTC+0530', '2026-12-22T15:46:00.000Z'],
    ['ahead, in three figures', '22 Dec 2026, 21:16 UTC+530', '2026-12-22T15:46:00.000Z'],
    ['behind UTC', '22 Dec 2026, 21:16 UTC-5', '2026-12-23T02:16:00.000Z'],
    ['behind, with the sign of a minus', '22 Dec 2026, 21:16 UTC\u22125', '2026-12-23T02:16:00.000Z'],
    ['UTC itself', '22 Dec 2026, 21:16 UTC+0', '2026-12-22T21:16:00.000Z'],
    // A dash after the zone is a dash of the sentence
    ['no clock: a dash', '22 Dec 2026, 21:16 UTC - 3 days from now', '2026-12-22T21:16:00.000Z'],
  ])('Counts the time by the clock the bot names: %s', (_name, text, expected) => {
    expect(limitedUntil(`Limited until ${text}.`)).toBe(expected);
  });

  test.each([
    ['the evening', '9:16 PM UTC', '2026-12-22T21:16:00.000Z'],
    ['the morning', '9:16 AM UTC', '2026-12-22T09:16:00.000Z'],
    ['with dots', '9:16 p.m. UTC', '2026-12-22T21:16:00.000Z'],
    ['with a space, no zone', '9:16 p. m.', '2026-12-22T21:16:00.000Z'],
    ['midnight', '12:05 am UTC', '2026-12-22T00:05:00.000Z'],
    ['noon', '12:05 pm UTC', '2026-12-22T12:05:00.000Z'],
    // Such hours are of a clock of twenty-four already
    ['hours past twelve with pm', '21:16 PM UTC', '2026-12-22T21:16:00.000Z'],
    ['hours past twelve with am', '21:16 AM UTC', '2026-12-22T21:16:00.000Z'],
    ['a word that only begins so', '9:16 pmk UTC', '2026-12-22T09:16:00.000Z'],
  ])('Reads a clock of twelve hours: %s', (_name, time, expected) => {
    expect(limitedUntil(`Limited until 22 Dec 2026, ${time}`)).toBe(expected);
  });

  test('Without a zone takes a time for the end only next to a date that leaves no doubt', () => {
    // The month is not understood, and it is not guessed for a time that names no zone
    expect(limitedUntil('Hesap 22 Xyz 2026, 21:16 kadar')).toBe('open');
    expect(limitedUntil('Hesap 22 Xyz 2026, 21:16 UTC kadar')).toBe('2026-12-22T21:16:00.000Z');
    // A dot stands in a time only before a zone
    expect(limitedUntil('Limited until 22 Dec 2026, 21.16')).toBe('open');
    // A date in figures is no time, and a time with no date before it is no end
    expect(limitedUntil('Ограничение до 22.12.2026.')).toBe('open');
    expect(limitedUntil('You wrote to 40 people between 21:16 and 23:50 on 22 Dec 2026.')).toBe('open');
  });

  test('Takes no clock that the world does not have', () => {
    expect(limitedUntil('Limited until 22 Dec 2026, 21:16 UTC+15.')).toBe('open');
    expect(limitedUntil('Limited until 22 Dec 2026, 21:16 UTC+03:75.')).toBe('open');
    expect(limitedUntil('Limited until 22 Dec 2026, 21:16 UTC+14.')).toBe('2026-12-22T07:16:00.000Z');
  });

  test('Tells a month it has no name for by the nearest day that is not over', () => {
    // No list has the word, and the 22nd of December is the first such day ahead
    expect(limitedUntil('Hesap 22 Xyz 2026, 21:16 UTC kadar')).toBe('2026-12-22T21:16:00.000Z');
    // The 5th of this month has passed, so it is the 5th of the next one, which is next year's
    expect(limitedUntil('Hesap 5 Xyz 2027, 09:30 UTC kadar')).toBe('2027-01-05T09:30:00.000Z');
    // There is no 31st in a month that would be nearer
    expect(limitedUntil('Hesap 31 Xyz 2027, 09:30 UTC kadar')).toBe('2027-01-31T09:30:00.000Z');
    // A year that has ended has no day ahead
    expect(limitedUntil('Hesap 5 Xyz 2025, 09:30 UTC kadar')).toBe('open');
    // A time earlier today has passed: it is not taken for the same day of the next month
    expect(limitedUntil('Hesap 21 Xyz 2026, 15:00 UTC kadar', Date.UTC(2026, 10, 21, 16, 0))).toBe('open');
    expect(limitedUntil('Hesap 21 Xyz 2026, 17:00 UTC kadar', Date.UTC(2026, 10, 21, 16, 0)))
      .toBe('2026-11-21T17:00:00.000Z');
  });

  test('Takes for the month only the word that stands where a month does', () => {
    // "may" and "set" are words of the sentence here, and the month is one no list has
    expect(limitedUntil('You may be limited until 22 Xyz 2026, 21:16 UTC.')).toBe('2026-12-22T21:16:00.000Z');
    expect(limitedUntil('Limits are set until 22 Xyz 2026, 21:16 UTC.')).toBe('2026-12-22T21:16:00.000Z');
    expect(limitedUntil('In March it ends: 22 Dec 2026, 21:16 UTC.')).toBe('2026-12-22T21:16:00.000Z');
    // The same with the month before the day: only the word next to the day is tried
    expect(limitedUntil('You may be limited until Xyz 22, 2026, 21:16 UTC.')).toBe('2026-12-22T21:16:00.000Z');
    expect(limitedUntil('In March it ends: Dec 22, 2026, 21:16 UTC.')).toBe('2026-12-22T21:16:00.000Z');
  });

  test('A moment that has passed is no limit', () => {
    expect(limitedUntil('Your account was limited until 20 Dec 2026, 21:16 UTC.')).toBe('open');
    expect(limitedUntil('Limited until 21 Dec 2026, 16:00 UTC.')).toBe('open');
    expect(limitedUntil('Limited until 21 Dec 2026, 16:01 UTC.')).toBe('2026-12-21T16:01:00.000Z');
  });

  test('Of two moments ahead takes the later one, and of a past and a coming one the coming', () => {
    expect(limitedUntil('Limited since 20 Dec 2026, 10:00 UTC until 23 Dec 2026, 10:00 UTC.'))
      .toBe('2026-12-23T10:00:00.000Z');
    expect(limitedUntil('Until 22 Dec 2026, 21:16 UTC. Then until 25 Dec 2026, 08:00 UTC.'))
      .toBe('2026-12-25T08:00:00.000Z');
  });

  test('Takes nothing that is not a date with a time by UTC for one', () => {
    expect(limitedUntil('Wait 30 minutes. 3 users of 2026 reported you at 21:16.')).toBe('open');
    expect(limitedUntil('Limited until 22 Dec 2026.')).toBe('open');
    expect(limitedUntil('Limited until 22 Dec, 21:16 UTC.')).toBe('open');
    expect(limitedUntil('Limited until 32 Dec 2026, 21:16 UTC.')).toBe('open');
    expect(limitedUntil('Limited until 31 Nov 2027, 21:16 UTC.')).toBe('open');
    expect(limitedUntil('Limited until 22 Dec 2026, 25:16 UTC.')).toBe('open');
    expect(limitedUntil('Limited until 22 Dec 2026, 21:76 UTC.')).toBe('open');
  });

  test('Is read by the clock it is given', () => {
    const text = 'Limited until 22 Dec 2026, 21:16 UTC.';

    expect(limitedUntil(text, Date.UTC(2026, 11, 22, 21, 15))).toBe('2026-12-22T21:16:00.000Z');
    expect(limitedUntil(text, Date.UTC(2026, 11, 22, 21, 16) + HOUR_MS)).toBe('open');
  });
});
