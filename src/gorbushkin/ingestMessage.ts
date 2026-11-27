import type { ApiChat, ApiMessage, ApiUser } from '../api/types';
import type { GbIngestMessage } from './types';

import { getRawPeerId } from '../util/entities/ids';

// The server drops older messages, so a tab that comes back does not send in what it missed
export const INGEST_MAX_AGE_SECONDS = 10 * 60;

// Picks the messages the bot can recognize devices in: texts written by people in the chat.
// `sender` is the user behind `message.senderId`, absent for a post of a channel or of an anonymous admin.
export function buildIngestMessage({
  message, chat, sender, serverTime,
}: {
  message: ApiMessage;
  chat: ApiChat;
  sender?: ApiUser;
  serverTime: number;
}): GbIngestMessage | undefined {
  const text = message.content.text?.text;
  if (
    message.isOutgoing || message.isScheduled || message.isEphemeral || message.content.action
    || !text?.trim()
    // A local id belongs to a message that is still being sent
    || !Number.isInteger(message.id)
    || !sender || sender.id !== message.senderId || sender.isSelf || sender.type !== 'userTypeRegular'
    || serverTime - message.date > INGEST_MAX_AGE_SECONDS
  ) {
    return undefined;
  }

  return {
    // As in `t.me/c/<id>/<message>`, without the `-100` prefix
    chat_id: Number(getRawPeerId(chat.id)),
    chat_username: getMainUsername(chat),
    message_id: message.id,
    sender_id: Number(sender.id),
    sender_username: getMainUsername(sender),
    first_name: sender.firstName || '',
    last_name: sender.lastName || '',
    text,
    date: message.date,
  };
}

function getMainUsername(peer: ApiChat | ApiUser) {
  return peer.usernames?.find(({ isActive }) => isActive)?.username || '';
}
