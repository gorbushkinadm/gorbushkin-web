import type { GbIngestMessage } from './types';

import LimitedMap from '../util/primitives/LimitedMap';

const BUFFER_LIMIT = 1000;
const RECENT_KEYS_LIMIT = 5000;
const SECOND_MS = 1000;
const STATUS_BAD_REQUEST = 400;
const STATUS_FORBIDDEN = 403;
const STATUS_TOO_MANY_REQUESTS = 429;

export type IngestRetryPlan = {
  // The same batch goes again: the server drops what it has seen
  isBatchKept: boolean;
  // This user may not send messages in at all
  isForbidden: boolean;
  delayMs: number;
};

// Messages waiting for the next request to the server
export class IngestQueue {
  private buffer: GbIngestMessage[] = [];

  // Telegram can deliver one message twice, for example after a reconnect
  private recentKeys = new LimitedMap<string, true>(RECENT_KEYS_LIMIT);

  get size() {
    return this.buffer.length;
  }

  // `false` for a message that has been taken before
  add(message: GbIngestMessage) {
    const key = `${message.chat_id}:${message.message_id}`;
    if (this.recentKeys.has(key)) return false;

    this.recentKeys.set(key, true);
    this.buffer.push(message);
    this.trim();

    return true;
  }

  takeBatch(maxBatch: number) {
    return this.buffer.splice(0, maxBatch);
  }

  // A batch the server did not take returns to the head, ahead of what has come since
  restore(batch: GbIngestMessage[]) {
    this.buffer = [...batch, ...this.buffer];
    this.trim();
  }

  clear() {
    this.buffer = [];
  }

  // When the server stays unreachable, the oldest messages go first: they would be too old for it anyway
  private trim() {
    if (this.buffer.length > BUFFER_LIMIT) {
      this.buffer = this.buffer.slice(-BUFFER_LIMIT);
    }
  }
}

// What to do with a batch the server refused. `status` is 0 when there was no usable answer.
export function planIngestRetry(
  status: number, retryAfterSeconds: number | undefined, intervalMs: number,
): IngestRetryPlan {
  if (status === STATUS_FORBIDDEN) return { isBatchKept: false, isForbidden: true, delayMs: intervalMs };
  // More messages than the server takes at once, or a body it cannot read: the same batch would fail again
  if (status === STATUS_BAD_REQUEST) return { isBatchKept: false, isForbidden: false, delayMs: intervalMs };

  const retryMs = status === STATUS_TOO_MANY_REQUESTS && retryAfterSeconds !== undefined
    ? Math.ceil(retryAfterSeconds * SECOND_MS)
    : 0;

  return { isBatchKept: true, isForbidden: false, delayMs: Math.max(retryMs, intervalMs) };
}
