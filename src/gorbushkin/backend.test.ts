import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientSettings } from './types';

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

vi.mock('../global', () => ({ getGlobal: () => ({ currentUserId: '1000' }) }));
vi.mock('./config', () => ({ GB_API_URL: 'https://api.example' }));
vi.mock('./storage', () => ({
  clearJwt: () => {},
  getDeviceId: () => 'device',
  getJwt: () => 'jwt',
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
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Saving the settings', () => {
  // A body without the switch keeps what the server has
  test('Sends no answer about the folder for a seller who has not given one', async () => {
    const { saveClientSettings } = await import('./backend');
    answerWith(JSON.stringify(SETTINGS).replace('{', '{"folder_enabled":null,'));

    const saved = await saveClientSettings({ ...SETTINGS, folder_enabled: 'unasked' });

    const { url, method, body } = getSent();
    expect(url).toBe('https://api.example/api/client/settings');
    expect(method).toBe('PUT');
    expect(body).toEqual(SETTINGS);
    expect(body && 'folder_enabled' in body).toBe(false);
    expect(saved.folder_enabled).toBe('unasked');
  });

  test.each([true, false])('Sends the seller’s answer about the folder: %s', async (isFolderEnabled) => {
    const { saveClientSettings } = await import('./backend');
    answerWith(JSON.stringify({ ...SETTINGS, folder_enabled: isFolderEnabled }));

    const saved = await saveClientSettings({ ...SETTINGS, folder_enabled: isFolderEnabled });

    expect(getSent().body).toEqual({ ...SETTINGS, folder_enabled: isFolderEnabled });
    expect(saved.folder_enabled).toBe(isFolderEnabled);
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
