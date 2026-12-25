import { getGlobal } from '../global';

import type {
  GbAutoreplyResult,
  GbClaimRequest,
  GbClientSettings,
  GbFolderUpdate,
  GbIngestMessage,
  GbSettingsField,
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
  parseClientUsers,
  parseFolder,
  parseIngestResponse,
  parseRecipientCount,
  parseSpamCheckResponse,
  parseWatchResponse,
} from './parsers';
import {
  clearJwt, getDeviceId, getJwt, removeJwt,
} from './storage';

const REQUEST_TIMEOUT_MS = 15000;
const STATUS_NO_ANSWER = 0;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;
const STATUS_CONFLICT = 409;
// From here on the status is not the server's word about the request: the server is down, or what stands
// in front of it could not reach it
const STATUS_SERVER_FAILURE = 500;
// How long the server may give no answer before the page says so. A request is waited for for fifteen
// seconds, so one that timed out and the next one that failed are that long apart.
const SILENCE_MS = 20000;
// One request that got lost says little, and the next one may be minutes away: a tab that does not run
// the service asks the server only when something changes. So the server is asked once more after this
// long, about nothing: an answer ends the silence before the page has named it.
const SILENCE_PROBE_DELAY_MS = 10000;
// And then this often until it answers, so that the page stops saying that it does not within a minute
// of its return
const SILENCE_PROBE_GAP_MS = 60000;
// How many links of a message the server looks at. It used to refuse a claim that named more.
const CLAIM_LINK_LIMIT = 32;
// What a refused start says when the buyer has had the seller's one text already
const REASON_REPEAT = 'repeat';
// What the server says to every request of an account that was deleted on the site
export const REASON_ACCOUNT_DELETED = 'account_deleted';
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

const silenceListeners = new Set<NoneToVoidFunction>();

let rebindHandler: (() => Promise<boolean>) | undefined;
// `performance.now()` since which no request has had an answer of the server
let silentSince: number | undefined;
let silenceTimeout: number | undefined;
let silenceProbeTimeout: number | undefined;

// What binds the account again after a refused token (`autoBinding.ts`) calls this module itself, so it
// is plugged in from the outside. It answers whether a new token is there for the request to go again.
export function setRebindHandler(handler: () => Promise<boolean>) {
  rebindHandler = handler;
}

// Whether the server has been giving no answer for long enough to say so. Every tab counts by its own
// requests: the one of the service by the signs of life, any other by what its bar reads.
export function getIsServerSilent() {
  return silentSince !== undefined && performance.now() - silentSince >= SILENCE_MS;
}

export function addServerSilenceListener(listener: NoneToVoidFunction) {
  silenceListeners.add(listener);

  return () => {
    silenceListeners.delete(listener);
  };
}

