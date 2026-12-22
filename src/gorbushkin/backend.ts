import { getGlobal } from '../global';

import type {
  GbAutoreplyResult,
  GbClaimRequest,
  GbClientSettings,
  GbFolderUpdate,
  GbIngestMessage,
  GbSpamCheckReport,
  GbStartOutcome,
} from './types';

import { GB_API_URL } from './config';
import { IS_MOBILE } from '../util/browser/windowEnvironment';
import {
  parseApprovedChatIds,
  parseAuthResponse,
  parseAutoreplyStats,
  parseClaimResponse,
  parseClientConfig,
  parseClientSettings,
  parseFolder,
  parseIngestResponse,
  parseRecipientCount,
  parseSpamCheckResponse,
  parseWatchResponse,
} from './parsers';
import { clearJwt, getDeviceId, getJwt } from './storage';

const REQUEST_TIMEOUT_MS = 15000;
// An automatic rebind sends `/login` to the bot when the launch data of the Mini App is not to be had.
// The cooldown keeps a server that rejects fresh tokens from triggering it on every request.
const REBIND_COOLDOWN_MS = 10 * 60 * 1000;
const STATUS_NO_ANSWER = 0;
const STATUS_UNAUTHORIZED = 401;
const STATUS_CONFLICT = 409;
// What a refused start says when the buyer has had the seller's one text already
const REASON_REPEAT = 'repeat';
// The way of asking this client speaks: it keeps a watch, takes one answer at a time, says when it
// begins to write it, and goes to @SpamBot when it is told to. A server that knows no protocols does not
// read the number, and one that knows only the watch never sends anybody to the bot.
const PROTOCOL = 3;

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  // The browser lets the request finish after the page has left the screen or been closed
  shouldOutliveThePage?: true;
  // The two ways to sign in are the only endpoints that work without a JWT
  isPublic?: true;
};

export class GbApiError extends Error {
  // HTTP status, or 0 when there is no usable answer: the server is unreachable or the body breaks the contract
  status: number;

  // Sent with 429, can be fractional
  retryAfterSeconds?: number;

  // A word of the server for the client to act on, where the status alone does not tell
  reason?: string;

  constructor(status: number, message: string, retryAfterSeconds?: number, reason?: string) {
    super(message);
    this.name = 'GbApiError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.reason = reason;
  }
}

let rebindHandler: (() => Promise<boolean>) | undefined;
let rebindPromise: Promise<boolean> | undefined;
let lastRebindAt: number | undefined;

// The binding flow calls this module itself, so it is plugged in from the outside
export function setRebindHandler(handler: () => Promise<boolean>) {
  rebindHandler = handler;
}

export async function exchangeAuthToken(token: string) {
  const payload = await request(`/api/auth/${encodeURIComponent(token)}`, { isPublic: true });
  return ensureParsed(parseAuthResponse(payload));
}

// The launch data of the bot's Mini App, as Telegram signed it for this account
export async function exchangeLaunchData(launchData: string) {
  const payload = await request('/api/client/auth', {
    method: 'POST',
    body: { init_data: launchData },
    isPublic: true,
  });
  return ensureParsed(parseAuthResponse(payload));
}

export async function fetchClientConfig() {
  return ensureParsed(parseClientConfig(await request('/api/client/config')));
}

export async function fetchClientSettings() {
  return ensureParsed(parseClientSettings(await request('/api/client/settings')));
}

export async function saveClientSettings(settings: GbClientSettings) {
  // "Not asked about the folder yet" is not an answer to save. A body without the switch keeps what the
  // server has, which is what a save of the hours or of another switch should do to it.
  const { folder_enabled: isFolderEnabled, ...rest } = settings;
  const body = typeof isFolderEnabled === 'boolean' ? settings : rest;

  const payload = await request('/api/client/settings', { method: 'PUT', body });
  return ensureParsed(parseClientSettings(payload));
}

// What the server keeps about the folder of the answers
export async function fetchFolder() {
  return ensureParsed(parseFolder(await request('/api/client/folder')));
}

// Answers with the folder as it stands after the report, what other browsers of the seller reported included
export async function updateFolder(update: GbFolderUpdate) {
  const payload = await request('/api/client/folder', { method: 'POST', body: update });
  return ensureParsed(parseFolder(payload));
}

export async function claimAutoreply(claim: GbClaimRequest) {
  const payload = await request('/api/client/autoreply/claim', {
    method: 'POST',
    body: {
      device_id: getDeviceId(),
      protocol: PROTOCOL,
      bot_message_id: claim.bot_message_id,
      links: claim.links,
      missed_watch: claim.missed_watch,
    },
  });
  return ensureParsed(parseClaimResponse(payload));
}

// The sign of life of a client that can answer now. The server answers with what waits for it.
// The server is told what kind of client this is, for what the bot tells the seller: a page in a phone
// stops answering once it is off the screen, and one on a computer goes on in a hidden tab.
export async function keepWatch(isHidden = false) {
  const payload = await request('/api/client/autoreply/watch', {
    method: 'POST',
    body: {
      device_id: getDeviceId(), protocol: PROTOCOL, mobile: IS_MOBILE, hidden: isHidden,
    },
    // A page that leaves the screen says so on its way out. Only that request is marked: no browser is
    // known to refuse the mark, and none is trusted with every sign of life of every client.
    ...(isHidden && { shouldOutliveThePage: true as const }),
  });
  return ensureParsed(parseWatchResponse(payload));
}

