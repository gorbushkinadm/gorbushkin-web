import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbAutoreplyStats } from '../types';
import type { ServiceStatus } from './labels';

type Scene = {
  stats?: GbAutoreplyStats;
  serviceStatus?: ServiceStatus;
};

type ButtonProps = {
  children: string;
  disabled?: boolean;
  onClick: () => void;
};

const STATS: GbAutoreplyStats = { sent_last_hour: 32, sent_today: 174 };

const mocks = {
  checkNow: vi.fn(),
  stopStatsWatch: vi.fn(),
  watchAutoReplyStats: vi.fn(),
};

// The window is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render(scene: Scene = {}) {
  vi.resetModules();

  const { serviceStatus = 'active' } = scene;
  // "No numbers" is a scene of its own
  const stats = 'stats' in scene ? scene.stats : STATS;

  vi.doMock('../autoReply', () => ({ checkNow: mocks.checkNow }));
  vi.doMock('../stats', () => ({
    addAutoReplyStatsListener: () => () => {},
    getAutoReplyStats: () => stats,
    watchAutoReplyStats: mocks.watchAutoReplyStats,
  }));
  vi.doMock('./useServiceStatus', () => ({ default: () => serviceStatus }));
  vi.doMock('./moduleState', () => ({ selectCurrentUserId: () => '1000' }));
  // The app keeps its state in a store that half of the app comes with; the window only reads it
  vi.doMock('../../hooks/data/useSelector', () => ({ default: (selector: () => unknown) => selector() }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // Without JSX: the test files are compiled without the JSX settings of the app
  vi.doMock('../../components/ui/Button', () => ({
    default: ({ children, disabled, onClick }: ButtonProps) => (
      createElement('button', { type: 'button', disabled, onClick }, children)
    ),
  }));
  vi.doMock('./JournalSection', () => ({
    default: ({ currentUserId }: { currentUserId?: string }) => (
      createElement('div', { className: 'journal' }, currentUserId)
    ),
  }));

  const { default: JournalPanel } = await import('./JournalPanel');

  const container = document.createElement('div');
  document.body.appendChild(container);
  TeactDOM.render(createElement(JournalPanel, {}), container);

  const remove = () => {
    TeactDOM.render(undefined, container);
  };

  return { container, remove };
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.watchAutoReplyStats.mockReturnValue(mocks.stopStatsWatch);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('Window of the journal', () => {
  test('Counts the answers over the record of them, and asks for the numbers only while it is open', async () => {
    const { container, remove } = await render();

    expect(container.textContent).toContain(
      'За последний час отвечено на 32 запроса, с начала дня — на 174 запроса',
    );
    expect(container.querySelector('.journal')!.textContent).toBe('1000');
    await vi.waitFor(() => expect(mocks.watchAutoReplyStats).toHaveBeenCalledTimes(1));
    expect(mocks.stopStatsWatch).not.toHaveBeenCalled();

    remove();

    await vi.waitFor(() => expect(mocks.stopStatsWatch).toHaveBeenCalledTimes(1));
  });

  test('Shows no numbers the server has not told', async () => {
    const { container } = await render({ stats: undefined });

    expect(container.textContent).not.toContain('отвечено');
    expect(container.querySelector('.journal')).not.toBeNull();
  });

  test('Checks for requests when the seller asks, and tells what came of it', async () => {
    mocks.checkNow.mockResolvedValue({ taskCount: 2 });
    const { container } = await render();
    const button = container.querySelector('button')!;
    expect(button.textContent).toBe('Проверить сейчас');
    expect(button.disabled).toBe(false);

    button.click();

    await vi.waitFor(() => expect(container.textContent).toContain('Найдено 2 заявки, ответы уходят по очереди.'));
    expect(mocks.checkNow).toHaveBeenCalledTimes(1);
  });

  test.each<ServiceStatus>(['otherTab', 'starting', 'offline'])(
    'Does not offer the check while the service is "%s"',
    async (serviceStatus) => {
      const { container } = await render({ serviceStatus });

      expect(container.querySelector('button')!.disabled).toBe(true);
    },
  );
});
