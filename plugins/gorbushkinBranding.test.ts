import {
  mkdir, mkdtemp, readFile, rm, writeFile,
} from 'fs/promises';
import type { IncomingMessage, ServerResponse } from 'http';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

import buildGorbushkinBrandingPlugin, {
  findTelegramMention, rebrandBuild, rebrandManifest, rebrandPage,
} from './gorbushkinBranding';

const APP_TITLE = 'Gorbushkin Chat';
const APP_DESCRIPTION = 'Неофициальный клиент для продавцов «Горбушки». Работает на Telegram API.';
const CSP = 'default-src \'self\'; connect-src \'self\' wss://*.web.telegram.org blob: http: https: wss: ;';
const INDEX_PAGE = `<!DOCTYPE html><html><head><title>${APP_TITLE}</title>
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="description" content="${APP_DESCRIPTION}">
</head><body id="root"><noscript><h1>${APP_TITLE}</h1></noscript></body></html>`;
const UPSTREAM_MANIFEST = JSON.stringify({
  id: '/',
  name: 'Telegram Web',
  short_name: 'Telegram Web',
  description: 'Telegram is a cloud-based mobile and desktop messaging app with a focus on security and speed.',
  start_url: './',
});

// The pages as upstream ships them today: when an update changes one, the replacements have to follow
const readPublicFile = (fileName: string) => readFile(resolve(process.cwd(), 'public', fileName), 'utf8');

let outDir: string;

async function writeBuildFile(fileName: string, content: string) {
  const filePath = join(outDir, fileName);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
}

const readBuildFile = (fileName: string) => readFile(join(outDir, fileName), 'utf8');
const getIsInBuild = (fileName: string) => readBuildFile(fileName).then(() => true, () => false);

// What a production build leaves in its folder, as far as the plugin is concerned
async function writeBuild() {
  await writeBuildFile('index.html', INDEX_PAGE);
  await writeBuildFile('site.webmanifest', UPSTREAM_MANIFEST);
  await writeBuildFile('site_apple.webmanifest', UPSTREAM_MANIFEST);
  await writeBuildFile('share/index.html', await readPublicFile('share/index.html'));
  await writeBuildFile('compatTest.js', await readPublicFile('compatTest.js'));
  await writeBuildFile('get/index.html', await readPublicFile('get/index.html'));
  await writeBuildFile('get/mac.html', '<title>Telegram A for Mac</title>');
  await writeBuildFile('img-apple-160/_unknowns.php', '<?php echo "x";');
  await writeBuildFile('img-apple-160/1f600.png', 'png');
  await writeBuildFile('assets/index-B6WG0lF1.js', 'const name = "Telegram Premium";');
}

beforeEach(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'gb-branding-'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(outDir, { recursive: true, force: true });
});

describe('Finished build', () => {
  test('Carries neither the download pages of Telegram\'s apps nor the script of the emoji set', async () => {
    await writeBuild();

    await rebrandBuild(outDir, APP_TITLE);

    expect(await getIsInBuild('get/index.html')).toBe(false);
    expect(await getIsInBuild('get/mac.html')).toBe(false);
    expect(await getIsInBuild('img-apple-160/_unknowns.php')).toBe(false);
    expect(await getIsInBuild('img-apple-160/1f600.png')).toBe(true);
    expect(await getIsInBuild('assets/index-B6WG0lF1.js')).toBe(true);
  });

  test('Names the client in the manifests and on the page of a failed share', async () => {
    await writeBuild();

    await rebrandBuild(outDir, APP_TITLE);

    expect(JSON.parse(await readBuildFile('site.webmanifest'))).toMatchObject({
      id: '/', name: APP_TITLE, short_name: APP_TITLE, description: APP_DESCRIPTION, start_url: './',
    });
    expect(JSON.parse(await readBuildFile('site_apple.webmanifest')).name).toBe(APP_TITLE);

    const sharePage = await readBuildFile('share/index.html');
    expect(sharePage).toContain(`<title>${APP_TITLE}</title>`);
    expect(sharePage).toContain('An error occurred during sharing');
    expect(sharePage).not.toMatch(/telegram/i);
  });

  test('Does not send a visitor with an old browser to "our native clients"', async () => {
    await writeBuild();

    await rebrandBuild(outDir, APP_TITLE);

    const compatTest = await readBuildFile('compatTest.js');
    expect(compatTest).toContain('<h3>Your browser is not supported</h3><p>Please, update it.</p>');
    expect(compatTest).not.toMatch(/telegram/i);
    // The rest of the script is the check itself
    expect(compatTest).toContain('window.isCompatTestPassed = true;');
  });

  test('Fails when a page that upstream has added speaks for Telegram', async () => {
    await writeBuild();
    await writeBuildFile('promo/index.html', '<html><head><title>Get Telegram Web</title></head></html>');

    await expect(rebrandBuild(outDir, APP_TITLE)).rejects.toThrow(/`promo\/index\.html` still mentions Telegram/);
  });

  test('Fails when a page it rewrites has changed', async () => {
    await writeBuild();
    await writeBuildFile('share/index.html', '<html><head><meta name="title" content="Telegram Web"></head></html>');

    await expect(rebrandBuild(outDir, APP_TITLE)).rejects.toThrow(/`share\/index\.html` has changed/);
  });

  test('Leaves a build that has failed alone', async () => {
    await writeBuildFile('get/index.html', '<title>Telegram A Desktop</title>');

    await rebrandBuild(outDir, APP_TITLE);

    expect(await getIsInBuild('get/index.html')).toBe(true);
  });
});

