import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbAutoreplyResult } from './types';

type State = {
  currentUserId?: string;
  pending: Record<string, unknown[]>;
};

const mocks = vi.hoisted(() => {
  const state: State = { currentUserId: '1000', pending: {} };

  return {
    getIsServiceActive: vi.fn(),
    noteAutoReplyReported: vi.fn(),
    reportAutoreplyResult: vi.fn(),
    state,
    GbApiError: class extends Error {
      constructor(public status: number, message = 'refused') {
        super(message);
      }
    },
  };
});

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: mocks.state.currentUserId }) }));
vi.mock('./backend', () => ({
  GbApiError: mocks.GbApiError,
  reportAutoreplyResult: mocks.reportAutoreplyResult,
}));
vi.mock('./lifecycle', () => ({ getIsServiceActive: mocks.getIsServiceActive }));
vi.mock('./log', () => ({ logGb: () => {} }));
vi.mock('./stats', () => ({ noteAutoReplyReported: mocks.noteAutoReplyReported }));
// What is kept goes through the browser's storage, which keeps no key without a value
vi.mock('./storage', () => ({
  getPendingReports: (userId: string) => mocks.state.pending[userId] || [],
  setPendingReports: (userId: string, reports: unknown[]) => {
    mocks.state.pending[userId] = JSON.parse(JSON.stringify(reports));
  },
}));

const USER_ID = '1000';
const SENT: GbAutoreplyResult = { notification_id: 1, status: 'sent', attempt: 1 };
const WAIT: GbAutoreplyResult = {
  notification_id: 2, status: 'flood_wait', detail: 'FLOOD_WAIT_40', attempt: 1, wait_seconds: 40,
};

async function load() {
  vi.resetModules();

  return import('./reports');
}

