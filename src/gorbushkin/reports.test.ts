import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbAutoreplyResult } from './types';

type State = {
  currentUserId?: string;
  pending: Record<string, unknown[]>;
};

const mocks = vi.hoisted(() => {
  const state: State = { currentUserId: '1000', pending: {} };

  return {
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

beforeEach(() => {
  vi.resetAllMocks();
  mocks.state.currentUserId = USER_ID;
  mocks.state.pending = {};
  mocks.reportAutoreplyResult.mockResolvedValue(undefined);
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

  // The server counts the wait from the moment it hears of it: told an hour later, a wait that is long
  // over would hold the answers of the seller again
  test('Is kept without the wait Telegram asked for, which is told only at once', async () => {
    const { reportResult, flushPendingReports } = await load();
    mocks.reportAutoreplyResult.mockRejectedValueOnce(new Error('offline'));

    await reportResult(WAIT);

    const { wait_seconds: waitSeconds, ...rest } = WAIT;
    expect(waitSeconds).toBe(40);
    expect(mocks.state.pending[USER_ID]).toEqual([rest]);

    await flushPendingReports();
    expect(mocks.reportAutoreplyResult.mock.calls[1]).toEqual([rest]);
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
