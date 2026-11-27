import type { GbAutoreplyTask } from './types';

// The server names the author without their id: `sha256_hex(key + ":" + senderId)`.
// A message found by search is the author's only when its sender gives the same value.
export async function computeAuthorFingerprint(key: string, senderId: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${key}:${senderId}`));

  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// The strings go exactly as they came with the task
export function getFingerprintKey(task: Pick<GbAutoreplyTask, 'message_link' | 'author_link'>) {
  return task.message_link || task.author_link;
}
