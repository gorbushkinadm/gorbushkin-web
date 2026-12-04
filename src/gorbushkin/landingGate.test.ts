import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

import { hasEnteredClient, markClientEntered } from './landingGate';

afterEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('The page before the login screens', () => {
  test('Stands in front of every new visit', () => {
    expect(hasEnteredClient()).toBe(false);
  });

  test('Is passed once for the browser tab, so that a reload in the middle of the login does not go back', () => {
    markClientEntered();

    expect(hasEnteredClient()).toBe(true);
    // Not kept between visits: the next one starts from the introduction again
    expect(window.localStorage.getItem('gb:entered')).toBeNull();
  });

  test('Stays in front when the browser gives the page no storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage is closed');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage is closed');
    });

    expect(() => markClientEntered()).not.toThrow();
    expect(hasEnteredClient()).toBe(false);
  });
});
