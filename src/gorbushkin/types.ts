// Wire types of the Gorbushkin backend. Field names repeat the JSON contract of `notification_api`,
// which is kept in `docs/client-api.md` of the bot repository.

export type GbAuthResponse = {
  token: string;
  telegram_user_id: number;
};

export type GbClientConfig = {
  autoreply: {
    enabled: boolean;
    min_interval_seconds: number;
    max_age_seconds: number;
  };
  ingest: {
    allowed: boolean;
    interval_seconds: number;
    max_batch: number;
    resync_seconds: number;
  };
};

export const GB_WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type GbWeekday = typeof GB_WEEKDAYS[number];

export type GbTimeRange = {
  from: string;
  to: string;
};

export type GbDaySchedule = GbTimeRange & {
  enabled: boolean;
};

export type GbSchedule = {
  mode: 'week' | 'days';
  week: GbTimeRange;
  days: Record<GbWeekday, GbDaySchedule>;
};

export type GbClientSettings = {
  autoreply_enabled: boolean;
  ingest_enabled: boolean;
  // Whether the answered dialogs are gathered in a chat folder of Telegram. 'unasked' until the seller has
  // said yes or no, which is `null` on the wire. Absent when the server knows no folders: then the client
  // offers none.
  folder_enabled?: boolean | 'unasked';
  timezone: string;
  schedule: GbSchedule;
};

export type GbFolderChat = {
  // The buyer's Telegram id, which is also the id of the dialog with them
  chat_id: number;
  // Unix seconds, when the client last answered there
  added_at: number;
  // Whether the folder of Telegram names the dialog. The rest is shown in the folder by this client alone.
  in_telegram: boolean;
};

// What the server keeps about the folder of the answers. The dialogs come the oldest first, and the first one
// that is in the folder of Telegram is the next to be moved out of it.
export type GbFolder = {
  // The id Telegram knows the folder by. Absent until a client has made it, which is `null` on the wire.
  folder_id?: number;
  chats: GbFolderChat[];
};

export type GbFolderChatUpdate = {
  chat_id: number;
  in_telegram: boolean;
  // The client has just answered there: the dialog becomes the newest of the list
  fresh?: true;
};

export type GbFolderUpdate = {
  // The folder this client has made. The server keeps it only when it keeps none.
  folder_id?: number;
  // The folder is gone from Telegram; with `disable` the seller's switch goes off in the same step
  forget?: true;
  disable?: true;
  chats?: GbFolderChatUpdate[];
  // Marked as being in the folder of Telegram and not found there
  missing?: number[];
  removed?: number[];
};

export type GbAutoreplyTask = {
  notification_id: number;
  author_link: string;
  message_link: string;
  // What the client writes to the author
  text: string;
  // The author's own message as the notification shows it, used only to find that message by search
  source_text: string;
  author_fingerprint: string;
};

// Why a claim brought no tasks. Only `not_found` is worth asking again, once: the message of the bot
// can arrive before the server has stored the notification.
export type GbClaimReason = '' | 'server_disabled' | 'disabled' | 'schedule' | 'paused' | 'none' | 'not_found';

export type GbClaimRequest = {
  bot_message_id?: number;
  links?: string[];
};

export type GbClaimResponse = {
  tasks: GbAutoreplyTask[];
  reason: GbClaimReason;
  // RFC 3339, sent with the `paused` reason
  paused_until?: string;
};

export type GbAutoreplyStatus =
  'sent' | 'buyer_not_found' | 'buyer_refused' | 'flood_wait' | 'spam_limited' | 'unknown' | 'failed';

export type GbAutoreplyResult = {
  notification_id: number;
  status: GbAutoreplyStatus;
  detail?: string;
};

// How many answers of the seller went out, as the server has counted them from every browser of his
export type GbAutoreplyStats = {
  sent_last_hour: number;
  // Since the midnight of the seller's timezone
  sent_today: number;
};

export type GbIngestMessage = {
  // Supergroup and channel ids go without the `-100` prefix
  chat_id: number;
  chat_username: string;
  message_id: number;
  sender_id: number;
  sender_username: string;
  first_name: string;
  last_name: string;
  text: string;
  date: number;
};

export type GbIngestResponse = {
  accepted: number;
  duplicates: number;
  filtered: number;
};
