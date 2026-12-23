import { describe, expect, test } from 'vitest';

import { classifySendError, getWaitSeconds } from './sendOutcome';

describe('Send error classification', () => {
  test('Tells the spam limit apart from everything else', () => {
    expect(classifySendError('PEER_FLOOD')).toEqual({ status: 'spam_limited', detail: 'PEER_FLOOD' });
  });

  test.each([
    ['FLOOD_WAIT_420', 420],
    ['FLOOD_PREMIUM_WAIT_7', 7],
    ['SLOWMODE_WAIT_30', 30],
    ['FLOOD_WAIT', 0],
  ])('Reads %s as a request to wait', (error, waitSeconds) => {
    expect(classifySendError(error)).toEqual({ status: 'flood_wait', detail: error, waitSeconds });
  });

  test.each([
    'USER_IS_BLOCKED',
    'YOU_BLOCKED_USER',
    'USER_PRIVACY_RESTRICTED',
    'PRIVACY_PREMIUM_REQUIRED',
    'ALLOW_PAYMENT_REQUIRED',
    'ALLOW_PAYMENT_REQUIRED_250',
    'INPUT_USER_DEACTIVATED',
  ])('Reads %s as a refusal of the buyer', (error) => {
    expect(classifySendError(error)).toEqual({ status: 'buyer_refused', detail: error });
  });

  // Telegram says these of the account that asks. The buyer has refused nothing, and the server must
  // not count the answer among the refusals of buyers.
  test.each([
    'USER_DEACTIVATED',
    'USER_DEACTIVATED_BAN',
  ])('Reads %s as a failure of the account of the seller', (error) => {
    expect(classifySendError(error)).toEqual({ status: 'failed', detail: error });
  });

  test.each(['PEER_ID_INVALID', 'USER_ID_INVALID'])('Reads %s as a buyer that is not found', (error) => {
    expect(classifySendError(error)).toEqual({ status: 'buyer_not_found', detail: error });
  });

  test.each([
    'CHAT_WRITE_FORBIDDEN',
    'MESSAGE_TOO_LONG',
    'Cannot convert undefined to a BigInt',
    'PEER_FLOOD_EXTRA',
    '',
  ])('Keeps "%s" as a failure with its text', (error) => {
    expect(classifySendError(error)).toEqual({ status: 'failed', detail: error });
  });

  test('Finds no wait in other errors', () => {
    expect(getWaitSeconds('PEER_FLOOD')).toBeUndefined();
    expect(getWaitSeconds('USERNAME_NOT_OCCUPIED')).toBeUndefined();
    expect(getWaitSeconds('FLOOD_WAIT_61')).toBe(61);
  });
});
