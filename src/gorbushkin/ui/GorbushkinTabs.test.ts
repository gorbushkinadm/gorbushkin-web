import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

const SITE_URL = 'https://gorbushkinbot.ru';

// The address is read from the build settings when the module loads, so every case loads the modules anew,
// the renderer among them: a component is drawn by the copy of the renderer it was built with
async function render(siteUrl: string, isOnAuthScreen?: boolean) {
  vi.resetModules();
  vi.doMock('../config', () => ({ GB_SITE_URL: siteUrl }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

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
});

describe('Tabs of the two sites', () => {
  test('Lead to the main site in a new browser tab and mark this site as the current one', async () => {
    const container = await render(SITE_URL);

    const tabs = Array.from(container.querySelector('nav')!.children);
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Отвечать вручную', 'Отвечать автоматически']);

    const [manualTab, autoTab] = tabs;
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
    expect(container.textContent).toBe('');
  });
});

describe('Notice of the unofficial client', () => {
  test('Offers the way back to the main site on the login screens, in a new browser tab', async () => {
    const container = await render(SITE_URL, true);

    const siteLink = getLinkTo(container, SITE_URL)!;
    expect(siteLink.textContent).toBe('Отвечать вручную');
    expect(siteLink.getAttribute('target')).toBe('_blank');
    expect(siteLink.getAttribute('rel')).toBe('noopener');
    expect(container.textContent).toContain('Неофициальный клиент. Работает на Telegram API');
  });

  test('Has no such link in the window of the module, where the tabs are next to it', async () => {
    const container = await render(SITE_URL, false);

    expect(getLinkTo(container, SITE_URL)).toBeUndefined();
    expect(container.textContent).toContain('Неофициальный клиент. Работает на Telegram API');
  });

  test('Stays as it was in a build that names no main site', async () => {
    const container = await render('', true);

    expect(container.textContent).not.toContain('Отвечать вручную');
    expect(container.querySelectorAll('a').length).toBe(1);
  });
});
