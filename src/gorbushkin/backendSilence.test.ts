import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

const USER_ID = '1000';
const SECOND_MS = 1000;
const MINUTE_MS = 60000;

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const storage = {
  jwt: 'jwt' as string | undefined,
  clearJwt: vi.fn(),
};

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: USER_ID }) }));
vi.mock('./config', () => ({ GB_API_URL: 'https://api.example' }));
vi.mock('./storage', () => ({
  // What the real one does to the token, as far as this module can tell
  clearJwt: (userId: string) => {
    storage.clearJwt(userId);
    storage.jwt = undefined;
  },
  getDeviceId: () => 'device',
  getJwt: () => storage.jwt,
}));

// The module counts the silence in its own variables, so every case loads it anew
async function load() {
  vi.resetModules();

  return import('./backend');
}

function answerWith(status: number, body: object = { ok: true }) {
  fetchMock.mockImplementation(() => Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  ));
}

// The server is not there at all
function answerWithNothing() {
  fetchMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
}

function getPaths() {
  return fetchMock.mock.calls.map(([url]) => url.replace('https://api.example', ''));
}

function getTokens() {
  return fetchMock.mock.calls.map(([, init]) => (init.headers as Record<string, string>).Authorization);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  fetchMock.mockReset();
  storage.jwt = 'jwt';
  storage.clearJwt.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('A server that gives no answer', () => {
  // The bar said that the answers were working for as long as the server was down
  test('Is said to be silent after twenty seconds without one, and not for a request that got lost', async () => {
    const { addServerSilenceListener, fetchClientSettings, getIsServerSilent } = await load();
    const listener = vi.fn();
    addServerSilenceListener(listener);
    answerWithNothing();

    await expect(fetchClientSettings()).rejects.toMatchObject({ status: 0 });
    expect(getIsServerSilent()).toBe(false);

    await vi.advanceTimersByTimeAsync(20 * SECOND_MS - 1);
    expect(getIsServerSilent()).toBe(false);
    expect(listener).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2);
    expect(getIsServerSilent()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  // The next request of the tab may be minutes away
  test('Is asked once more ten seconds later, and an answer ends the silence before it is named', async () => {
    const { addServerSilenceListener, fetchClientSettings, getIsServerSilent } = await load();
    const listener = vi.fn();
    addServerSilenceListener(listener);
    answerWithNothing();
    await expect(fetchClientSettings()).rejects.toThrow();

    answerWith(200);
    await vi.advanceTimersByTimeAsync(10 * SECOND_MS - 1);
    expect(getPaths()).toEqual(['/api/client/settings']);
    await vi.advanceTimersByTimeAsync(1);
    expect(getPaths()).toEqual(['/api/client/settings', '/api/client/config']);

    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(getIsServerSilent()).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    // And is asked nothing more
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('Is asked every minute while it is silent, and whoever listens is told when it answers', async () => {
    const { addServerSilenceListener, fetchClientSettings, getIsServerSilent } = await load();
    const listener = vi.fn();
    addServerSilenceListener(listener);
    answerWithNothing();
    await expect(fetchClientSettings()).rejects.toThrow();

    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS);
    // After ten seconds, and then once a minute
    expect(getPaths().filter((path) => path === '/api/client/config')).toHaveLength(3);
    expect(getIsServerSilent()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    answerWith(200);
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(getIsServerSilent()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    const askedCount = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(fetchMock).toHaveBeenCalledTimes(askedCount);
  });

  test.each([500, 502, 503, 504])('A %i is no answer of the server', async (status) => {
    const { fetchClientSettings, getIsServerSilent } = await load();
    answerWith(status, { error: 'unavailable' });

    await expect(fetchClientSettings()).rejects.toMatchObject({ status });
    await vi.advanceTimersByTimeAsync(20 * SECOND_MS + 1);

    expect(getIsServerSilent()).toBe(true);
  });

  test.each([400, 401, 404, 409, 429])('A refusal with %i is an answer: the server is there', async (status) => {
    const { dismissMissed, fetchClientSettings, getIsServerSilent } = await load();
    answerWithNothing();
    await expect(fetchClientSettings()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(20 * SECOND_MS + 1);
    expect(getIsServerSilent()).toBe(true);

    answerWith(status, { error: 'refused' });
    await expect(dismissMissed(7)).rejects.toMatchObject({ status });

    expect(getIsServerSilent()).toBe(false);
  });

  // They are asked while the account is not bound, and a server where the sign-in by launch data is not
  // set up answers that one with a 503 of its own
  test('The requests that sign the account in are not counted', async () => {
    const { exchangeLaunchData, getIsServerSilent } = await load();
    answerWith(503, { error: 'sign-in by launch data is not set up' });

    await expect(exchangeLaunchData('user=1')).rejects.toMatchObject({ status: 503 });
    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(getIsServerSilent()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('A token the server refuses', () => {
  // The tab of the service learns of it by the storage, and binds the account again
  test('Is dropped in whatever tab the refusal is met, and the request fails where nobody binds anew', async () => {
    const { fetchClientSettings } = await load();
    answerWith(401, { error: 'invalid token' });

    await expect(fetchClientSettings()).rejects.toMatchObject({ status: 401 });

    expect(storage.clearJwt.mock.calls).toEqual([[USER_ID]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('The request goes again with the token the attempt to bind has brought', async () => {
    const { dismissMissed, setRebindHandler } = await load();
    const handler = vi.fn(() => {
      storage.jwt = 'new';

      return Promise.resolve(true);
    });
    setRebindHandler(handler);
    fetchMock.mockImplementation((_, init) => Promise.resolve(new Response('{"ok":true}', {
      status: (init.headers as Record<string, string>).Authorization === 'Bearer new' ? 200 : 401,
    })));

    await dismissMissed(7);

    expect(getTokens()).toEqual(['Bearer jwt', 'Bearer new']);
    expect(storage.clearJwt).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test('The request fails when the attempt brings none, or breaks', async () => {
    const { fetchClientSettings, setRebindHandler } = await load();
    answerWith(401, { error: 'invalid token' });

    setRebindHandler(() => Promise.resolve(false));
    await expect(fetchClientSettings()).rejects.toMatchObject({ status: 401 });

    storage.jwt = 'jwt';
    setRebindHandler(() => Promise.reject(new Error('boom')));
    await expect(fetchClientSettings()).rejects.toMatchObject({ status: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('A request whose token has been replaced meanwhile goes again at once, and drops nothing', async () => {
    const { dismissMissed, setRebindHandler } = await load();
    const handler = vi.fn(() => Promise.resolve(false));
    setRebindHandler(handler);
    fetchMock.mockImplementationOnce(() => {
      // Another request has met the refusal first, and the account is bound again
      storage.jwt = 'newer';

      return Promise.resolve(new Response('{"error":"invalid token"}', { status: 401 }));
    });
    fetchMock.mockImplementation(() => Promise.resolve(new Response('{"ok":true}', { status: 200 })));

    await dismissMissed(7);

    expect(getTokens()).toEqual(['Bearer jwt', 'Bearer newer']);
    expect(storage.clearJwt).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  test('A new token that is refused as well is not asked about again', async () => {
    const { fetchClientSettings, setRebindHandler } = await load();
    const handler = vi.fn(() => {
      storage.jwt = 'new';

      return Promise.resolve(true);
    });
    setRebindHandler(handler);
    answerWith(401, { error: 'invalid token' });

    await expect(fetchClientSettings()).rejects.toMatchObject({ status: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
