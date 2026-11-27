import { getGlobal } from '../global';

import type {
  ApiChat, ApiMessage, ApiUpdateMessageSendFailed, ApiUpdateMessageSendSucceeded,
} from '../api/types';
import type { SendMessageParams } from '../types';

import { selectChatLastMessageId } from '../global/selectors';
import { callApi } from '../api/gramjs';

const SEND_TIMEOUT_MS = 30000;

export type SendTextResult = {
  status: 'sent';
  message: ApiMessage;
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
  const params: SendMessageParams = {
    chat,
    text,
    lastMessageId: selectChatLastMessageId(getGlobal(), chat.id),
  };

  const localMessage = await callApi('sendMessageLocal', params);
  if (!localMessage) return { status: 'failed', error: 'LOCAL_MESSAGE_NOT_CREATED' };

  // `sendMessage` resolves with `undefined` on both success and failure, the outcome arrives as an update
  const result = waitForSendResult(chat.id, localMessage.id);
  void callApi('sendMessage', { ...params, localMessage });

  return result;
}

export function handleSendUpdate(update: ApiUpdateMessageSendSucceeded | ApiUpdateMessageSendFailed) {
  const resolve = pendingSends.get(buildSendKey(update.chatId, update.localId));
  if (!resolve) return;

  resolve(update['@type'] === 'updateMessageSendSucceeded'
    ? { status: 'sent', message: update.message }
    : { status: 'failed', error: update.error });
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
