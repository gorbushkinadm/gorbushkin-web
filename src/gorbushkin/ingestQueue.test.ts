import { describe, expect, test } from 'vitest';

import type { GbIngestMessage } from './types';

import { IngestQueue, planIngestRetry } from './ingestQueue';

const INTERVAL_MS = 3000;

function buildMessage(messageId: number, chatId = 1993415687): GbIngestMessage {
  return {
    chat_id: chatId,
    chat_username: '',
    message_id: messageId,
    sender_id: 777,
    sender_username: '',
    first_name: '',
    last_name: '',
    text: `message ${messageId}`,
    date: 1764260000 + messageId,
  };
}

function fill(queue: IngestQueue, count: number, from = 1) {
  for (let i = 0; i < count; i++) {
    queue.add(buildMessage(from + i));
  }
}

function getIds(batch: GbIngestMessage[]) {
  return batch.map(({ message_id: messageId }) => messageId);
}

describe('Ingest batches', () => {
  test('Hands out messages in order, no more than the server takes at once', () => {
    const queue = new IngestQueue();
    fill(queue, 250);

    expect(getIds(queue.takeBatch(100))).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(queue.takeBatch(100).length).toBe(100);
    expect(getIds(queue.takeBatch(100))).toEqual(Array.from({ length: 50 }, (_, i) => i + 201));
    expect(queue.takeBatch(100)).toEqual([]);
    expect(queue.size).toBe(0);
  });

  test('Takes a message once, also after it was sent', () => {
    const queue = new IngestQueue();

    expect(queue.add(buildMessage(1))).toBe(true);
    expect(queue.add(buildMessage(1))).toBe(false);
    expect(queue.add(buildMessage(1, 1629054363))).toBe(true);
    queue.takeBatch(100);

    expect(queue.add(buildMessage(1))).toBe(false);
    expect(queue.size).toBe(0);
  });

  test('Puts a refused batch back ahead of newer messages', () => {
    const queue = new IngestQueue();
    fill(queue, 3);
    const batch = queue.takeBatch(2);
    fill(queue, 2, 4);

    queue.restore(batch);

    expect(getIds(queue.takeBatch(100))).toEqual([1, 2, 3, 4, 5]);
  });

  test('Keeps the newest messages when the buffer overflows', () => {
    const queue = new IngestQueue();
    fill(queue, 1200);

    expect(queue.size).toBe(1000);
    expect(queue.takeBatch(1)[0].message_id).toBe(201);

    const batch = queue.takeBatch(100);
    fill(queue, 100, 1201);
    queue.restore(batch);

    expect(queue.size).toBe(1000);
    expect(queue.takeBatch(1)[0].message_id).toBe(301);
  });

  test('Forgets everything on a reset of the buffer but not what it has seen', () => {
    const queue = new IngestQueue();
    fill(queue, 5);
    queue.clear();

    expect(queue.size).toBe(0);
    expect(queue.add(buildMessage(1))).toBe(false);
  });
});

describe('Ingest retry plan', () => {
  test('Waits as long as the server says after 429 and keeps the batch', () => {
    expect(planIngestRetry(429, 4.2, INTERVAL_MS)).toEqual({ isBatchKept: true, isForbidden: false, delayMs: 4200 });
    expect(planIngestRetry(429, 0.0004, INTERVAL_MS)).toEqual({
      isBatchKept: true, isForbidden: false, delayMs: INTERVAL_MS,
    });
    expect(planIngestRetry(429, undefined, INTERVAL_MS).delayMs).toBe(INTERVAL_MS);
  });

  test.each([502, 500, 0, 401])('Repeats the batch on the next interval after %s', (status) => {
    expect(planIngestRetry(status, undefined, INTERVAL_MS)).toEqual({
      isBatchKept: true, isForbidden: false, delayMs: INTERVAL_MS,
    });
  });

  test('Drops a batch the server cannot read', () => {
    expect(planIngestRetry(400, undefined, INTERVAL_MS).isBatchKept).toBe(false);
  });

  test('Stops after a refusal', () => {
    expect(planIngestRetry(403, undefined, INTERVAL_MS)).toEqual({
      isBatchKept: false, isForbidden: true, delayMs: INTERVAL_MS,
    });
  });
});
