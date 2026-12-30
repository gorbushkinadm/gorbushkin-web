import { getActions, getGlobal } from '../global';

import type {
  ApiChat, ApiMessage, ApiUpdateMessageSendFailed, ApiUpdateMessageSendSucceeded,
} from '../api/types';
import type { SendMessageParams } from '../types';

import { selectChatLastMessageId } from '../global/selectors';
import { callApi } from '../api/gramjs';
import { getErrorText } from './errors';

// Longer than the minute the Telegram client itself waits out on a short flood limit before it repeats a request
export const SEND_TIMEOUT_MS = 90000;

// What Telegram answers to a request it has had already. The app sends a request again when the
// connection breaks before the answer comes, and this is the answer to the second copy: the first one went
// through, and the message is with whom it was written to.
const DUPLICATE_ERROR = 'RANDOM_ID_DUPLICATE';

export type SendTextResult = {
  status: 'sent';
  // Absent when the message has gone and Telegram has not told what it became (`DUPLICATE_ERROR`)
  message?: ApiMessage;
} | {
  status: 'failed';
  // Raw Telegram error text
  error: string;
} | {
  status: 'unknown';
};

const pendingSends = new Map<string, (result: SendTextResult) => void>();

// The regular `sendMessage` action is bypassed on purpose: it silently pays stars for paid messages.
// `messagePriceInStars` is never set here, so Telegram rejects a message to a paid chat instead of charging for it.
export async function sendText(chat: ApiChat, text: string): Promise<SendTextResult> {
  // Without the key the request cannot be built, and the local message would stay "sending" forever
  if (!chat.accessHash && chat.type !== 'chatTypeBasicGroup') {
    return { status: 'failed', error: 'NO_ACCESS_HASH' };
  }

  const params: SendMessageParams = {
    chat,
    text,
    lastMessageId: selectChatLastMessageId(getGlobal(), chat.id),
    // Telegram drops the draft it keeps for the chat when it is told to with the message. Up to 13.0.5 of
    // upstream the app told it so with every message, and an answer took what the seller had begun to write
    // to that buyer with it; since 13.0.9 the one who sends decides. The owner has left the answers as they
    // were (GORBUSHKIN.md).
    shouldClearDraft: true,
  };

  const localMessage = await callApi('sendMessageLocal', params);
  if (!localMessage) return { status: 'failed', error: 'LOCAL_MESSAGE_NOT_CREATED' };

  // `sendMessage` resolves with `undefined` on both success and failure, the outcome arrives as an update
  const result = waitForSendResult(chat.id, localMessage.id);
  callApi('sendMessage', { ...params, localMessage }).catch((err: unknown) => {
    // The request failed before it left, so Telegram sends no update. This one marks the local message as failed
    // and reaches `handleSendUpdate` through the regular route.
    getActions().apiUpdate({
      '@type': 'updateMessageSendFailed',
      chatId: chat.id,
      localId: localMessage.id,
      error: getErrorText(err),
    });
  });

  return result;
}

export function handleSendUpdate(update: ApiUpdateMessageSendSucceeded | ApiUpdateMessageSendFailed) {
  const resolve = pendingSends.get(buildSendKey(update.chatId, update.localId));
  if (!resolve) return;

  if (update['@type'] === 'updateMessageSendSucceeded') {
    resolve({ status: 'sent', message: update.message });
  } else if (update.error === DUPLICATE_ERROR) {
    // Reported as a failure, the answer would be written again by whoever takes the request next, and
    // the buyer would get it twice
    resolve({ status: 'sent' });
  } else {
    resolve({ status: 'failed', error: update.error });
  }
}

function waitForSendResult(chatId: string, localId: number) {
  const key = buildSendKey(chatId, localId);

  return new Promise<SendTextResult>((resolve) => {
    const timeout = window.setTimeout(() => {
      pendingSends.delete(key);
      // Silence is not a failure: the message may still be delivered, so the caller must not send it again
      resolve({ status: 'unknown' });
    }, SEND_TIMEOUT_MS);

    pendingSends.set(key, (result) => {
      clearTimeout(timeout);
      pendingSends.delete(key);
      resolve(result);
    });
  });
}

function buildSendKey(chatId: string, localId: number) {
  return `${chatId}:${localId}`;
}
