import { addCallback } from '../lib/teact/teactn';
import { getGlobal } from '../global';

import type { ApiMessage } from '../api/types';
import type { GlobalState } from '../global/types';

import { selectChat, selectUser } from '../global/selectors';
import { getRawPeerId, isUserId, toChannelId } from '../util/entities/ids';
import { pause } from '../util/schedulers';
import { getServerTime } from '../util/serverTime';
import { callApi } from '../api/gramjs';
import { fetchApprovedIngestChats, GbApiError, sendIngestMessages } from './backend';
import { buildIngestMessage, INGEST_MAX_AGE_SECONDS } from './ingestMessage';
import { IngestQueue, planIngestRetry } from './ingestQueue';
import { getIsOnline } from './lifecycle';
import { logGb } from './log';
import { addServerStateListener, getServerConfig, refreshServerState } from './serverState';
import { getJwt } from './storage';

const SECOND_MS = 1000;
const CHATS_REFRESH_INTERVAL_MS = 10 * 60 * 1000;
// The chat list changes in bursts while the app loads its folders
const CHATS_CHANGE_DELAY_MS = 5000;
// A request for the approved chats that failed goes again sooner than the regular one comes
const CHATS_RETRY_DELAY_MS = 60 * 1000;
const CHATS_REQUEST_LIMIT = 2000;
const RESYNC_PAUSE_MS = 1000;
const STATUS_NO_ANSWER = 0;
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;

export type IngestState = {
  // Allowed by the server, and the service runs
  isEnabled: boolean;
  approvedChatCount: number;
  approvedChatIds: string[];
  bufferLength: number;
  // Counted since the page was opened
  acceptedCount: number;
  duplicateCount: number;
  filteredCount: number;
  // Device clock in milliseconds
  lastSentAt?: number;
};

const listeners = new Set<NoneToVoidFunction>();
const queue = new IngestQueue();
// When the last message of an approved chat was seen, on the `performance.now()` clock
const lastMessageAtByChatId = new Map<string, number>();

let isRunning = false;
let isEnabled = false;
let isForbidden = false;
// Changes whenever the forwarding turns off, so that whatever was waiting notices it
let runId = 0;
let approvedChatIds = new Set<string>();
let askedChatsKey: string | undefined;
let prevListIds: GlobalState['chats']['listIds'] | undefined;
let chatsChangeTimeout: number | undefined;
let chatsInterval: number | undefined;
let resyncInterval: number | undefined;
let sendTimeout: number | undefined;
let isSending = false;
let isResyncing = false;
let nextSendAt = 0;
let acceptedCount = 0;
let duplicateCount = 0;
let filteredCount = 0;
let lastSentAt: number | undefined;

addServerStateListener(() => {
  // A refusal holds until the server is asked again what this user may do
  isForbidden = false;
  syncIsEnabled();
});
addCallback(handleGlobalChange);

export function startIngest() {
  isRunning = true;
  syncIsEnabled();
}

export function stopIngest() {
  isRunning = false;
  syncIsEnabled();
}

export function getIngestState(): IngestState {
  return {
    isEnabled,
    approvedChatCount: approvedChatIds.size,
    approvedChatIds: Array.from(approvedChatIds),
    bufferLength: queue.size,
    acceptedCount,
    duplicateCount,
    filteredCount,
    lastSentAt,
  };
}

export function addIngestListener(listener: NoneToVoidFunction) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

// Fed by the `apiUpdate` router with every new incoming message
export function handleIngestMessage(message: ApiMessage) {
  if (!isEnabled || !approvedChatIds.has(message.chatId)) return;

  lastMessageAtByChatId.set(message.chatId, performance.now());

  const global = getGlobal();
  const chat = selectChat(global, message.chatId);
  const { senderId } = message;
  const ingestMessage = chat && buildIngestMessage({
    message,
    chat,
    sender: senderId && isUserId(senderId) ? selectUser(global, senderId) : undefined,
    serverTime: getServerTime(),
  });

  if (ingestMessage && queue.add(ingestMessage)) {
    scheduleSend();
  }
}

function syncIsEnabled() {
  const { currentUserId } = getGlobal();
  const config = getServerConfig();
  // The server alone says who forwards. The seller has no switch for it: the settings only tell them
  // what may leave the device, and `ingest_enabled` of the settings is not looked at.
  const isNowEnabled = Boolean(
    isRunning && !isForbidden && config?.ingest.allowed && currentUserId && getJwt(currentUserId),
  );
  if (isNowEnabled === isEnabled) return;

  isEnabled = isNowEnabled;
  runId++;
  clearTimeout(chatsChangeTimeout);
  clearInterval(chatsInterval);
  clearInterval(resyncInterval);
  clearTimeout(sendTimeout);
  chatsChangeTimeout = undefined;
  sendTimeout = undefined;
  approvedChatIds = new Set();
  askedChatsKey = undefined;
  lastMessageAtByChatId.clear();
  queue.clear();

  if (isEnabled) {
    void refreshApprovedChats();
    chatsInterval = window.setInterval(refreshApprovedChats, CHATS_REFRESH_INTERVAL_MS);
    if (config!.ingest.resync_seconds > 0) {
      resyncInterval = window.setInterval(resyncQuietChats, config!.ingest.resync_seconds * SECOND_MS);
    }
  }

  notifyListeners();
}

