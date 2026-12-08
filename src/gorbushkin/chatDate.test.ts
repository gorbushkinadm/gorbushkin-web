import {
  beforeEach, describe, expect, test, vi,
} from 'vitest';

import type { GlobalState } from '../global/types';

import { selectChatListDate } from './chatDate';

const mocks = vi.hoisted(() => ({
  chats: {},
  drafts: {},
  lastMessages: {},
}));

vi.mock('../global/selectors', () => ({
  selectChat: (_: unknown, id: string) => mocks.chats[id],
  selectChatLastMessage: (_: unknown, id: string) => mocks.lastMessages[id],
}));
vi.mock('../global/selectors/threads', () => ({
  selectDraft: (_: unknown, id: string) => mocks.drafts[id],
}));

const GLOBAL = {} as GlobalState;

beforeEach(() => {
  mocks.chats = {};
  mocks.drafts = {};
  mocks.lastMessages = {};
});

describe('Time the list of chats orders a chat by', () => {
  test('Is the time of the last message', () => {
    mocks.chats['701'] = {};
    mocks.lastMessages['701'] = { date: 500 };

    expect(selectChatListDate(GLOBAL, '701')).toBe(500);
  });

  test('Is the time of a draft when the draft is later than the last message', () => {
    mocks.lastMessages['701'] = { date: 500 };
    mocks.drafts['701'] = { date: 800 };
    mocks.lastMessages['702'] = { date: 500 };
    mocks.drafts['702'] = { date: 300 };

    expect(selectChatListDate(GLOBAL, '701')).toBe(800);
    expect(selectChatListDate(GLOBAL, '702')).toBe(500);
  });

  test('Is the day a group was joined while nobody has written there since', () => {
    mocks.chats['-900'] = { creationDate: 900 };
    mocks.lastMessages['-900'] = { date: 400 };

    expect(selectChatListDate(GLOBAL, '-900')).toBe(900);
  });

  test('Is nothing for a chat the app has not loaded', () => {
    expect(selectChatListDate(GLOBAL, '999')).toBe(0);
  });
});
