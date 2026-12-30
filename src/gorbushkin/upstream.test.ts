import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, test } from 'vitest';

// The module lives in files of its own, and the app reaches it through a few lines in files of upstream.
// A merge of upstream may drop such a line without a conflict and without a type error: the app then
// builds and runs, only without that part of the module. Every line is named here, so that a merge that
// lost one fails the tests. `GORBUSHKIN.md` tells what each line is for.

const ROOT_DIR = process.cwd();

// File of upstream → what it has to contain
const HOOKS: [string, string[]][] = [
  ['src/global/actions/all.ts', ['import \'../../gorbushkin\';']],
  ['src/api/gramjs/methods/index.ts', ['export * from \'./gorbushkin\';']],
  ['src/components/auth/Auth.tsx', [
    'const [hasEnteredClient, enterClient] = useLandingGate();',
    '<GorbushkinLanding onEnter={enterClient} />',
    '<GorbushkinNotice isOnAuthScreen />',
  ]],
  ['src/components/left/ChatFolderModal.tsx', ['addGbFolderChats(Number(folderId), includedChatIds).includes(chatId)']],
  ['src/util/folderManager.ts', ['new Set(addGbFolderChats(folder.id, folder.includedChatIds))']],
  ['src/global/actions/api/chats.ts', [
    'if (toggleGbFolderChatPinned(folderId, id, tabId)) return;',
    'const { idsToRemove, idsToAdd } = takeGbFolderEdits(payload, tabId);',
    'void callApi(getGbFolderSaveMethod(id), {',
  ]],
  ['src/global/actions/api/messages.ts', ['takeChatOutOfGbFolder(global.chatFolders.byId, chatId)']],
  ['src/util/localization/index.ts', ['return applyBranding(langKey, string);']],
  ['src/util/websync.ts', [
    'const IS_WEBSYNC_DISABLED = true;',
    'if (IS_WEBSYNC_DISABLED || IS_TAURI) return undefined;',
    'if (IS_WEBSYNC_DISABLED || DEBUG || IS_TAURI) return;',
    'if (IS_WEBSYNC_DISABLED || DEBUG || IS_TAURI) {',
  ]],
  ['src/components/ui/ConfirmDialog.tsx', ['PAGE_TITLE : undefined']],
  ['src/components/main/BotTrustModal.tsx', ['type === \'game\' ? PAGE_TITLE']],
  ['src/components/main/Dialogs.tsx', ['title = PAGE_TITLE', 'return PAGE_TITLE;']],
  ['src/util/passcode/passkey.ts', ['const RP_NAME = PAGE_TITLE;']],
  ['src/hooks/useMessageMediaMetadata.ts', ['|| PAGE_TITLE;']],
  ['vite.config.ts', ['buildGorbushkinBrandingPlugin(),']],
];

// What the bar over the page takes for granted about the app. It is rendered apart from the app and moves
// the app down with a stylesheet of its own (`ui/GorbushkinStatusBar.module.scss`), so no line of upstream
// knows about it. The stylesheet names these things of the app.
const BAR_GROUNDS: [string, string[]][] = [
  // The element the stylesheet moves and the screen the bar is shown with
  ['src/components/main/Main.tsx', ['id="Main"']],
  ['src/components/main/Main.scss', ['#Main {', 'var(--vh, 1vh)']],
  // The hundredth of the window height that the stylesheet gives `#Main` a shorter copy of
  ['src/util/windowSize.ts', ['document.documentElement.style.setProperty(\'--vh\'']],
  // What the app shows over the whole window is rendered outside `#Main`
  ['index.html', ['<div id="portals"></div>']],
];

// What the question at the closing of the tab takes for granted (`closeGuard.ts`): the app gives a tab up
// for gone when its page goes, and not when the browser announces that it may, so a seller who answers the
// question with "stay" keeps the tab the answers go from. `closeGuardTabs.test.ts` holds what that comes to;
// these lines tell which of the two has changed when it fails.
const CLOSE_GROUNDS: [string, string[]][] = [
  ['src/util/establishMultitabRole.ts', [
    'window.addEventListener(\'pagehide\', signalTokenDead);',
    'window.addEventListener(\'pagehide\', () => tabClosed.resolve());',
  ]],
  // A page the browser is about to leave is marked as one nobody looks at, which the module takes back
  // once the page has stayed
  ['src/components/main/Main.tsx', ['useBeforeUnload(handleBlur);']],
];

// What the answers take for granted about the sending of the app (`telegram.ts`): the draft of the chat is
// dropped only when the one who sends says so. `telegramRequest.test.ts` holds the request itself.
const SEND_GROUNDS: [string, string[]][] = [
  ['src/api/gramjs/methods/messages.ts', ['clearDraft: shouldClearDraft || undefined,']],
];

// Files of upstream that the module once had a line in and has left
const FREED_FILES = [
  'src/components/left/main/LeftMain.tsx',
  'src/components/left/main/ChatFolders.tsx',
  'src/components/left/main/LeftSideMenuItems.tsx',
];

function read(fileName: string) {
  return readFileSync(resolve(ROOT_DIR, fileName), 'utf8');
}

describe('Lines of the module in the files of upstream', () => {
  test.each(HOOKS)('%s still has them', (fileName, lines) => {
    const source = read(fileName);

    lines.forEach((line) => {
      expect(source, `"${line}" is gone from ${fileName}`).toContain(line);
    });
  });

  test('The page reports nothing to the sites of Telegram', () => {
    expect(read('vite.config.ts')).not.toContain('_websync_');
  });

  test.each(FREED_FILES)('%s has none any more', (fileName) => {
    expect(read(fileName).toLowerCase()).not.toContain('gorbushkin');
  });
});

describe('What the module takes for granted about the app', () => {
  test.each([...BAR_GROUNDS, ...CLOSE_GROUNDS, ...SEND_GROUNDS])('%s still has it', (fileName, lines) => {
    const source = read(fileName);

    lines.forEach((line) => {
      expect(source, `"${line}" is gone from ${fileName}`).toContain(line);
    });
  });
});
