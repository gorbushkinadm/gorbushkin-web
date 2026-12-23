import { type ApiMessage, ApiMessageEntityTypes } from '../api/types';

const AUTH_TOKEN_RE = /\/auth\/([A-Za-z0-9_-]+)/;
// A link to a message of a chat has the same shape when the chat is named "auth"
const TELEGRAM_LINK_RE = /^https?:\/\/(?:www\.)?(?:t|telegram)\.me\//i;

// Whether a link of a message of the bot is its one-time login link. Whoever has the link gets into the
// seller's account on the site, so it is sent nowhere: a message that carries it is no notification of a
// request, and the server is asked nothing about it.
export function getIsAuthLink(link: string) {
  return AUTH_TOKEN_RE.test(link) && !TELEGRAM_LINK_RE.test(link);
}

// The bot sends its one-time login link as plain text, as a text link or as URL buttons, depending on its settings
export function findAuthToken(message: Pick<ApiMessage, 'content' | 'inlineButtons'>) {
  const { text } = message.content;
  const candidates = [
    text?.text,
    ...(text?.entities || []).map((entity) => (
      entity.type === ApiMessageEntityTypes.TextUrl ? entity.url : undefined
    )),
    ...(message.inlineButtons || []).flat().map(({ action }) => (
      action.type === 'url' ? action.url : undefined
    )),
  ];

  for (const candidate of candidates) {
    const token = candidate?.match(AUTH_TOKEN_RE)?.[1];
    if (token) return token;
  }

  return undefined;
}
