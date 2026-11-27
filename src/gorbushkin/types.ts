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
  timezone: string;
  schedule: GbSchedule;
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
