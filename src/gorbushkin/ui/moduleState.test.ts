import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  currentUserId: '1000',
  jwt: 'jwt',
  config: undefined as object | undefined,
  settings: undefined as object | undefined,
  isAwaited: true,
  getCachedConfig: vi.fn(),
  getCachedSettings: vi.fn(),
}));

vi.mock('../../global', () => ({ getGlobal: () => ({ currentUserId: mocks.currentUserId }) }));
vi.mock('../../global/selectors', () => ({ selectTabState: () => undefined }));
vi.mock('../../util/establishMultitabRole', () => ({ getCurrentTabId: () => 1 }));
vi.mock('../serverState', () => ({
  getIsServerStateAwaited: () => mocks.isAwaited,
  getServerConfig: () => mocks.config,
  getServerSettings: () => mocks.settings,
}));
vi.mock('../storage', () => ({
  getCachedConfig: mocks.getCachedConfig,
  getCachedSettings: mocks.getCachedSettings,
  getJwt: () => mocks.jwt,
}));

const CONFIG = { autoreply: { enabled: true } };
const SETTINGS = { autoreply_enabled: true };
const KEPT_CONFIG = { autoreply: { enabled: false } };
const KEPT_SETTINGS = { autoreply_enabled: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.currentUserId = '1000';
  mocks.jwt = 'jwt';
  mocks.config = undefined;
  mocks.settings = undefined;
  mocks.isAwaited = true;
  mocks.getCachedConfig.mockReturnValue(KEPT_CONFIG);
  mocks.getCachedSettings.mockReturnValue(KEPT_SETTINGS);
});

describe('What the windows and the bar read of the server', () => {
  test('Is what the server said last while its first answer is on the way', async () => {
    const { getServerSnapshot } = await import('./moduleState');

    expect(getServerSnapshot()).toEqual({
      config: undefined, settings: undefined, isBound: true, keptConfig: KEPT_CONFIG, keptSettings: KEPT_SETTINGS,
    });
    expect(mocks.getCachedConfig).toHaveBeenCalledWith('1000');
    expect(mocks.getCachedSettings).toHaveBeenCalledWith('1000');
  });

  test('Is what the server says once it has answered, and nothing older', async () => {
    const { getServerSnapshot } = await import('./moduleState');
    mocks.config = CONFIG;
    mocks.settings = SETTINGS;
    mocks.isAwaited = false;

    expect(getServerSnapshot()).toEqual({
      config: CONFIG, settings: SETTINGS, isBound: true, keptConfig: undefined, keptSettings: undefined,
    });
    expect(mocks.getCachedConfig).not.toHaveBeenCalled();
  });

  test('Is nothing for a server that did not answer: what it said once is not passed off as its word', async () => {
    const { getServerSnapshot } = await import('./moduleState');
    mocks.isAwaited = false;

    expect(getServerSnapshot()).toEqual({
      config: undefined, settings: undefined, isBound: true, keptConfig: undefined, keptSettings: undefined,
    });
    expect(mocks.getCachedSettings).not.toHaveBeenCalled();
  });

  test('Is nothing for an account that is not bound, whatever is kept in the browser', async () => {
    const { getServerSnapshot } = await import('./moduleState');
    mocks.jwt = undefined;

    expect(getServerSnapshot()).toEqual({
      config: undefined, settings: undefined, isBound: false, keptConfig: undefined, keptSettings: undefined,
    });
    expect(mocks.getCachedConfig).not.toHaveBeenCalled();
  });
});