// `isUnasked`: the link is of a `/login` the client wrote to the bot by itself, to get back a binding
// the server had refused. The server is told so: a link the seller asked for brings back an account
// that was deleted on the site, and one he did not ask for must not.
export async function exchangeAuthToken(token: string, isUnasked = false) {
  const path = `/api/auth/${encodeURIComponent(token)}${isUnasked ? '?unasked=1' : ''}`;
  return ensureParsed(parseAuthResponse(await request(path, { isPublic: true })));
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

// A token in place of the one the request goes with, valid for as long again. A server that renews no
// tokens answers 404 or 405, and one that does refuses an account that was deleted with 403.
export async function renewAuthToken() {
  return ensureParsed(parseAuthResponse(await request('/api/client/auth/renew', { method: 'POST' })));
}

export async function fetchClientConfig() {
  return ensureParsed(parseClientConfig(await request('/api/client/config')));
}

export async function fetchClientSettings() {
  return ensureParsed(parseClientSettings(await request('/api/client/settings')));
}

// `fields` are the settings the seller has changed with this save. The page sends all of them, as it
// remembers them, and it remembers them from its last reading, up to minutes ago: the answers may have
// been switched off since, by the button under a message of the bot or in another browser, and a save of
// the hours from such a page switched them back on behind the seller's back. The server takes the named
// ones and keeps the rest as it has them. One that knows no such list takes the whole body, as before.
export async function saveClientSettings(settings: GbClientSettings, fields: GbSettingsField[]) {
  // "Not asked about the folder yet" is not an answer to save. A body without the switch keeps what the
  // server has, which is what a save of the hours or of another switch should do to it.
  const { folder_enabled: isFolderEnabled, ...rest } = settings;
  const kept: Partial<GbClientSettings> = typeof isFolderEnabled === 'boolean' ? settings : rest;
  // A setting the body does not hold is not named either: named, it would be taken as emptied
  const only = fields.filter((field) => kept[field] !== undefined);

  const payload = await request('/api/client/settings', { method: 'PUT', body: { ...kept, only } });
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
      // The request of a message is found by any of its links, so the first ones do. What they do not
      // name stays among the requests that wait, which the server counts at every sign of life.
      links: claim.links?.slice(0, CLAIM_LINK_LIMIT),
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

// Everybody who has signed in to the client. The server gives it to its admins (`is_admin` of the config)
// and answers 403 to the rest.
export async function fetchClientUsers() {
  return ensureParsed(parseClientUsers(await request('/api/client/users')));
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
    if (!isPublic) noteSilence();
    throw new GbApiError(STATUS_NO_ANSWER, err instanceof Error ? err.message : 'Network error');
  }

  // The two ways to sign in are left out: they are asked only while the account is not bound, when the
  // page speaks of the binding, and a server where the sign-in by launch data is not set up answers
  // that one with a 503 of its own.
  if (!isPublic) {
    // A refusal is an answer too: the server is there
    if (response.status >= STATUS_SERVER_FAILURE) {
      noteSilence();
    } else {
      noteAnswer();
    }
  }

  const payload = await readPayload(response);

  if (response.status === STATUS_UNAUTHORIZED && jwt && currentUserId && !isRetry) {
    // A parallel request may have replaced the rejected token already
    const storedJwt = getJwt(currentUserId);
    // Dropped in whatever tab the refusal was met in: the tab of the service is told by the storage, and
    // binds the account again
    if (storedJwt === jwt) clearJwt(currentUserId);

    const hasNewJwt = Boolean(storedJwt && storedJwt !== jwt) || await rebind();
    if (hasNewJwt) return request(path, options, true);
  }

  if (!response.ok) {
    const { error, retry_after_seconds: retryAfterSeconds, reason } = (payload || {}) as Record<string, unknown>;
    if (response.status === STATUS_FORBIDDEN && reason === REASON_ACCOUNT_DELETED && jwt && currentUserId) {
      // The account was deleted on the site, and its token is good for months more. The token goes as it
      // does when the account signs out: nothing stays that says the account was bound, so no tab binds
      // it again by itself. It comes back when the seller connects the bot again, which is his to do.
      if (getJwt(currentUserId) === jwt) removeJwt(currentUserId);
    }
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

// The request waits for the attempt the loss of the token has started, when there is one in this tab.
// How often the account is bound again is not this module's to decide (`autoBinding.ts`).
function rebind() {
  return rebindHandler ? rebindHandler().catch(() => false) : Promise.resolve(false);
}

function noteSilence() {
  if (silentSince !== undefined) return;

  silentSince = performance.now();
  // A moment past the end of the wait, so that whoever is told finds the silence long enough
  silenceTimeout = window.setTimeout(notifySilenceListeners, SILENCE_MS + 1);
  planSilenceProbe(SILENCE_PROBE_DELAY_MS);
}

function planSilenceProbe(delay: number) {
  silenceProbeTimeout = window.setTimeout(() => {
    // The next one is planned first: an answer to this one calls it off
    planSilenceProbe(SILENCE_PROBE_GAP_MS);
    // What comes of it is noted where every request is noted
    void request('/api/client/config').catch(() => undefined);
  }, delay);
}

function noteAnswer() {
  if (silentSince === undefined) return;

  const wasSilent = getIsServerSilent();
  silentSince = undefined;
  clearTimeout(silenceTimeout);
  clearTimeout(silenceProbeTimeout);
  if (wasSilent) notifySilenceListeners();
}

function notifySilenceListeners() {
  silenceListeners.forEach((listener) => listener());
}

function ensureParsed<T>(parsed: T | undefined) {
  if (parsed === undefined) throw new GbApiError(STATUS_NO_ANSWER, 'Unexpected server response');

  return parsed;
}