describe('Pages', () => {
  test('Takes any title, with characters that mean something to HTML or to a replacement', () => {
    const page = '<head><title>Telegram Web</title></head>';

    expect(rebrandPage('share/index.html', page, 'A & B <chat> $& $1'))
      .toBe('<head><title>A &amp; B &lt;chat&gt; $&amp; $1</title></head>');
  });

  test('Tells where a page speaks for Telegram', () => {
    expect(findTelegramMention('<title>Telegram Web</title>')).toBe('<title>Telegram Web</title>');
    expect(findTelegramMention(`<p>${'x'.repeat(200)} Open telegram now</p>`)).toMatch(/^x+ Open telegram now<\/p>$/);
  });

  test('Lets through what tells about the service the client works with', () => {
    expect(findTelegramMention(INDEX_PAGE)).toBeUndefined();
    expect(findTelegramMention(rebrandManifest(UPSTREAM_MANIFEST, APP_TITLE))).toBeUndefined();
    expect(findTelegramMention('<p>Nothing of the kind</p>')).toBeUndefined();
  });

  test('Does not let another address of Telegram pass for a server of its API', () => {
    expect(findTelegramMention('<a href="https://telegram.org/dl">native clients</a>')).toBeDefined();
    expect(findTelegramMention('<link rel="canonical" href="https://web.telegram.org/a/">')).toBeDefined();
  });
});

describe('Plugin', () => {
  type Hooks = {
    configResolved: (config: { root: string; command: string; build: { outDir: string } }) => void;
    closeBundle: () => Promise<void>;
    configureServer: { handler: (server: { middlewares: { use: (middleware: Middleware) => void } }) => void };
    transformIndexHtml: { handler: (html: string) => string };
  };
  type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

  function buildPlugin(command: 'build' | 'serve') {
    vi.stubEnv('APP_TITLE', APP_TITLE);
    const plugin = buildGorbushkinBrandingPlugin() as unknown as Hooks;
    plugin.configResolved({ root: outDir, command, build: { outDir: '.' } });

    return plugin;
  }

  function request(plugin: Hooks, url: string) {
    let middleware!: Middleware;
    plugin.configureServer.handler({
      middlewares: {
        use: (handler) => {
          middleware = handler;
        },
      },
    });

    const end = vi.fn();
    const res = { statusCode: 200, end: end as (chunk?: unknown) => void };
    const next = vi.fn();
    middleware({ url } as IncomingMessage, res as unknown as ServerResponse, next);

    return { res, next, end };
  }

  test('Cleans the folder up after a build and never while the dev server runs', async () => {
    await writeBuild();

    await buildPlugin('serve').closeBundle();
    expect(await getIsInBuild('get/index.html')).toBe(true);

    await buildPlugin('build').closeBundle();
    expect(await getIsInBuild('get/index.html')).toBe(false);
    expect(await readBuildFile('share/index.html')).toContain(`<title>${APP_TITLE}</title>`);
  });

  test.each([
    '/get/', '/get/index.html', '/get', '/get/mac.html?utm=1', '/img-apple-160/_unknowns.php',
  ])('Does not serve %s from the dev server either', (url) => {
    const { res, next, end } = request(buildPlugin('serve'), url);

    expect(res.statusCode).toBe(404);
    expect(end).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
  });

  test.each(['/', '/getting-started', '/assets/index.js', '/share/'])('Lets %s through', (url) => {
    const { res, next } = request(buildPlugin('serve'), url);

    expect(res.statusCode).toBe(200);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test('Renames the app in a manifest the dev server answers with', () => {
    const { res, next, end } = request(buildPlugin('serve'), '/site.webmanifest?v=1');
    expect(next).toHaveBeenCalledTimes(1);

    // The upstream middleware comes next and answers through the same response
    res.end(UPSTREAM_MANIFEST);

    expect(JSON.parse(end.mock.calls[0][0] as string)).toMatchObject({
      name: APP_TITLE, short_name: APP_TITLE, description: APP_DESCRIPTION,
    });
  });

  test('Fails on a start page that still speaks for Telegram', () => {
    const { handler } = buildPlugin('serve').transformIndexHtml;

    expect(() => handler('<html><head><title>Telegram Web</title></head><body></body></html>'))
      .toThrow(/`index\.html` still mentions Telegram/);
    expect(handler('<html><head><title>%TG_APP_TITLE%</title></head><body></body></html>'))
      .toContain('%TG_APP_TITLE%');
  });
});
