import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

const SITE_URL = 'https://gorbushkinbot.ru';

// The address of the main site is read when the module loads, so every case loads the modules anew,
// the renderer among them: a component is drawn by the copy of the renderer it was built with
async function render(siteUrl: string, onEnter: NoneToVoidFunction = () => {}) {
  vi.resetModules();
  vi.doMock('../config', () => ({ GB_SITE_URL: siteUrl }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');
  const { default: GorbushkinLanding } = await import('./GorbushkinLanding');

  const container = document.createElement('div');
  document.body.appendChild(container);
  // Without JSX: the test files are compiled without the JSX settings of the app
  TeactDOM.render(createElement(GorbushkinLanding, { onEnter }), container);

  return container;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.doUnmock('../config');
});

describe('The page that introduces the client', () => {
  test('Says whose site this is and that it is not Telegram', async () => {
    const container = await render(SITE_URL);
    const text = container.textContent || '';

    expect(text).toContain('Неофициальный веб-клиент для Telegram');
    expect(text).toContain('Это не Telegram и не сайт Telegram');
    // Nobody is asked about the forwarding later, so it is told here
    expect(text).toContain('клиент может пересылать на сервер');
    expect(text).toContain('Сайт сервиса — gorbushkinbot.ru.');
    expect(text).toContain('Неофициальный клиент. Работает на Telegram API');
  });

  // What a phishing page is told by: fields that ask for a number, a code or a password, and a QR code
  test('Asks for nothing: no fields, no QR code, one button', async () => {
    const container = await render(SITE_URL);

    expect(container.querySelectorAll('input, canvas, svg').length).toBe(0);
    expect(container.querySelectorAll('button').length).toBe(1);
  });

  test('Leads to the login screens only by its button', async () => {
    const onEnter = vi.fn();
    const container = await render(SITE_URL, onEnter);

    expect(onEnter).not.toHaveBeenCalled();
    container.querySelector('button')!.click();
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  test('Points to the license of the build and to the main site', async () => {
    const container = await render(SITE_URL);
    const hrefs = Array.from(container.querySelectorAll('a')).map((link) => link.getAttribute('href'));

    expect(hrefs).toEqual([SITE_URL, './license.txt']);
  });

  test('Names no main site in a build that has none', async () => {
    const container = await render('');

    expect(container.textContent).not.toContain('Сайт сервиса —');
    expect(container.textContent).not.toContain('Ручные ответы');
    expect(container.querySelectorAll('a').length).toBe(1);
  });
});
