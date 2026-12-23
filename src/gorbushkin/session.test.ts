import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientConfig } from './types';

const USER_ID = '1000';
const NOW = Date.UTC(2026, 11, 23, 9);
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

type State = {
  currentUserId?: string;
  jwt?: string;
  issuedAt?: number;
  isOfLink?: boolean;
};

const mocks = vi.hoisted(() => {
  const state: State = { currentUserId: '1000', jwt: 'jwt' };

  return { renewAuthToken: vi.fn(), setJwt: vi.fn(), state };
});

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: mocks.state.currentUserId }) }));
vi.mock('./backend', () => ({ renewAuthToken: mocks.renewAuthToken }));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./storage', () => ({
  getIsJwtOfLink: () => Boolean(mocks.state.isOfLink),
  getJwt: () => mocks.state.jwt,
  getJwtIssuedAt: () => mocks.state.issuedAt,
  setJwt: mocks.setJwt,
}));

const CONFIG: GbClientConfig = {
  autoreply: {
    enabled: true, min_interval_seconds: 3, max_age_seconds: 900, protocol: 4,
  },
  ingest: {
    allowed: false, interval_seconds: 3, max_batch: 100, resync_seconds: 300,
  },
};
// A server that renews tokens says so
const RENEWING_CONFIG: GbClientConfig = { ...CONFIG, session: { lifetime_days: 180 } };

