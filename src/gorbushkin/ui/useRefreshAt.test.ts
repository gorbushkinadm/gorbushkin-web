import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;
// The hook sets its timer after the paint, a few frames after it is drawn
const SETTLE_MS = 100;
// The longest delay a browser keeps for a timer: one of more fires at once
const TIMER_LIMIT_MS = 2 ** 31 - 1;

const refresh = vi.fn();

// The hook is drawn by the copy of the renderer it was built with, so every case loads all anew
async function mount(date: number | undefined) {
  vi.resetModules();
  // The clock of the server is the clock of the test
  vi.doMock('../clock', () => ({ getServerNow: () => Date.now() }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');
  const { default: useRefreshAt } = await import('./useRefreshAt');

  const Probe = ({ until }: { until?: number }) => {
    useRefreshAt(until, refresh);

    return createElement('div', {}, 'probe');
  };

  const container = document.createElement('div');
  document.body.appendChild(container);
  const draw = (until: number | undefined) => {
    TeactDOM.render(createElement(Probe, { until }), container);
  };
  const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);
  draw(date);
  await settle();

  return { draw, settle };
}

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockReset();
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
  vi.useRealTimers();
});

describe('A look at the moment a pause runs out', () => {
  test('Is taken a second after that moment, and once', async () => {
    await mount(Date.now() + 10 * 60 * SECOND_MS);

    await vi.advanceTimersByTimeAsync(10 * 60 * SECOND_MS + SECOND_MS - SETTLE_MS - 1);
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('Is taken at once for a moment that has passed', async () => {
    await mount(Date.now() - 5 * SECOND_MS);

    await vi.advanceTimersByTimeAsync(SECOND_MS);
    expect(refresh).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  // A browser keeps the delay of a timer in 32 bits. One of more than 24.8 days fired at once, and the
  // bar looked at the pause, drew itself and set the timer anew hundreds of times a second.
  test('Is waited for in steps of a day when the moment is further than a timer can hold', async () => {
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const until = Date.now() + 30 * DAY_MS;
    await mount(until);

    const delays = setTimeoutSpy.mock.calls.map(([, delay]) => delay ?? 0);
    expect(Math.max(...delays)).toBe(DAY_MS);
    expect(Math.max(...delays)).toBeLessThan(TIMER_LIMIT_MS);

    await vi.advanceTimersByTimeAsync(29 * DAY_MS);
    expect(refresh).not.toHaveBeenCalled();
    // One timer a day, and no more
    expect(setTimeoutSpy.mock.calls.filter(([, delay]) => delay === DAY_MS)).toHaveLength(30);

    await vi.advanceTimersByTimeAsync(DAY_MS + SECOND_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  test('Is not taken for a pause that is gone, nor after the bar is', async () => {
    const { draw, settle } = await mount(Date.now() + 60 * SECOND_MS);

    draw(undefined);
    await settle();
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(refresh).not.toHaveBeenCalled();
  });

  test('Follows a moment that has moved', async () => {
    const { draw, settle } = await mount(Date.now() + 60 * SECOND_MS);

    draw(Date.now() + 120 * SECOND_MS);
    await settle();
    await vi.advanceTimersByTimeAsync(61 * SECOND_MS);
    expect(refresh).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60 * SECOND_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
