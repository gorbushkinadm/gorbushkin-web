import { type ApiMessage, ApiMessageEntityTypes } from '../api/types';

const AUTH_TOKEN_RE = /\/auth\/([A-Za-z0-9_-]+)/;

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
