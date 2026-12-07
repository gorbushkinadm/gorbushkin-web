import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

const SITE_URL = 'https://gorbushkinbot.ru';

// The address is read from the build settings when the module loads, so every case loads the modules anew,
// the renderer among them: a component is drawn by the copy of the renderer it was built with
async function render(siteUrl: string, isOnAuthScreen?: boolean, folderLinkId?: number) {
  vi.resetModules();
  vi.doMock('../config', () => ({ GB_SITE_URL: siteUrl }));
  // The folder the way into the settings stands under is known from the state of the app and of the module
  vi.doMock('./useGbFolderLinkId', () => ({ default: () => folderLinkId }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // The window itself talks to the server and to Telegram; here it is enough to see whether it is open
  vi.doMock('./GorbushkinModal', () => ({
    default: ({ isOpen }: { isOpen: boolean }) => (
      isOpen ? createElement('div', { className: 'settings-window' }) : undefined
    ),
  }));

  const container = document.createElement('div');
  document.body.appendChild(container);

  // Without JSX: the test files are compiled without the JSX settings of the app
  if (isOnAuthScreen === undefined) {
    const { default: GorbushkinTabs } = await import('./GorbushkinTabs');
    TeactDOM.render(createElement(GorbushkinTabs, {}), container);
  } else {
    const { default: GorbushkinNotice } = await import('./GorbushkinNotice');
    TeactDOM.render(createElement(GorbushkinNotice, { isOnAuthScreen }), container);
  }

  return container;
}

function getLinkTo(container: HTMLElement, href: string) {
  return Array.from(container.querySelectorAll('a')).find((link) => link.getAttribute('href') === href);
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.doUnmock('../config');
  vi.doUnmock('./GorbushkinModal');
  vi.doUnmock('./useGbFolderLinkId');
});

describe('Tabs of the two sites', () => {
  test('Lead to the main site in a new browser tab and mark this site as the current one', async () => {
    const container = await render(SITE_URL);

    const tabs = Array.from(container.querySelector('nav')!.children);
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Автоответчик', 'Ручные ответы']);

    const [autoTab, manualTab] = tabs;
    expect(manualTab.tagName).toBe('A');
    expect(manualTab.getAttribute('href')).toBe(SITE_URL);
    // The client answers only while its page stays open, so the site must not replace it
    expect(manualTab.getAttribute('target')).toBe('_blank');
    expect(manualTab.getAttribute('rel')).toBe('noopener');

    expect(autoTab.tagName).toBe('SPAN');
    expect(autoTab.getAttribute('aria-current')).toBe('page');
    expect(container.querySelectorAll('a').length).toBe(1);
  });

  test('Are not shown by a build that names no main site', async () => {
    const container = await render('');

    expect(container.querySelector('nav')).toBeNull();
    expect(container.querySelectorAll('a').length).toBe(0);
  });
});

describe('Way into the settings of the auto-reply', () => {
  test('Stands under the tabs and opens the window of the module', async () => {
    const container = await render(SITE_URL);

    const button = container.querySelector('button')!;
    expect(button.textContent).toBe('Настройки автоответов');
    expect(button.getAttribute('type')).toBe('button');
    // After the tabs, not among them: it is not one of the two sites
    expect(container.querySelector('nav')!.contains(button)).toBe(false);
    expect(container.querySelector('nav')!.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();

    expect(container.querySelector('.settings-window')).toBeNull();
    button.click();
    await vi.waitFor(() => expect(container.querySelector('.settings-window')).not.toBeNull());
  });

  // The main menu no longer leads to the window, so this is the only way in
  test('Is there in a build that names no main site as well', async () => {
    const container = await render('');

    expect(container.textContent).toBe('Настройки автоответов');
  });

  test('Leaves this place while the seller has the folder of the answers, and the tabs stay', async () => {
    const container = await render(SITE_URL, undefined, 2);

    expect(container.querySelector('button')).toBeNull();
    expect(Array.from(container.querySelector('nav')!.children).map((tab) => tab.textContent))
      .toEqual(['Автоответчик', 'Ручные ответы']);
  });
});

describe('Way into the settings under the folder of the answers', () => {
  async function renderFolderLink(folderId: number | undefined, folderLinkId: number | undefined) {
    vi.resetModules();
    vi.doMock('../config', () => ({ GB_SITE_URL: SITE_URL }));
    vi.doMock('./useGbFolderLinkId', () => ({ default: () => folderLinkId }));

    const { createElement } = await import('../../lib/teact/teact');
    const { default: TeactDOM } = await import('../../lib/teact/teact-dom');
    vi.doMock('./GorbushkinModal', () => ({
      default: ({ isOpen }: { isOpen: boolean }) => (
        isOpen ? createElement('div', { className: 'settings-window' }) : undefined
      ),
    }));
    const { default: GorbushkinFolderLink } = await import('./GorbushkinFolderLink');

    const container = document.createElement('div');
    document.body.appendChild(container);
    TeactDOM.render(createElement(GorbushkinFolderLink, { folderId }), container);

    return container;
  }

  test('Stands there and opens the window of the module', async () => {
    const container = await renderFolderLink(2, 2);

    const button = container.querySelector('button')!;
    expect(button.textContent).toBe('Настройки автоответов');

    button.click();
    await vi.waitFor(() => expect(container.querySelector('.settings-window')).not.toBeNull());
  });

  test.each([
    ['another folder', 3, 2],
    ['all the chats', undefined, 2],
    ['any folder of a seller who keeps none for the answers', 2, undefined],
    ['all the chats of a seller who keeps no such folder', undefined, undefined],
  ])('Is not shown under %s', async (_, folderId, folderLinkId) => {
    const container = await renderFolderLink(folderId, folderLinkId);

    expect(container.textContent).toBe('');
  });
});

describe('Notice of the unofficial client', () => {
  test('Offers the way back to the main site on the login screens, in a new browser tab', async () => {
    const container = await render(SITE_URL, true);

    const siteLink = getLinkTo(container, SITE_URL)!;
    expect(siteLink.textContent).toBe('Ручные ответы');
    expect(siteLink.getAttribute('target')).toBe('_blank');
    expect(siteLink.getAttribute('rel')).toBe('noopener');
    expect(container.textContent).toContain('Неофициальный клиент. Работает на Telegram API');
  });

  test('Has no such link in the window of the module, where the tabs are next to it', async () => {
    const container = await render(SITE_URL, false);

    expect(getLinkTo(container, SITE_URL)).toBeUndefined();
    expect(container.textContent).toContain('Неофициальный клиент. Работает на Telegram API');
  });

  test('Is plain text on the login screens of a build that names no main site', async () => {
    const container = await render('', true);

    expect(container.textContent).toBe('Неофициальный клиент. Работает на Telegram API');
    expect(container.querySelectorAll('a').length).toBe(0);
  });

  test('Leads to the source code from the window of the module, and not from the login screens', async () => {
    const { SOURCE_CODE_URL } = await import('../branding');

    const inWindow = await render(SITE_URL, false);
    const sourceLink = getLinkTo(inWindow, SOURCE_CODE_URL)!;
    expect(sourceLink.textContent).toBe('Исходный код');
    expect(sourceLink.getAttribute('target')).toBe('_blank');

    const onLogin = await render(SITE_URL, true);
    expect(getLinkTo(onLogin, SOURCE_CODE_URL)).toBeUndefined();
    expect(onLogin.textContent).not.toContain('Исходный код');
  });

  // Whoever is handed the build without signing in still has to be told where its source is
  test('Is backed by `license.txt` of the build, which names the license and the same address', async () => {
    const { readFileSync } = await import('fs');
    const { resolve } = await import('path');
    const { SOURCE_CODE_URL } = await import('../branding');

    const notice = readFileSync(resolve(process.cwd(), 'public/license.txt'), 'utf8');
    expect(notice).toContain(SOURCE_CODE_URL);
    expect(notice).toContain('GNU General Public License, version 3');
  });
});
