// Wire types of the Gorbushkin backend. Field names repeat the JSON contract of `notification_api`,
// which is kept in `docs/client-api.md` of the bot repository.

export type GbAuthResponse = {
  token: string;
  telegram_user_id: number;
};

export type GbClientConfig = {
  // The clock of the server in seconds, as the answer left it. The hours of the answers are checked by
  // it, so the page counts them by it too (`clock.ts`). Absent from a server that tells none.
  server_time?: number;
  // The account is one of the admins the server names: the bar offers him the list of the users of the
  // client (`GbClientUsers`). Absent from a server that has no such list. Whom the list is given to the
  // server decides by itself, with every request for it.
  is_admin?: boolean;
  autoreply: {
    // Off when the server answers for nobody, and also for a seller it hands out no answer to
    enabled: boolean;
    // The server hands out no answer to this seller: its list of such sellers names the account, or the
    // answers are paid for there and the seller's paid access is not in force
    denied?: boolean;
    // It is the latter: paying in the bot gives the answers back
    unpaid?: boolean;
    // Whether the seller may answer with one text of their own (`autoreply_mode` of the settings)
    one_text_allowed?: boolean;
    // `false` when the owner of the service has switched off the question of the browser before the tab of
    // the answers is closed (`closeGuard.ts`). Absent otherwise, and from a server that has no such switch.
    close_warning?: false;
    min_interval_seconds: number;
    max_age_seconds: number;
    // The way of asking the server speaks. From 2 on it keeps a watch (`GbWatchResponse`). Absent from a
    // server older than that, which hands out everything fresh to whoever asks without naming a message.
    // From 3 on it sends the client to @SpamBot when Telegram refuses the answers (`spam_check`).
    // From 4 on it takes the word of the bot from a seller who had it asked himself (`manual`).
    protocol?: number;
  };
  ingest: {
    allowed: boolean;
    interval_seconds: number;
    max_batch: number;
    resync_seconds: number;
  };
  // Present when the server gives a new token in place of one that is in use (`session.ts`)
  session?: {
    // How long a token lasts
    lifetime_days: number;
  };
};

// The way of asking (`autoreply.protocol` of the config) from which the server takes a word of @SpamBot
// that it did not send for (`manual`). An older one answers that it waits for no such word, and each
// asking is a message to the bot for nothing, so the button of the bar is shown from this one on.
export const GB_MANUAL_CHECK_PROTOCOL = 4;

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

// What an answer is made of: the draft with the seller's prices, or one text of the seller's own that goes
// to everybody the bot tells them about
export type GbAutoreplyMode = 'pricelist' | 'text';

export type GbClientSettings = {
  autoreply_enabled: boolean;
  // Absent when the server knows no such choice: then the client offers none, and a save leaves it out.
  // The server puts it in force only for the sellers it lists (`one_text_allowed` of the config).
  autoreply_mode?: GbAutoreplyMode;
  // Kept in either mode, so that a seller who goes back to the prices does not type it again
  autoreply_text?: string;
  // How often one buyer gets that text: not more than once in so many hours, 0 for no limit. The server
  // checks it when the client says it begins to write. Absent when the server knows no such limit: then
  // the client offers none, and a save leaves it out.
  autoreply_text_repeat_hours?: number;
  ingest_enabled: boolean;
  // Whether the answered dialogs are gathered in a chat folder of Telegram. 'unasked' until the seller has
  // said yes or no, which is `null` on the wire. Absent when the server knows no folders: then the client
  // offers none.
  folder_enabled?: boolean | 'unasked';
  // Always the zone of Moscow (`SCHEDULE_TIMEZONE`): the server reads the hours in it whatever it is told.
  // The client does not read the field and names that zone when it saves.
  timezone: string;
  schedule: GbSchedule;
};

// A setting by its name on the wire. A save names the ones it changes (`only` of the request), and
// the server takes those and nothing else of what the page sends.
export type GbSettingsField = keyof GbClientSettings;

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
  // Which taking of the answer this is, from a server that keeps a watch. The client names it when it
  // begins to write and when it reports.
  attempt?: number;
};

// Why a claim brought no tasks. Only `not_found` is worth asking again, once: the message of the bot
// can arrive before the server has stored the notification. `missed` is a request that came while nobody
// was answering: the seller has to say first.
// `spam_check` is no refusal: Telegram has refused several answers in a row, and the server waits to be
// told what @SpamBot says about the account (`GbSpamCheckReport`).
//
// `other` is not a word of the server: it stands for one this build does not know, of a server newer
// than it. Such a word is a refusal like any other, with nothing for the client to act on but to ask
// less often. A build that took it for a broken answer counted every claim and every sign of life as a
// failure of the server from then on.
export type GbClaimReason =
  '' | 'server_disabled' | 'denied' | 'disabled' | 'schedule' | 'paused' | 'none' | 'not_found' | 'missed'
  | 'spam_check' | 'other';

