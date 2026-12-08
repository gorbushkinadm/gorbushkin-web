const TRAILING_SLASHES_RE = /\/+$/;
const BOT_APP_NAME_RE = /^[a-z0-9_]{3,30}$/i;
const USERNAME_RE = /^[a-z0-9_]{4,32}$/;

export const GB_API_URL = (import.meta.env.VITE_GB_API_URL || '').trim().replace(TRAILING_SLASHES_RE, '');
// The first bot receives `/login`; a message from any of them is a signal for the client
export const GB_BOT_USERNAMES = parseBotUsernames(import.meta.env.VITE_GB_BOT_USERNAMES);
export const IS_GB_CONFIGURED = Boolean(GB_API_URL && GB_BOT_USERNAMES.length);
// The main site, where the seller answers by hand. Empty when the build names none.
export const GB_SITE_URL = parseSiteUrl(import.meta.env.VITE_GB_SITE_URL);
// Short name of a Mini App. With it the client signs in to the server by the launch data Telegram signs
// for that app, and no `/login` is sent. Empty when the build names none.
export const GB_BOT_APP = parseBotAppName(import.meta.env.VITE_GB_BOT_APP);
// The bot the Mini App belongs to, when it is a bot of its own. Empty when the build names none: the app
// is the first bot's then.
export const GB_BOT_APP_BOT = parseBotUsername(import.meta.env.VITE_GB_BOT_APP_BOT);

export function parseBotUsernames(value?: string) {
  const usernames = (value || '')
    .split(',')
    .map((username) => username.trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean);

  return Array.from(new Set(usernames));
}

// What BotFather takes for a short name; anything else cannot be an app, and Telegram is not asked about it
export function parseBotAppName(value?: string) {
  const name = (value || '').trim();

  return BOT_APP_NAME_RE.test(name) ? name : '';
}

// What cannot be a username names no bot, and Telegram is not asked about it
export function parseBotUsername(value?: string) {
  const username = (value || '').trim().replace(/^@/, '').toLowerCase();

  return USERNAME_RE.test(username) ? username : '';
}

// The address becomes a link on the page, so only a web address is taken
export function parseSiteUrl(value?: string) {
  const address = (value || '').trim();

  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return '';
  }

  return url.protocol === 'https:' || url.protocol === 'http:' ? address : '';
}
