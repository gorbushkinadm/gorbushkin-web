import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const mocks = vi.hoisted(() => {
  class GbApiError extends Error {
    status: number;

    constructor(status: number) {
      super('refused');
      this.status = status;
    }
  }

  return {
    GbApiError,
    fetchAutoreplyStats: vi.fn(),
    getJwt: vi.fn(),
    serverStateListeners: [] as (() => void)[],
  };
});

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: '1000' }) }));
vi.mock('./backend', () => ({
  fetchAutoreplyStats: mocks.fetchAutoreplyStats,
  GbApiError: mocks.GbApiError,
}));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./serverState', () => ({
  addServerStateListener: (listener: () => void) => {
    mocks.serverStateListeners.push(listener);
  },
}));
vi.mock('./storage', () => ({ getJwt: mocks.getJwt }));

const STATS = { sent_last_hour: 32, sent_today: 174 };
const MINUTE_MS = 60000;

async function load() {
  vi.resetModules();
  mocks.serverStateListeners.length = 0;

  const stats = await import('./stats');
  const listener = vi.fn();
  stats.addAutoReplyStatsListener(listener);

  return { ...stats, listener };
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const tellServerStateChanged = () => mocks.serverStateListeners.forEach((listener) => listener());

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();

  mocks.getJwt.mockReturnValue('jwt');
  mocks.fetchAutoreplyStats.mockResolvedValue(STATS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Count of the answers', () => {
  test('Is asked for when somebody starts to look, and every minute after that', async () => {
    const { watchAutoReplyStats, getAutoReplyStats, listener } = await load();
    expect(getAutoReplyStats()).toBeUndefined();

    watchAutoReplyStats();
    await flush();

    expect(getAutoReplyStats()).toEqual(STATS);
    expect(listener).toHaveBeenCalledTimes(1);

    mocks.fetchAutoreplyStats.mockResolvedValue({ sent_last_hour: 31, sent_today: 174 });
    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(2);
    expect(getAutoReplyStats()).toEqual({ sent_last_hour: 31, sent_today: 174 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('Is no news while the numbers stay the same', async () => {
    const { watchAutoReplyStats, listener } = await load();
    watchAutoReplyStats();
    await flush();

    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('Is asked for once for all who look, until the last one stops', async () => {
    const { watchAutoReplyStats, getAutoReplyStats } = await load();
    const stopFirst = watchAutoReplyStats();
    const stopSecond = watchAutoReplyStats();
    await flush();
    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(1);

    stopFirst();
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(2);

    stopSecond();
    await vi.advanceTimersByTimeAsync(MINUTE_MS * 3);
    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(2);
    // The next one to look may be another account
    expect(getAutoReplyStats()).toBeUndefined();
  });

  test('Is asked for at once after an answer of this tab, and only while somebody looks', async () => {
    const { watchAutoReplyStats, noteAutoReplyReported } = await load();

    noteAutoReplyReported();
    await flush();
    expect(mocks.fetchAutoreplyStats).not.toHaveBeenCalled();

    watchAutoReplyStats();
    await flush();
    noteAutoReplyReported();
    await flush();
    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(2);
  });

  test('Stays as it was when the server does not answer', async () => {
    const { watchAutoReplyStats, getAutoReplyStats } = await load();
    watchAutoReplyStats();
    await flush();

    mocks.fetchAutoreplyStats.mockRejectedValue(new mocks.GbApiError(0));
    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(getAutoReplyStats()).toEqual(STATS);
  });

  test('Is gone with a token the server has rejected', async () => {
    const { watchAutoReplyStats, getAutoReplyStats, listener } = await load();
    watchAutoReplyStats();
    await flush();

    mocks.fetchAutoreplyStats.mockImplementation(() => {
      // The request itself drops a token that was refused
      mocks.getJwt.mockReturnValue(undefined);
      return Promise.reject(new mocks.GbApiError(401));
    });
    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(getAutoReplyStats()).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('Is never asked for again from a server that has no such route', async () => {
    mocks.fetchAutoreplyStats.mockRejectedValue(new mocks.GbApiError(404));
    const { watchAutoReplyStats, getAutoReplyStats } = await load();

    watchAutoReplyStats();
    await flush();
    await vi.advanceTimersByTimeAsync(MINUTE_MS * 3);
    tellServerStateChanged();
    await flush();

    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(1);
    expect(getAutoReplyStats()).toBeUndefined();
  });

  test('Is asked for as soon as there is a token to ask with', async () => {
    mocks.getJwt.mockReturnValue(undefined);
    const { watchAutoReplyStats, getAutoReplyStats } = await load();

    watchAutoReplyStats();
    await flush();
    expect(mocks.fetchAutoreplyStats).not.toHaveBeenCalled();

    mocks.getJwt.mockReturnValue('jwt');
    tellServerStateChanged();
    await flush();

    expect(getAutoReplyStats()).toEqual(STATS);
  });

  test('Is not asked for twice at a time, and not again on every change of what the server has told', async () => {
    let answer: ((stats: typeof STATS) => void) | undefined;
    mocks.fetchAutoreplyStats.mockReturnValue(new Promise((resolve) => {
      answer = resolve;
    }));
    const { watchAutoReplyStats, getAutoReplyStats } = await load();

    watchAutoReplyStats();
    tellServerStateChanged();
    await flush();
    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(1);

    answer!(STATS);
    await flush();
    tellServerStateChanged();
    await flush();

    expect(mocks.fetchAutoreplyStats).toHaveBeenCalledTimes(1);
    expect(getAutoReplyStats()).toEqual(STATS);
  });

  test('Takes no answer that comes after the last one has stopped looking', async () => {
    let answer: ((stats: typeof STATS) => void) | undefined;
    mocks.fetchAutoreplyStats.mockReturnValue(new Promise((resolve) => {
      answer = resolve;
    }));
    const { watchAutoReplyStats, getAutoReplyStats } = await load();

    const stop = watchAutoReplyStats();
    stop();
    answer!(STATS);
    await flush();

    expect(getAutoReplyStats()).toBeUndefined();
  });
});