// What is sent, without what the browser alone keeps
function getSent() {
  return mocks.reportAutoreplyResult.mock.calls.map(([report]) => report);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.resetAllMocks();
  mocks.state.currentUserId = USER_ID;
  mocks.state.pending = {};
  mocks.reportAutoreplyResult.mockResolvedValue(undefined);
  mocks.getIsServiceActive.mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('The end of an answer, told to the server', () => {
  test('Goes at once, and nothing is kept of a report the server has', async () => {
    const { reportResult } = await load();

    await reportResult(SENT);

    expect(mocks.reportAutoreplyResult.mock.calls).toEqual([[{ ...SENT, detail: undefined }]]);
    expect(mocks.state.pending[USER_ID] || []).toEqual([]);
    expect(mocks.noteAutoReplyReported).toHaveBeenCalledTimes(1);
  });

  test('Carries how long Telegram has asked to wait when it goes at once', async () => {
    const { reportResult } = await load();

    await reportResult(WAIT);

    expect(mocks.reportAutoreplyResult.mock.calls).toEqual([[WAIT]]);
  });

  test('Is kept for later when the server could not be told, and sent again then', async () => {
    const { reportResult, flushPendingReports } = await load();
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));

    await reportResult(SENT);
    expect(mocks.state.pending[USER_ID]).toEqual([SENT]);

    await flushPendingReports();
    expect(mocks.reportAutoreplyResult).toHaveBeenCalledTimes(2);
    expect(mocks.state.pending[USER_ID]).toEqual([]);
  });

  // The server holds the answers of every device of the seller for the wait, and has the bot tell him.
  // A report that did not get through used to be kept without the wait, so the server never heard of it.
  // It counts the wait from the moment it hears, so it is told what is left of it by then.
  test('Is kept with the wait Telegram asked for, and tells what is left of it when it gets through', async () => {
    const { reportResult, flushPendingReports } = await load();
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));
    const askedAt = Date.now();

    await reportResult(WAIT);
    expect(mocks.state.pending[USER_ID]).toEqual([{ ...WAIT, wait_until: askedAt + 40000 }]);

    vi.setSystemTime(askedAt + 12500);
    await flushPendingReports();

    // A part of a second is a second to wait
    expect(getSent()[1]).toEqual({ ...WAIT, wait_seconds: 28 });
    expect(mocks.state.pending[USER_ID]).toEqual([]);
  });

  test('A wait that is over by the time the report gets through is not told', async () => {
    const { reportResult, flushPendingReports } = await load();
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));
    const askedAt = Date.now();

    await reportResult(WAIT);
    vi.setSystemTime(askedAt + 40000);
    await flushPendingReports();

    const { wait_seconds: waitSeconds, ...rest } = WAIT;
    expect(waitSeconds).toBe(40);
    expect(getSent()[1]).toEqual(rest);
  });

  test('Never tells of more than Telegram has named, whatever the clock of the device shows', async () => {
    const { reportResult, flushPendingReports } = await load();
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));
    const askedAt = Date.now();

    await reportResult(WAIT);
    // The clock was put back an hour
    vi.setSystemTime(askedAt - 3600000);
    await flushPendingReports();

    expect(getSent()[1]).toEqual(WAIT);
  });

  // They used to wait for the next report that got through, or for the settings to be read
  test('Goes again by itself: in 15 seconds, then less and less often, until the server has it', async () => {
    const { reportResult } = await load();
    mocks.reportAutoreplyResult.mockRejectedValue(new Error('offline'));

    await reportResult(SENT);
    expect(getSent()).toHaveLength(1);

    for (const [index, delay] of [15000, 30000, 60000, 120000, 300000, 300000].entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(getSent()).toHaveLength(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(getSent()).toHaveLength(index + 2);
    }

    mocks.reportAutoreplyResult.mockResolvedValue(undefined);
    await vi.advanceTimersByTimeAsync(300000);
    expect(mocks.state.pending[USER_ID]).toEqual([]);

    // Nothing is left to send, and nothing is sent
    const sentCount = getSent().length;
    await vi.advanceTimersByTimeAsync(3600000);
    expect(getSent()).toHaveLength(sentCount);
  });

  test('After a report that got through, the next failure is tried again in 15 seconds anew', async () => {
    const { reportResult } = await load();
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));

    await reportResult(SENT);
    await vi.advanceTimersByTimeAsync(15000);
    // The third try, half a minute after the second, gets through
    await vi.advanceTimersByTimeAsync(30000);
    expect(mocks.state.pending[USER_ID]).toEqual([]);

    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));
    await reportResult({ ...SENT, notification_id: 5 });
    const sentCount = getSent().length;
    await vi.advanceTimersByTimeAsync(15000);
    expect(getSent()).toHaveLength(sentCount + 1);
    expect(mocks.state.pending[USER_ID]).toEqual([]);
  });

  // The answer was on its way when another tab took the service over, and its report failed after that
  // tab had sent what was kept: nobody sent it until the settings were next read
  test('A tab that has lost the service goes on with the report it could not send', async () => {
    const { reportResult } = await load();
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));

    await reportResult(SENT);
    mocks.getIsServiceActive.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(15000);

    expect(getSent()).toHaveLength(2);
    expect(mocks.state.pending[USER_ID]).toEqual([]);
  });

  test('And stops when the tab that has the service now has sent it', async () => {
    const { reportResult } = await load();
    mocks.reportAutoreplyResult.mockRejectedValue(new Error('offline'));

    await reportResult(SENT);
    mocks.getIsServiceActive.mockReturnValue(false);
    // The other tab has got it through: nothing is kept in the storage they share
    mocks.state.pending[USER_ID] = [];
    await vi.advanceTimersByTimeAsync(3600000);

    expect(getSent()).toHaveLength(1);
  });

  test.each([400, 404])('Is not kept when the server will never take it: %i', async (status) => {
    const { reportResult } = await load();
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new mocks.GbApiError(status));

    await reportResult(SENT);

    expect(mocks.state.pending[USER_ID] || []).toEqual([]);
  });

  test('Cuts a long detail to what the server keeps of it', async () => {
    const { reportResult } = await load();

    await reportResult({ notification_id: 3, status: 'failed', detail: 'x'.repeat(600) });

    expect(mocks.reportAutoreplyResult.mock.calls[0][0].detail).toHaveLength(500);
  });

  test('Replaces the kept report of the same notification', async () => {
    const { reportResult } = await load();
    mocks.reportAutoreplyResult.mockRejectedValue(new Error('offline'));

    await reportResult({ notification_id: 1, status: 'unknown', attempt: 1 });
    await reportResult({ notification_id: 1, status: 'failed', detail: 'boom', attempt: 1 });

    expect(mocks.state.pending[USER_ID]).toEqual([
      { notification_id: 1, status: 'failed', detail: 'boom', attempt: 1 },
    ]);
  });
});