// The server tells which of the account's groups are approved. Its whole list never leaves it.
async function refreshApprovedChats() {
  const currentRunId = runId;
  const chatIds = selectSupergroupIds(getGlobal());
  askedChatsKey = chatIds.join();

  try {
    const approvedIds = new Set<string>();
    for (let i = 0; i < chatIds.length; i += CHATS_REQUEST_LIMIT) {
      const bareIds = chatIds.slice(i, i + CHATS_REQUEST_LIMIT).map((chatId) => Number(getRawPeerId(chatId)));
      const approvedBareIds = await fetchApprovedIngestChats(bareIds);
      if (currentRunId !== runId) return;

      approvedBareIds.forEach((bareId) => approvedIds.add(toChannelId(String(bareId))));
    }

    approvedChatIds = approvedIds;
    notifyListeners();
  } catch (err) {
    if (currentRunId !== runId) return;

    logGb('Approved chats request failed', err);
    handleRefusal(err);
    if (currentRunId !== runId) return;

    // Until the regular request the forwarding would stay with an old list, or with none after a start
    askedChatsKey = undefined;
    scheduleChatsCheck(CHATS_RETRY_DELAY_MS);
  }
}

function handleGlobalChange(global: GlobalState) {
  const { listIds } = global.chats;
  if (listIds === prevListIds) return;

  prevListIds = listIds;
  if (isEnabled) scheduleChatsCheck(CHATS_CHANGE_DELAY_MS);
}

// Asks the server only when the supergroups are not the ones it was asked about the last time
function scheduleChatsCheck(delayMs: number) {
  if (chatsChangeTimeout !== undefined) return;

  chatsChangeTimeout = window.setTimeout(() => {
    chatsChangeTimeout = undefined;
    if (selectSupergroupIds(getGlobal()).join() !== askedChatsKey) {
      void refreshApprovedChats();
    }
  }, delayMs);
}

// Supergroups the account is in. Broadcast channels and legacy small groups are never forwarded.
function selectSupergroupIds(global: GlobalState) {
  const { active = [], archived = [] } = global.chats.listIds;

  return Array.from(new Set([...active, ...archived]))
    .filter((chatId) => selectChat(global, chatId)?.type === 'chatTypeSuperGroup');
}

// One request per interval, however many messages arrive
function scheduleSend() {
  if (!isEnabled || isSending || sendTimeout !== undefined || !queue.size) return;

  sendTimeout = window.setTimeout(sendBatch, Math.max(nextSendAt - performance.now(), 0));
}

async function sendBatch() {
  sendTimeout = undefined;

  const config = getServerConfig();
  if (!isEnabled || !config) return;

  const currentRunId = runId;
  const intervalMs = config.ingest.interval_seconds * SECOND_MS;
  const minDate = getServerTime() - INGEST_MAX_AGE_SECONDS;
  // A batch that waited through refusals may hold messages the server would drop by now
  const batch = queue.takeBatch(Math.max(config.ingest.max_batch, 1)).filter(({ date }) => date >= minDate);
  if (!batch.length) {
    scheduleSend();
    return;
  }

  isSending = true;
  nextSendAt = performance.now() + intervalMs;
  try {
    const result = await sendIngestMessages(batch);
    acceptedCount += result.accepted;
    duplicateCount += result.duplicates;
    filteredCount += result.filtered;
    lastSentAt = Date.now();
  } catch (err) {
    logGb('Ingest request failed', err);
    if (currentRunId === runId) {
      const status = err instanceof GbApiError ? err.status : STATUS_NO_ANSWER;
      const plan = planIngestRetry(status, err instanceof GbApiError ? err.retryAfterSeconds : undefined, intervalMs);
      if (plan.isBatchKept) queue.restore(batch);
      nextSendAt = performance.now() + plan.delayMs;
      // The limits of the server have changed since they were read
      if (status === STATUS_BAD_REQUEST) void refreshServerState();
      handleRefusal(err);
    }
  } finally {
    isSending = false;
  }

  notifyListeners();
  scheduleSend();
}

function handleRefusal(err: unknown) {
  if (!(err instanceof GbApiError)) return;

  if (err.status === STATUS_FORBIDDEN) {
    isForbidden = true;
  }
  // After 401 the token is gone, and the forwarding stops until the account is bound again
  if (err.status === STATUS_FORBIDDEN || err.status === STATUS_UNAUTHORIZED) {
    syncIsEnabled();
  }
}

// A safety net for updates that Telegram did not deliver: chats that stayed silent are asked for what they missed
async function resyncQuietChats() {
  // A round over many quiet chats can outlast the interval between two rounds.
  // Without the connection the questions would only pile up, and Telegram catches up by itself once it is back.
  if (isResyncing || !getIsOnline()) return;

  isResyncing = true;
  const currentRunId = runId;
  const resyncMs = (getServerConfig()?.ingest.resync_seconds || 0) * SECOND_MS;
  const now = performance.now();

  try {
    for (const chatId of approvedChatIds) {
      const lastMessageAt = lastMessageAtByChatId.get(chatId);
      if (lastMessageAt !== undefined && now - lastMessageAt < resyncMs) continue;

      void callApi('requestChannelDifference', chatId);
      await pause(RESYNC_PAUSE_MS);
      if (currentRunId !== runId || !getIsOnline()) return;
    }
  } finally {
    isResyncing = false;
  }
}

function notifyListeners() {
  listeners.forEach((listener) => listener());
}
