const TRAILING_SLASHES_RE = /\/+$/;

export const GB_API_URL = (import.meta.env.VITE_GB_API_URL || '').trim().replace(TRAILING_SLASHES_RE, '');
// The first bot receives `/login`; a message from any of them is a signal for the client
export const GB_BOT_USERNAMES = parseBotUsernames(import.meta.env.VITE_GB_BOT_USERNAMES);
export const IS_GB_CONFIGURED = Boolean(GB_API_URL && GB_BOT_USERNAMES.length);

export function parseBotUsernames(value?: string) {
  const usernames = (value || '')
    .split(',')
    .map((username) => username.trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean);

  return Array.from(new Set(usernames));
}
