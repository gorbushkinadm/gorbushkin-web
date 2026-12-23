import type { GbAutoreplyStatus } from './types';

const WAIT_PREFIXES = ['FLOOD_WAIT', 'FLOOD_PREMIUM_WAIT', 'SLOWMODE_WAIT'];
const TRAILING_NUMBER_RE = /_(\d+)$/;
const REFUSALS = new Set([
  'USER_IS_BLOCKED',
  'YOU_BLOCKED_USER',
  'USER_PRIVACY_RESTRICTED',
  'PRIVACY_PREMIUM_REQUIRED',
  'INPUT_USER_DEACTIVATED',
]);
// `USER_DEACTIVATED` and `USER_DEACTIVATED_BAN` are not here: Telegram says them of the account that
// asks, the seller's own. The buyer whose account is gone is `INPUT_USER_DEACTIVATED`.
const REFUSAL_PREFIXES = ['ALLOW_PAYMENT_REQUIRED'];
const NOT_FOUND_ERRORS = new Set(['PEER_ID_INVALID', 'USER_ID_INVALID']);

export type TaskOutcome = {
  status: GbAutoreplyStatus;
  // Telegram's error text, or what the client could not do
  detail?: string;
  // How long Telegram asked to wait, with `flood_wait`
  waitSeconds?: number;
};

// Maps the raw error text of Telegram to what the server keeps as the end of an answer
export function classifySendError(error: string): TaskOutcome {
  if (error === 'PEER_FLOOD') return { status: 'spam_limited', detail: error };

  const waitSeconds = getWaitSeconds(error);
  if (waitSeconds !== undefined) return { status: 'flood_wait', detail: error, waitSeconds };

  if (REFUSALS.has(error) || REFUSAL_PREFIXES.some((prefix) => error.startsWith(prefix))) {
    return { status: 'buyer_refused', detail: error };
  }

  if (NOT_FOUND_ERRORS.has(error)) return { status: 'buyer_not_found', detail: error };

  return { status: 'failed', detail: error };
}

// The seconds of a "wait" error, 0 when it names none, `undefined` for any other error
export function getWaitSeconds(error: string) {
  if (!WAIT_PREFIXES.some((prefix) => error.startsWith(prefix))) return undefined;

  return Number(error.match(TRAILING_NUMBER_RE)?.[1] || 0);
}