// What the module remembers of a renewal that failed is not the next case's
let renewSession: (config: GbClientConfig) => Promise<void>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'], now: NOW });
  vi.resetAllMocks();
  vi.resetModules();
  ({ renewSession } = await import('./session'));
  mocks.state.currentUserId = USER_ID;
  mocks.state.jwt = 'jwt';
  mocks.state.issuedAt = NOW - DAY_MS;
  mocks.state.isOfLink = false;
  mocks.renewAuthToken.mockResolvedValue({ token: 'fresh', telegram_user_id: Number(USER_ID) });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('The token of a client that is in use', () => {
  // A token lasted thirty days whatever the seller did, and the answers stopped on the thirty-first
  test('Is replaced by a new one once a day', async () => {
    await renewSession(RENEWING_CONFIG);

    expect(mocks.renewAuthToken).toHaveBeenCalledTimes(1);
    expect(mocks.setJwt.mock.calls).toEqual([[USER_ID, 'fresh']]);
  });

  test('Is left alone for a day after it was given', async () => {
    mocks.state.issuedAt = NOW - DAY_MS + 1;

    await renewSession(RENEWING_CONFIG);

    expect(mocks.renewAuthToken).not.toHaveBeenCalled();
  });

  // The site gives its tokens for a month. Left to the next day, a seller who binds by `/login` and
  // closes the page within the day would lose the binding a month later.
  test('Is replaced at once when it came by a link of /login, however new it is', async () => {
    mocks.state.issuedAt = NOW;
    mocks.state.isOfLink = true;

    await renewSession(RENEWING_CONFIG);

    expect(mocks.renewAuthToken).toHaveBeenCalledTimes(1);
    expect(mocks.setJwt.mock.calls).toEqual([[USER_ID, 'fresh']]);
  });

  test('That came by a link is not asked about again within the hour after a refusal', async () => {
    mocks.state.issuedAt = NOW;
    mocks.state.isOfLink = true;
    mocks.renewAuthToken.mockRejectedValue(new Error('Bad Gateway'));

    await renewSession(RENEWING_CONFIG);
    await renewSession(RENEWING_CONFIG);
    expect(mocks.renewAuthToken).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(HOUR_MS);
    await renewSession(RENEWING_CONFIG);
    expect(mocks.renewAuthToken).toHaveBeenCalledTimes(2);
  });

  // An older build kept the token alone, and it may be about to run out
  test('Is replaced at once when it was kept without the time it was given at', async () => {
    mocks.state.issuedAt = undefined;

    await renewSession(RENEWING_CONFIG);

    expect(mocks.setJwt.mock.calls).toEqual([[USER_ID, 'fresh']]);
  });

  test('Is replaced when the clock of the device has been set back since it was given', async () => {
    mocks.state.issuedAt = NOW + 10 * HOUR_MS;

    await renewSession(RENEWING_CONFIG);

    expect(mocks.setJwt.mock.calls).toEqual([[USER_ID, 'fresh']]);
  });

  test('Is not asked of a server that renews none', async () => {
    mocks.state.issuedAt = undefined;

    await renewSession(CONFIG);

    expect(mocks.renewAuthToken).not.toHaveBeenCalled();
  });

  test('Is not asked for an account that is not bound', async () => {
    mocks.state.jwt = undefined;
    await renewSession(RENEWING_CONFIG);

    mocks.state.jwt = 'jwt';
    mocks.state.currentUserId = undefined;
    await renewSession(RENEWING_CONFIG);

    expect(mocks.renewAuthToken).not.toHaveBeenCalled();
  });

  // The config is read every few minutes, and a server that refuses the renewal (403 for an account that
  // was deleted) would be asked with every one of them
  test('Stays as it is when the renewal fails, and is asked for again an hour later', async () => {
    mocks.renewAuthToken.mockRejectedValueOnce(new Error('Forbidden'));

    await renewSession(RENEWING_CONFIG);
    expect(mocks.setJwt).not.toHaveBeenCalled();

    vi.advanceTimersByTime(HOUR_MS - 1);
    await renewSession(RENEWING_CONFIG);
    expect(mocks.renewAuthToken).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await renewSession(RENEWING_CONFIG);
    expect(mocks.renewAuthToken).toHaveBeenCalledTimes(2);
    expect(mocks.setJwt.mock.calls).toEqual([[USER_ID, 'fresh']]);
  });

  test('A renewal that went through leaves nothing to wait for', async () => {
    mocks.renewAuthToken.mockRejectedValueOnce(new Error('Bad Gateway'));
    await renewSession(RENEWING_CONFIG);
    vi.advanceTimersByTime(HOUR_MS);
    await renewSession(RENEWING_CONFIG);
    expect(mocks.setJwt).toHaveBeenCalledTimes(1);

    // The token the storage keeps is a day old again
    vi.advanceTimersByTime(DAY_MS);
    await renewSession(RENEWING_CONFIG);

    expect(mocks.renewAuthToken).toHaveBeenCalledTimes(3);
  });

  test('Is asked for by one request at a time', async () => {
    let finish: (auth: object) => void = () => {};
    mocks.renewAuthToken.mockReturnValueOnce(new Promise((resolve) => {
      finish = resolve;
    }));

    const first = renewSession(RENEWING_CONFIG);
    await renewSession(RENEWING_CONFIG);
    expect(mocks.renewAuthToken).toHaveBeenCalledTimes(1);

    finish({ token: 'fresh', telegram_user_id: Number(USER_ID) });
    await first;
    expect(mocks.setJwt).toHaveBeenCalledTimes(1);
  });

  test('A token the server gave for another account is not kept', async () => {
    mocks.renewAuthToken.mockResolvedValue({ token: 'fresh', telegram_user_id: 2000 });

    await renewSession(RENEWING_CONFIG);

    expect(mocks.setJwt).not.toHaveBeenCalled();
  });

  test.each([
    ['the account was bound anew', () => {
      mocks.state.jwt = 'rebound';
    }],
    ['the token was refused', () => {
      mocks.state.jwt = undefined;
    }],
    ['another account was opened', () => {
      mocks.state.currentUserId = '2000';
    }],
  ])('A renewal is dropped when %s while it was on its way', async (_, change) => {
    mocks.renewAuthToken.mockImplementation(() => {
      change();

      return Promise.resolve({ token: 'fresh', telegram_user_id: Number(USER_ID) });
    });

    await renewSession(RENEWING_CONFIG);

    expect(mocks.setJwt).not.toHaveBeenCalled();
  });
});
