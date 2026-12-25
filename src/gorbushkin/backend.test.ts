import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientSettings } from './types';

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const storage = vi.hoisted(() => ({
  jwt: 'jwt',
  clearJwt: vi.fn(),
  removeJwt: vi.fn(),
}));

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: '1000' }) }));
vi.mock('./config', () => ({ GB_API_URL: 'https://api.example' }));
vi.mock('./storage', () => ({
  clearJwt: storage.clearJwt,
  getDeviceId: () => 'device',
  getJwt: () => storage.jwt,
  removeJwt: storage.removeJwt,
}));

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
  ingest_enabled: false,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'week',
    week: { from: '09:00', to: '22:00' },
    days: {
      mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY,
    },
  },
};

function answerWith(body: string, status = 200) {
  fetchMock.mockResolvedValue(new Response(body, { status, headers: { 'Content-Type': 'application/json' } }));
}

// What the last request carried, as the server reads it
function getSent() {
  const [url, init] = fetchMock.mock.lastCall!;

  return {
    url,
    method: init.method,
    body: typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined,
  };
}

beforeEach(() => {
  // A server that fails is asked again some seconds later (`backendSilence.test.ts`). No case here waits
  // that long, and none is to be asked after it has ended.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  storage.jwt = 'jwt';
  storage.clearJwt.mockReset();
  storage.removeJwt.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Saving the settings', () => {
  // A body without the switch keeps what the server has
  test('Sends no answer about the folder for a seller who has not given one', async () => {
    const { saveClientSettings } = await import('./backend');
    answerWith(JSON.stringify(SETTINGS).replace('{', '{"folder_enabled":null,'));

    const saved = await saveClientSettings({ ...SETTINGS, folder_enabled: 'unasked' }, ['schedule', 'timezone']);

    const { url, method, body } = getSent();
    expect(url).toBe('https://api.example/api/client/settings');
    expect(method).toBe('PUT');
    expect(body).toEqual({ ...SETTINGS, only: ['schedule', 'timezone'] });
    expect(body && 'folder_enabled' in body).toBe(false);
    expect(saved.folder_enabled).toBe('unasked');
  });

  // The page sends everything it remembers, and it remembers what it read minutes ago. A save of the
  // hours from such a page switched the answers back on after the seller had switched them off elsewhere.
  test('Names what the seller has changed: the server keeps the rest as it has it', async () => {
    const { saveClientSettings } = await import('./backend');
    answerWith(JSON.stringify({ ...SETTINGS, autoreply_enabled: false }));

    const saved = await saveClientSettings(SETTINGS, ['schedule', 'timezone']);

    // The switch goes as the page remembers it, for a server that knows no such list, and is not named
    expect(getSent().body).toEqual({ ...SETTINGS, only: ['schedule', 'timezone'] });
    expect(saved.autoreply_enabled).toBe(false);
  });

  // Named without a value, it would be taken as emptied
  test('Names no setting that the body does not hold', async () => {
    const { saveClientSettings } = await import('./backend');
    answerWith(JSON.stringify(SETTINGS));

    await saveClientSettings(
      { ...SETTINGS, folder_enabled: 'unasked' },
      ['autoreply_enabled', 'folder_enabled', 'autoreply_mode', 'autoreply_text', 'autoreply_text_repeat_hours'],
    );

    expect(getSent().body).toEqual({ ...SETTINGS, only: ['autoreply_enabled'] });
  });

  test.each([true, false])('Sends the seller’s answer about the folder: %s', async (isFolderEnabled) => {
    const { saveClientSettings } = await import('./backend');
    answerWith(JSON.stringify({ ...SETTINGS, folder_enabled: isFolderEnabled }));

    const saved = await saveClientSettings({ ...SETTINGS, folder_enabled: isFolderEnabled }, ['folder_enabled']);

    expect(getSent().body).toEqual({ ...SETTINGS, folder_enabled: isFolderEnabled, only: ['folder_enabled'] });
    expect(saved.folder_enabled).toBe(isFolderEnabled);
  });
});

