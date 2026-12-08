import type { GlobalState } from '../global/types';
import { MAIN_THREAD_ID } from '../api/types';

import { selectChat, selectChatLastMessage } from '../global/selectors';
import { selectDraft } from '../global/selectors/threads';

// The time the list of chats orders a chat by, counted the way `buildChatSummary` of
// `util/folderManager.ts` counts it: the last message of the chat, whoever wrote it, a draft of the
// seller, the day the chat was made or joined. What moves no chat up the list is no part of it: an
// edit, a reaction, a message read.
export function selectChatListDate(global: GlobalState, chatId: string) {
  return Math.max(
    selectChat(global, chatId)?.creationDate || 0,
    selectDraft(global, chatId, MAIN_THREAD_ID)?.date || 0,
    selectChatLastMessage(global, chatId)?.date || 0,
  );
}