export type GbClaimRequest = {
  bot_message_id?: number;
  links?: string[];
  // The seller has agreed to answer what came while nobody was answering, in the watch of this number
  missed_watch?: number;
};

// What came while nobody was answering, as the server counts it
export type GbMissedRequests = {
  // The watch the count belongs to. The seller's answer names it.
  watch: number;
  // RFC 3339, since when nobody was answering
  since: string;
  // How long ago that was, by the clock of the server
  since_seconds: number;
  // The requests of that time that got no answer
  total: number;
  // Those of them that are still fresh enough to answer
  recent: number;
  // How fresh that is
  window_seconds: number;
};

// What a pause is for, when it is not the one after the refusals of Telegram: `flood_wait` is the time
// Telegram itself has asked this account to wait, which no asking of @SpamBot shortens
export type GbPauseCause = 'flood_wait';

// The answer to the sign of life the client sends once a minute while it can answer
export type GbWatchResponse = {
  // Why answers do not go out now, as in a claim; empty when they do
  reason: GbClaimReason;
  // RFC 3339, sent with the `paused` reason
  paused_until?: string;
  paused_by?: GbPauseCause;
  // The requests that wait untaken since the watch began
  live: number;
  // Present while the seller has not said what to do with them
  missed?: GbMissedRequests;
};

export type GbClaimResponse = {
  tasks: GbAutoreplyTask[];
  reason: GbClaimReason;
  // RFC 3339, sent with the `paused` reason
  paused_until?: string;
  paused_by?: GbPauseCause;
};

// What @SpamBot said, as the client tells it to the server
export type GbSpamCheckReport = {
  // `limited`: the bot named the end of the limit. `open`: it answered and named none. `failed`: no
  // answer could be had.
  status: 'limited' | 'open' | 'failed';
  // RFC 3339, with `limited`
  limited_until?: string;
  // The account has Telegram Premium. Its refused answers are then given back to be tried again.
  premium: boolean;
  // What the bot said, or why it could not be asked
  detail?: string;
  // The seller had the bot asked himself, while the answers were on a pause: the server did not send for
  // this word, and takes it while it holds anything back
  manual?: boolean;
};

export type GbSpamCheckResponse = {
  // Why answers do not go out now, as in a claim; empty when they do
  reason: GbClaimReason;
  // RFC 3339, sent with the `paused` reason
  paused_until?: string;
  paused_by?: GbPauseCause;
  // How many refused answers wait to be tried again. They are given like any request that waits.
  retry: number;
};

export type GbAutoreplyStatus =
  'sent' | 'buyer_not_found' | 'buyer_refused' | 'flood_wait' | 'spam_limited' | 'unknown' | 'failed';

// What the server says when the client is about to write an answer. `begun`: write it. `left`: it is not
// this device's to write any more. `repeat`: the buyer has had the seller's one text not long enough ago,
// and the server has closed the answer, so nobody writes it and there is nothing to report.
export type GbStartOutcome = 'begun' | 'left' | 'repeat';

export type GbAutoreplyResult = {
  notification_id: number;
  status: GbAutoreplyStatus;
  detail?: string;
  // The taking the report is about, as the task named it
  attempt?: number;
  // With `flood_wait`: for how long Telegram has told the account to wait, when this client holds all its
  // answers for that long. The server counts the wait from the moment it hears of it, so a report that
  // reaches it later names what is left of the wait by then (`GbKeptReport`).
  wait_seconds?: number;
};

// A report the server has not confirmed, as the browser keeps it until it has
export type GbKeptReport = GbAutoreplyResult & {
  // Device clock in milliseconds: when the wait of `wait_seconds` is over
  wait_until?: number;
};

// How many answers of the seller went out, as the server has counted them from every browser of his
export type GbAutoreplyStats = {
  sent_last_hour: number;
  // Since midnight in Moscow, the clock the hours are read by
  sent_today: number;
};

// Why the answers of a user do not go out at the moment. `other` stands for a word of a newer server.
export type GbClientUserReason = 'server_disabled' | 'denied' | 'disabled' | 'unpaid' | 'paused' | 'schedule'
  | 'spam_check' | 'away' | 'other';

// One who has signed in to the client, as the admins see him. The times are unix seconds.
export type GbClientUser = {
  telegram_user_id: number;
  // Empty when the server knows none
  first_name: string;
  last_name: string;
  username: string;
  // A client of his is open now, and when one asked the server something last
  online: boolean;
  seen_at: number;
  first_seen_at: number;
  // His paid access to the bot is in force
  paid: boolean;
  autoreply: {
    // His own switch
    enabled: boolean;
    // Absent while the answers go out
    reason?: GbClientUserReason;
    // With `paused` alone
    paused_until?: number;
  };
  // Absent when no answer of his has ever gone out
  last_sent_at?: number;
  // Since midnight in Moscow
  sent_today: number;
};

export type GbClientUsers = {
  // How recent the last request of a client that is `online` is
  online_seconds: number;
  users: GbClientUser[];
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
