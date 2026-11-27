import { type ApiMessage, ApiMessageEntityTypes } from '../api/types';

const HTTP_LINK_RE = /^https?:\/\//i;

export type BotNotification = {
  botMessageId: number;
  // Every http(s) link of the message: the server finds the stored notification by them
  links: string[];
  // The author as Telegram attached them to the message, when the bot may link to them by id
  authorUserId?: string;
};

// Buttons and links are told apart by what they lead to. Their captions are set in the bot settings.
export function parseBotMessage(message: Pick<ApiMessage, 'id' | 'content' | 'inlineButtons'>): BotNotification {
  const buttons = (message.inlineButtons || []).flat();
  const entities = message.content.text?.entities || [];

  const links = [
    ...buttons.map(({ action }) => (action.type === 'url' ? action.url : undefined)),
    ...entities.map((entity) => (entity.type === ApiMessageEntityTypes.TextUrl ? entity.url : undefined)),
  ].filter((link): link is string => Boolean(link && HTTP_LINK_RE.test(link)));

  let authorUserId: string | undefined;
  for (const { action } of buttons) {
    if (action.type === 'userProfile') {
      authorUserId = action.userId;
      break;
    }
  }
  if (!authorUserId) {
    for (const entity of entities) {
      if (entity.type === ApiMessageEntityTypes.MentionName) {
        authorUserId = entity.userId;
        break;
      }
    }
  }

  return {
    botMessageId: message.id,
    links: Array.from(new Set(links)),
    authorUserId,
  };
}