// The seller deleted the account on the site, and the client he had left open went on answering buyers
// with a token that is good for months
describe('An account that was deleted on the site', () => {
  const DELETED = '{"error":"the account is deleted","reason":"account_deleted"}';

  test('Has its token dropped at the refusal, with nothing left that says it was bound', async () => {
    const { fetchClientSettings } = await import('./backend');
    answerWith(DELETED, 403);

    await expect(fetchClientSettings()).rejects.toMatchObject({
      status: 403, message: 'the account is deleted', reason: 'account_deleted',
    });

    expect(storage.removeJwt).toHaveBeenCalledWith('1000');
    // Not the way a refused token goes: that one is tried for again, and nobody asked for this account
    expect(storage.clearJwt).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('A token another tab has put in its place meanwhile is left alone', async () => {
    const { fetchClientSettings } = await import('./backend');
    fetchMock.mockImplementation(() => {
      // The seller has connected the bot again in another tab while the request was on its way
      storage.jwt = 'new-jwt';

      return Promise.resolve(new Response(DELETED, { status: 403 }));
    });

    await expect(fetchClientSettings()).rejects.toMatchObject({ status: 403 });
    expect(storage.removeJwt).not.toHaveBeenCalled();
  });

  test.each([
    ['another refusal with the same status', '{"error":"forbidden"}', 403],
    ['the same word with another status', DELETED, 400],
  ])('The token stays at %s', async (_, body, status) => {
    const { fetchClientSettings } = await import('./backend');
    answerWith(body, status);

    await expect(fetchClientSettings()).rejects.toMatchObject({ status });
    expect(storage.removeJwt).not.toHaveBeenCalled();
  });

  test('A request that goes with no token drops none', async () => {
    const { exchangeLaunchData } = await import('./backend');
    answerWith(DELETED, 403);

    await expect(exchangeLaunchData('launch-data')).rejects.toMatchObject({ status: 403, reason: 'account_deleted' });
    expect(storage.removeJwt).not.toHaveBeenCalled();
  });
});

describe('A link of /login', () => {
  const TOKEN = '{"token":"jwt","telegram_user_id":1000}';

  test('Is exchanged as the seller\'s own', async () => {
    const { exchangeAuthToken } = await import('./backend');
    answerWith(TOKEN);

    await exchangeAuthToken('one time/1');

    expect(getSent().url).toBe('https://api.example/api/auth/one%20time%2F1');
  });

  // Such a link must not bring back an account that was deleted on the site
  test('Is told apart when the client wrote /login by itself', async () => {
    const { exchangeAuthToken } = await import('./backend');
    answerWith(TOKEN);

    await exchangeAuthToken('one-time', true);

    expect(getSent().url).toBe('https://api.example/api/auth/one-time?unasked=1');
  });
});

describe('Saving what an answer is made of', () => {
  test('Sends the mode and the text along with whatever else is saved', async () => {
    const { saveClientSettings } = await import('./backend');
    const settings = { ...SETTINGS, autoreply_mode: 'text' as const, autoreply_text: 'Всё в наличии' };
    answerWith(JSON.stringify(settings));

    const saved = await saveClientSettings(settings, ['autoreply_mode', 'autoreply_text']);

    expect(getSent().body).toEqual({ ...settings, only: ['autoreply_mode', 'autoreply_text'] });
    expect(saved).toEqual(settings);
  });

  // A body that names no mode keeps what the server has, as it does with the folder
  test('Sends neither for settings that came from a server that knows no such choice', async () => {
    const { saveClientSettings } = await import('./backend');
    answerWith(JSON.stringify(SETTINGS));

    await saveClientSettings(SETTINGS, ['autoreply_mode', 'autoreply_text', 'autoreply_text_repeat_hours']);

    const { body } = getSent();
    expect(body && 'autoreply_mode' in body).toBe(false);
    expect(body && 'autoreply_text' in body).toBe(false);
    expect(body?.only).toEqual([]);
  });
});

describe('Folder of the answers on the server', () => {
  test('Is read as the server keeps it', async () => {
    const { fetchFolder } = await import('./backend');
    answerWith('{"folder_id":null,"chats":[]}');

    expect(await fetchFolder()).toEqual({ chats: [] });
    expect(getSent()).toEqual({ url: 'https://api.example/api/client/folder', method: 'GET', body: undefined });
  });

  test('Answers a report with the folder as it stands after it', async () => {
    const { updateFolder } = await import('./backend');
    const chat = { chat_id: 701, added_at: 1796630400, in_telegram: true };
    answerWith(JSON.stringify({ folder_id: 2, chats: [chat] }));

    const update = { folder_id: 2, chats: [{ chat_id: 701, in_telegram: true, fresh: true as const }] };
    expect(await updateFolder(update)).toEqual({ folder_id: 2, chats: [chat] });
    expect(getSent()).toEqual({ url: 'https://api.example/api/client/folder', method: 'POST', body: update });
  });

  test('Is not taken from an answer that breaks the contract', async () => {
    const { fetchFolder } = await import('./backend');
    answerWith('{"folder_id":1,"chats":[]}');

    await expect(fetchFolder()).rejects.toMatchObject({ name: 'GbApiError', status: 0 });
  });

  test('Passes on a refusal of the server', async () => {
    const { updateFolder } = await import('./backend');
    answerWith('{"error":"too many chats"}', 400);

    await expect(updateFolder({ chats: [] })).rejects.toMatchObject({ status: 400, message: 'too many chats' });
  });
});

describe('Answers of the server about the requests', () => {
  const TASK = {
    notification_id: 1,
    author_link: 'https://t.me/buyer',
    message_link: 'https://t.me/c/1993415687/55',
    text: 'iPhone 17 Pro 256 — 95 000',
    source_text: 'куплю 17 pro 256',
    author_fingerprint: '',
    attempt: 2,
  };

  test('A claim names the device, the way of asking and the message of the bot', async () => {
    answerWith(JSON.stringify({ tasks: [TASK], reason: '' }));
    const { claimAutoreply } = await import('./backend');

    const response = await claimAutoreply({ bot_message_id: 4821, links: [TASK.message_link] });

    expect(getSent()).toEqual({
      url: 'https://api.example/api/client/autoreply/claim',
      method: 'POST',
      body: {
        device_id: 'device', protocol: 3, bot_message_id: 4821, links: [TASK.message_link],
      },
    });
    expect(response.tasks).toEqual([TASK]);
  });

  // The server refuses a claim that names more, and the requests of that message would never be asked for
  test('A claim names no more links than the server takes: the first thirty-two', async () => {
    answerWith(JSON.stringify({ tasks: [], reason: '' }));
    const { claimAutoreply } = await import('./backend');
    const links = Array.from({ length: 40 }, (_, i) => `https://t.me/c/1993415687/${i + 1}`);

    await claimAutoreply({ bot_message_id: 4821, links });

    expect(getSent().body?.links).toEqual(links.slice(0, 32));
  });

  test('A pause comes with its cause when it is the wait Telegram has named', async () => {
    const paused = { reason: 'paused', paused_until: '2026-12-23T10:05:00Z', paused_by: 'flood_wait' };
    const { claimAutoreply, keepWatch, reportSpamCheck } = await import('./backend');

    answerWith(JSON.stringify({ tasks: [], ...paused }));
    expect((await claimAutoreply({})).paused_by).toBe('flood_wait');

    answerWith(JSON.stringify({ live: 0, ...paused }));
    expect((await keepWatch()).paused_by).toBe('flood_wait');

    answerWith(JSON.stringify({ tasks: [], retry: 0, ...paused }));
    expect((await reportSpamCheck({ status: 'open', premium: false }))?.paused_by).toBe('flood_wait');

    // A cause this client does not know is the pause it knows
    answerWith(JSON.stringify({ live: 0, ...paused, paused_by: 'moderation' }));
    expect((await keepWatch()).paused_by).toBeUndefined();
    answerWith(JSON.stringify({ live: 0, reason: 'paused', paused_until: paused.paused_until }));
    expect((await keepWatch()).paused_by).toBeUndefined();
  });

  test('A claim for what came while nobody was answering names the watch the seller agreed in', async () => {
    answerWith(JSON.stringify({ tasks: [], reason: 'missed' }));
    const { claimAutoreply } = await import('./backend');

    expect((await claimAutoreply({ missed_watch: 7 })).reason).toBe('missed');
    expect(getSent().body).toEqual({ device_id: 'device', protocol: 3, missed_watch: 7 });
  });

  test('The sign of life brings what waits and what was missed', async () => {
    const missed = {
      watch: 7, since: '2026-12-09T10:05:00Z', since_seconds: 3600, total: 12, recent: 2, window_seconds: 900,
    };
    answerWith(JSON.stringify({
      reason: '', watch: 7, live: 3, missed,
    }));
    const { keepWatch } = await import('./backend');

    expect(await keepWatch()).toEqual({
      reason: '', live: 3, paused_until: undefined, missed,
    });
    expect(getSent()).toEqual({
      url: 'https://api.example/api/client/autoreply/watch',
      method: 'POST',
      // The way of asking tells the server that this client can be sent to @SpamBot. The rest is for what
      // the bot tells the seller: the kind of the client, and whether its page is on the screen.
      body: {
        device_id: 'device', protocol: 3, mobile: false, hidden: false,
      },
    });
    // An ordinary sign of life is an ordinary request
    expect(fetchMock.mock.lastCall![1].keepalive).toBeUndefined();

    answerWith(JSON.stringify({ reason: '', watch: 7, live: 0 }));
    await keepWatch(true);
    expect(getSent().body).toEqual({
      device_id: 'device', protocol: 3, mobile: false, hidden: true,
    });
    // A page that leaves the screen says so on its way out, and the browser must let that request finish
    expect(fetchMock.mock.lastCall![1].keepalive).toBe(true);
  });

  test('A claim and a sign of life can send the client to @SpamBot', async () => {
    const { claimAutoreply, keepWatch } = await import('./backend');

    answerWith(JSON.stringify({ tasks: [], reason: 'spam_check' }));
    expect((await claimAutoreply({})).reason).toBe('spam_check');

    answerWith(JSON.stringify({ reason: 'spam_check', live: 0 }));
    expect((await keepWatch()).reason).toBe('spam_check');
  });

  test('The word of @SpamBot goes to the server with the device, and brings what the server has decided', async () => {
    answerWith(JSON.stringify({
      tasks: [], reason: 'paused', paused_until: '2026-12-22T21:16:00Z', retry: 0,
    }));
    const { reportSpamCheck } = await import('./backend');
    const report = {
      status: 'limited' as const, limited_until: '2026-12-22T21:16:00.000Z', premium: false, detail: 'Limited until…',
    };

    expect(await reportSpamCheck(report)).toEqual({
      reason: 'paused', paused_until: '2026-12-22T21:16:00Z', retry: 0,
    });
    expect(getSent()).toEqual({
      url: 'https://api.example/api/client/autoreply/spam-check',
      method: 'POST',
      body: { device_id: 'device', ...report },
    });
  });

  test('The word of @SpamBot brings the number of the answers that go again', async () => {
    answerWith(JSON.stringify({ tasks: [], reason: '', retry: 3 }));
    const { reportSpamCheck } = await import('./backend');

    expect(await reportSpamCheck({ status: 'open', premium: true, detail: '' })).toEqual({
      reason: '', paused_until: undefined, retry: 3,
    });
  });

  test('A server that waits for no word of @SpamBot is no error', async () => {
    answerWith(JSON.stringify({ error: 'nobody was told to ask the bot' }), 409);
    const { reportSpamCheck } = await import('./backend');

    expect(await reportSpamCheck({ status: 'failed', premium: false, detail: 'NO_ANSWER' })).toBeUndefined();
  });

  test('A word of @SpamBot the server could not take is an error', async () => {
    answerWith(JSON.stringify({ error: 'internal error' }), 500);
    const { reportSpamCheck } = await import('./backend');

    await expect(reportSpamCheck({ status: 'open', premium: false })).rejects.toMatchObject({ status: 500 });
  });

  test('The seller\'s no names the watch the question was put in', async () => {
    answerWith(JSON.stringify({ ok: true }));
    const { dismissMissed } = await import('./backend');

    await dismissMissed(7);

    expect(getSent()).toEqual({
      url: 'https://api.example/api/client/autoreply/missed', method: 'POST', body: { watch: 7 },
    });
  });

  test('The word that an answer is being written names the notification and its taking', async () => {
    answerWith(JSON.stringify({ ok: true }));
    const { startAutoreply } = await import('./backend');

    expect(await startAutoreply(1, 2, '777')).toBe('begun');
    // The buyer goes as the number Telegram knows them by: the server keeps its list by it
    expect(getSent()).toEqual({
      url: 'https://api.example/api/client/autoreply/start',
      method: 'POST',
      body: { notification_id: 1, attempt: 2, peer_id: 777 },
    });
  });

  test('An answer that is not this device\'s any more is no failure', async () => {
    answerWith(JSON.stringify({ error: 'the answer is not this device\'s to write' }), 409);
    const { startAutoreply } = await import('./backend');

    expect(await startAutoreply(1, 2, '777')).toBe('left');
  });

  test('A buyer who has had the one text already is told apart from an answer that left', async () => {
    answerWith(JSON.stringify({ error: 'the buyer has had the text', reason: 'repeat' }), 409);
    const { startAutoreply } = await import('./backend');

    expect(await startAutoreply(1, 2, '777')).toBe('repeat');
  });

  test('A refusal for a reason the client does not know is an answer that left', async () => {
    answerWith(JSON.stringify({ error: 'no', reason: 'something_new' }), 409);
    const { startAutoreply } = await import('./backend');

    expect(await startAutoreply(1, 2, '777')).toBe('left');
  });

  test('A server that could not tell is a failure: nothing is written on its silence', async () => {
    answerWith(JSON.stringify({ error: 'internal error' }), 500);
    const { startAutoreply } = await import('./backend');

    await expect(startAutoreply(1, 2, '777')).rejects.toThrow();
  });

  // A word about a repeat counts only with the refusal it comes with
  test('A failure that names a repeat is still a failure', async () => {
    answerWith(JSON.stringify({ error: 'internal error', reason: 'repeat' }), 500);
    const { startAutoreply } = await import('./backend');

    await expect(startAutoreply(1, 2, '777')).rejects.toThrow();
  });

  test('A report names the taking it is about', async () => {
    answerWith(JSON.stringify({ ok: true }));
    const { reportAutoreplyResult } = await import('./backend');

    await reportAutoreplyResult({ notification_id: 1, status: 'sent', attempt: 2 });

    expect(getSent().body).toEqual({ notification_id: 1, status: 'sent', attempt: 2 });
  });

  test('A report of a wait Telegram has asked for names how long this client holds its answers', async () => {
    answerWith(JSON.stringify({ ok: true }));
    const { reportAutoreplyResult } = await import('./backend');

    await reportAutoreplyResult({
      notification_id: 1, status: 'flood_wait', detail: 'FLOOD_WAIT_300', attempt: 2, wait_seconds: 300,
    });

    expect(getSent().body).toEqual({
      notification_id: 1, status: 'flood_wait', detail: 'FLOOD_WAIT_300', attempt: 2, wait_seconds: 300,
    });
  });
});

describe('A token in place of the one that is kept', () => {
  test('Is asked for with that token, and with nothing else', async () => {
    answerWith(JSON.stringify({ token: 'fresh', telegram_user_id: 1000 }));
    const { renewAuthToken } = await import('./backend');

    expect(await renewAuthToken()).toEqual({ token: 'fresh', telegram_user_id: 1000 });

    const [url, init] = fetchMock.mock.lastCall!;
    expect(url).toBe('https://api.example/api/client/auth/renew');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt');
  });

  test.each([404, 405])('A server that renews none answers %i, a failure of this request alone', async (status) => {
    answerWith(JSON.stringify({ error: 'not found' }), status);
    const { renewAuthToken } = await import('./backend');

    await expect(renewAuthToken()).rejects.toMatchObject({ status });
  });

  test('An answer that is no token is none', async () => {
    answerWith(JSON.stringify({ ok: true }));
    const { renewAuthToken } = await import('./backend');

    await expect(renewAuthToken()).rejects.toMatchObject({ status: 0 });
  });
});

describe('The list of those the one text has gone to', () => {
  test('Is counted by the server', async () => {
    answerWith(JSON.stringify({ count: 12 }));
    const { fetchRecipientCount } = await import('./backend');

    expect(await fetchRecipientCount()).toBe(12);
    expect(getSent()).toEqual({
      url: 'https://api.example/api/client/autoreply/recipients', method: 'GET', body: undefined,
    });
  });

  test('An empty list is a count too', async () => {
    answerWith(JSON.stringify({ count: 0 }));
    const { fetchRecipientCount } = await import('./backend');

    expect(await fetchRecipientCount()).toBe(0);
  });

  test.each([
    ['a server that keeps no such list', JSON.stringify({ error: 'not found' }), 404],
    ['an answer without the count', JSON.stringify({ ok: true }), 200],
    ['a count that is no number', JSON.stringify({ count: '12' }), 200],
    ['a count below nothing', JSON.stringify({ count: -1 }), 200],
  ])('Is not told by %s', async (_, body, status) => {
    answerWith(body, status);
    const { fetchRecipientCount } = await import('./backend');

    await expect(fetchRecipientCount()).rejects.toThrow();
  });

  test('Is emptied by a request that carries nothing but the seller', async () => {
    answerWith(JSON.stringify({ ok: true, removed: 12 }));
    const { clearRecipients } = await import('./backend');

    await clearRecipients();

    expect(getSent()).toEqual({
      url: 'https://api.example/api/client/autoreply/recipients/clear', method: 'POST', body: undefined,
    });
    expect(new Headers(fetchMock.mock.lastCall![1].headers).get('Authorization')).toBe('Bearer jwt');
  });

  test('A server that did not empty it is a failure', async () => {
    answerWith(JSON.stringify({ error: 'internal error' }), 500);
    const { clearRecipients } = await import('./backend');

    await expect(clearRecipients()).rejects.toThrow();
  });
});

describe('The list of the users of the client', () => {
  const USER = {
    telegram_user_id: 1001, first_name: 'Иван', last_name: '', username: 'ivan', online: true, seen_at: 1798200000,
    first_seen_at: 1796630400, paid: false, autoreply: { enabled: false, reason: 'disabled' }, sent_today: 0,
  };

  test('Is asked for with nothing but the token of the admin', async () => {
    answerWith(JSON.stringify({ online_seconds: 180, users: [USER] }));
    const { fetchClientUsers } = await import('./backend');

    expect(await fetchClientUsers()).toEqual({ online_seconds: 180, users: [USER] });
    expect(getSent()).toEqual({ url: 'https://api.example/api/client/users', method: 'GET', body: undefined });
    expect(new Headers(fetchMock.mock.lastCall![1].headers).get('Authorization')).toBe('Bearer jwt');
  });

  // The word of a refusal alone takes no token away: the account is bound, and is no admin's
  test('Is refused to whoever is no admin, who stays bound', async () => {
    answerWith(JSON.stringify({ error: 'the list of the users is for the admins' }), 403);
    const { fetchClientUsers } = await import('./backend');

    await expect(fetchClientUsers()).rejects.toMatchObject({ status: 403 });
    expect(storage.removeJwt).not.toHaveBeenCalled();
    expect(storage.clearJwt).not.toHaveBeenCalled();
  });

  test('An answer that is no list is none', async () => {
    answerWith(JSON.stringify({ users: 'many' }));
    const { fetchClientUsers } = await import('./backend');

    await expect(fetchClientUsers()).rejects.toMatchObject({ status: 0 });
  });
});
