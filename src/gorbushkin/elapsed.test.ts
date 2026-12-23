import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import { getElapsed, getElapsedSince, getMoment } from './elapsed';

const NOW = 1796800000000;
const MINUTE_MS = 60000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('A gap between two requests, by the clock of the device', () => {
  test('Is how long ago the moment was', () => {
    expect(getElapsed(NOW - MINUTE_MS)).toBe(MINUTE_MS);
    expect(getElapsed(NOW)).toBe(0);
  });

  // "Not over yet" would last for as long as the clock was moved back by: hours, for a clock set by hand
  test('Is over when the clock was set back past the moment', () => {
    expect(getElapsed(NOW + 1)).toBe(Infinity);
    expect(getElapsed(NOW + 10 * 60 * MINUTE_MS)).toBe(Infinity);
  });
});

describe('A deadline after which an answer is not written, by both clocks', () => {
  test('Is counted from the moment it was noted at', () => {
    const moment = getMoment();
    expect(getElapsedSince(moment)).toBe(0);

    vi.advanceTimersByTime(MINUTE_MS);
    expect(getElapsedSince(moment)).toBe(MINUTE_MS);
  });

  // A sync that puts the clock half a second back must not cost the buyer the answer
  test('Does not run out because the clock of the device was set back', () => {
    const moment = getMoment();
    vi.advanceTimersByTime(1000);
    vi.setSystemTime(NOW - 10 * MINUTE_MS);

    expect(getElapsedSince(moment)).toBe(1000);
  });

  // The clock of the page may stand still while the computer sleeps; the clock of the device goes on
  test('Sees a sleep that the clock of the page has not counted', () => {
    const moment = getMoment();
    vi.setSystemTime(NOW + 5 * MINUTE_MS);

    expect(getElapsedSince(moment)).toBe(5 * MINUTE_MS);
  });

  // The clock of the device was set back while the page went on: the time the page has counted stands
  test('Goes by the clock of the page when the device says that less has passed', () => {
    const moment = getMoment();
    vi.advanceTimersByTime(2 * MINUTE_MS);
    vi.setSystemTime(NOW + MINUTE_MS);

    expect(getElapsedSince(moment)).toBe(2 * MINUTE_MS);
  });
});