// What @SpamBot said, for the server that has sent this client to ask. Nothing when the server waits
// for no such word: another device has told it, or it has stopped waiting.
export async function reportSpamCheck(report: GbSpamCheckReport) {
  try {
    const payload = await request('/api/client/autoreply/spam-check', {
      method: 'POST',
      body: { device_id: getDeviceId(), ...report },
    });
    return ensureParsed(parseSpamCheckResponse(payload));
  } catch (err) {
    if (err instanceof GbApiError && err.status === STATUS_CONFLICT) return undefined;

    throw err;
  }
}

// The seller's "no" to what came while nobody was answering, in the watch the question was put in
export async function dismissMissed(watch: number) {
  await request('/api/client/autoreply/missed', { method: 'POST', body: { watch } });
}

// "I am writing this answer now", said before its first message goes, with the buyer it goes to: the
// server keeps the list of those the seller's one text has gone to, and knows a buyer by the id Telegram
// gives them. Safe to send again after a lost response.
export async function startAutoreply(notificationId: number, attempt: number, peerId: string): Promise<GbStartOutcome> {
  try {
    await request('/api/client/autoreply/start', {
      method: 'POST',
      body: { notification_id: notificationId, attempt, peer_id: Number(peerId) },
    });
    return 'begun';
  } catch (err) {
    if (err instanceof GbApiError && err.status === STATUS_CONFLICT) {
      return err.reason === REASON_REPEAT ? 'repeat' : 'left';
    }

    throw err;
  }
}

// How many buyers the one text of the seller has gone to. A server that keeps no such list answers 404.
export async function fetchRecipientCount() {
  return ensureParsed(parseRecipientCount(await request('/api/client/autoreply/recipients')));
}

// Empties that list: everybody gets the text again
export async function clearRecipients() {
  await request('/api/client/autoreply/recipients/clear', { method: 'POST' });
}

// The server answers a repeated report the same way, so it is safe to send again after a lost response
export async function reportAutoreplyResult(result: GbAutoreplyResult) {
  await request('/api/client/autoreply/result', { method: 'POST', body: result });
}

// A server that is older than the count answers 404
export async function fetchAutoreplyStats() {
  return ensureParsed(parseAutoreplyStats(await request('/api/client/autoreply/stats')));
}

export async function fetchApprovedIngestChats(chatIds: number[]) {
  const payload = await request('/api/client/ingest/chats', { method: 'POST', body: { chat_ids: chatIds } });
  return ensureParsed(parseApprovedChatIds(payload));
}

// After 429 (`retryAfterSeconds`), 502 or no answer the same batch can go again: the server drops repeats
export async function sendIngestMessages(messages: GbIngestMessage[]) {
  const payload = await request('/api/client/ingest', { method: 'POST', body: { messages } });
  return ensureParsed(parseIngestResponse(payload));
}

async function request(path: string, options: RequestOptions = {}, isRetry = false): Promise<unknown> {
  if (!GB_API_URL) throw new GbApiError(STATUS_NO_ANSWER, '`VITE_GB_API_URL` is not set');

  const {
    method = 'GET', body, isPublic, shouldOutliveThePage,
  } = options;
  const { currentUserId } = getGlobal();
  const jwt = !isPublic && currentUserId ? getJwt(currentUserId) : undefined;
  if (!isPublic && !jwt) throw new GbApiError(STATUS_UNAUTHORIZED, 'Not bound to the bot');

  const headers: Record<string, string> = {};
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(`${GB_API_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      keepalive: shouldOutliveThePage,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new GbApiError(STATUS_NO_ANSWER, err instanceof Error ? err.message : 'Network error');
  }

  const payload = await readPayload(response);

  if (response.status === STATUS_UNAUTHORIZED && jwt && currentUserId && !isRetry) {
    // A parallel request may have replaced the rejected token already
    const storedJwt = getJwt(currentUserId);
    if (storedJwt === jwt) clearJwt();

    const hasNewJwt = Boolean(storedJwt && storedJwt !== jwt) || await rebindOnce();
    if (hasNewJwt) return request(path, options, true);
  }

  if (!response.ok) {
    const { error, retry_after_seconds: retryAfterSeconds, reason } = (payload || {}) as Record<string, unknown>;
    throw new GbApiError(
      response.status,
      typeof error === 'string' && error ? error : response.statusText,
      typeof retryAfterSeconds === 'number' ? retryAfterSeconds : undefined,
      typeof reason === 'string' ? reason : undefined,
    );
  }

  return payload;
}

async function readPayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function rebindOnce() {
  if (!rebindHandler) return Promise.resolve(false);
  if (rebindPromise) return rebindPromise;
  if (lastRebindAt !== undefined && Date.now() - lastRebindAt < REBIND_COOLDOWN_MS) return Promise.resolve(false);

  lastRebindAt = Date.now();
  rebindPromise = rebindHandler().catch(() => false).finally(() => {
    rebindPromise = undefined;
  });

  return rebindPromise;
}

function ensureParsed<T>(parsed: T | undefined) {
  if (parsed === undefined) throw new GbApiError(STATUS_NO_ANSWER, 'Unexpected server response');

  return parsed;
}
