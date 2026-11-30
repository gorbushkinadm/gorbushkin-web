import { access, readdir, readFile, rm, writeFile } from 'fs/promises';
import type { ServerResponse } from 'http';
import { resolve } from 'path';
import type { Plugin } from 'vite';

const DEFAULT_APP_TITLE = 'Gorbushkin Chat';
const APP_DESCRIPTION = 'Неофициальный клиент для продавцов «Горбушки». Работает на Telegram API.';
const OUT_DIR = 'dist/gorbushkin';
const INDEX_FILE_NAME = 'index.html';
const MANIFEST_FILE_NAMES = ['site.webmanifest', 'site_apple.webmanifest'];
const DESCRIPTION_META_RE = /(<meta\s+(?:name|property)="(?:og:|twitter:)?description"\s+content=")[^"]*(")/g;
const NOSCRIPT_TITLE_RE = /(<noscript>[\s\S]*?<h1>)[^<]*(<\/h1>)/;
const TELEGRAM_RE = /telegram/i;
// Mentions that tell what the client works with, not what it is: its own description
// and the addresses of the Telegram servers in the content security policy
const ALLOWED_MENTIONS = [APP_DESCRIPTION, '*.web.telegram.org'];
const MENTION_CONTEXT_LENGTH = 60;

// What upstream ships for itself, and a site that is not Telegram must not carry: the download pages
// of Telegram's own desktop apps, and a helper script that comes along with the emoji pictures.
// The files stay in the sources, where a removal would clash with every upstream update.
const FOREIGN_PATHS = ['get', 'img-apple-160/_unknowns.php'];
const FOREIGN_URL_RE = /^\/get(?:\/|$)|\.php$/;
const STATUS_NOT_FOUND = 404;

// Pages that reach the build as they are, without the placeholders of `index.html`
const PAGE_FILE_RE = /\.(?:html|webmanifest)$/;
// The page of a browser that is too old is written into the document by this script
const COMPAT_TEST_FILE_NAME = 'compatTest.js';

type Replacement = [pattern: RegExp, replacement: string];

// Where a copied page speaks for Telegram, and what it says for this client instead
const PAGE_REPLACEMENTS: Record<string, (appTitle: string) => Replacement[]> = {
  // Shown when something shared from another app arrives and the service worker has not taken it
  'share/index.html': (appTitle) => [
    [/<title>[^<]*<\/title>/, `<title>${escapeHtml(appTitle)}</title>`],
  ],
  // Upstream sends the visitor to "our native clients", which are Telegram's
  [COMPAT_TEST_FILE_NAME]: () => [
    [
      /<p>Please, update it or use our <a href="https:\/\/telegram\.org\/dl"[^>]*>native clients<\/a>\.<\/p>/,
      '<p>Please, update it.</p>',
    ],
  ],
};

// Keeps every rebranding of the upstream build in one place, so `index.html`, `public/`
// and `plugins/webManifest.ts` stay intact
export default function buildGorbushkinBrandingPlugin(): Plugin {
  // `vite.config.ts` copies `.env` into `process.env` before it creates the plugins
  const appName = process.env.APP_NAME || DEFAULT_APP_TITLE;
  const appTitle = process.env.APP_TITLE || DEFAULT_APP_TITLE;
  let outDir = OUT_DIR;
  let isBuild = false;

  return {
    name: 'gorbushkin-branding',
    config(_, { command }) {
      // Without it `vite.config.ts` writes `web.telegram.org` into the canonical URL, the social image
      // and the manifest id
      if (command === 'build' && !process.env.BASE_URL) {
        throw new Error('[gorbushkin-branding] Set `BASE_URL` to the public address of the deployment');
      }

      // Vite reads `TG_*` variables after this hook, which replaces the upstream "Telegram" defaults
      process.env.TG_APP_NAME = appName;
      process.env.TG_APP_TITLE = appTitle;

      return {
        // Upstream tracks its own builds in `dist/`. This subfolder is ignored by Git,
        // and the upstream ESLint, Stylelint and dev server configs already skip `dist/`.
        build: { outDir: OUT_DIR },
      };
    },
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === 'build';
    },
    transformIndexHtml: {
      // Runs before Vite substitutes `%TG_*%` placeholders
      order: 'pre',
      handler(html) {
        const result = html
          .replace(DESCRIPTION_META_RE, (_, start: string, end: string) => `${start}${APP_DESCRIPTION}${end}`)
          .replace(NOSCRIPT_TITLE_RE, (_, start: string, end: string) => `${start}%TG_APP_TITLE%${end}`);

        assertNoTelegramMention(INDEX_FILE_NAME, result);

        return result;
      },
    },
    configureServer: {
      // Registers the middleware ahead of the upstream `web-manifest` one, whose response it rewrites,
      // and ahead of the ones that serve static files
      order: 'pre',
      handler(server) {
        server.middlewares.use((req, res, next) => {
          const path = req.url?.split('?')[0] || '';
          if (FOREIGN_URL_RE.test(path)) {
            res.statusCode = STATUS_NOT_FOUND;
            res.end();
            return;
          }

          if (MANIFEST_FILE_NAMES.includes(path.slice(1))) {
            rebrandManifestResponse(res, appTitle);
          }

          next();
        });
      },
    },
    // After every plugin has written its files, the copied ones included
    async closeBundle() {
      if (isBuild) await rebrandBuild(outDir, appTitle);
    },
  };
}

// Makes the finished folder speak for this client only. Fails the build when a page still speaks for Telegram:
// upstream has changed one or added one, and the lists above have to follow.
export async function rebrandBuild(outDir: string, appTitle: string) {
  // A build that has failed leaves nothing to work on, and its own error is the one to show
  if (!await getIsFile(resolve(outDir, INDEX_FILE_NAME))) return;

  await Promise.all(FOREIGN_PATHS.map((path) => rm(resolve(outDir, path), { recursive: true, force: true })));

  await Promise.all(MANIFEST_FILE_NAMES.map((fileName) => (
    rewriteFile(resolve(outDir, fileName), (source) => rebrandManifest(source, appTitle))
  )));
  await Promise.all(Object.keys(PAGE_REPLACEMENTS).map((fileName) => (
    rewriteFile(resolve(outDir, fileName), (source) => rebrandPage(fileName, source, appTitle))
  )));

  const fileNames = await readdir(outDir, { recursive: true });
  const pageFileNames = fileNames.filter((fileName) => PAGE_FILE_RE.test(fileName)).concat(COMPAT_TEST_FILE_NAME);
  await Promise.all(pageFileNames.map(async (fileName) => {
    assertNoTelegramMention(fileName, await readFile(resolve(outDir, fileName), 'utf8'));
  }));
}

export function rebrandPage(fileName: string, source: string, appTitle: string) {
  return PAGE_REPLACEMENTS[fileName](appTitle).reduce((result, [pattern, replacement]) => {
    if (!pattern.test(result)) {
      throw new Error(`[gorbushkin-branding] \`${fileName}\` has changed, update its replacements`);
    }

    // A function, so that `$` in the title is not read as a reference to the match
    return result.replace(pattern, () => replacement);
  }, source);
}

export function rebrandManifest(source: string, appTitle: string) {
  const manifest = JSON.parse(source) as Record<string, unknown>;

  return JSON.stringify({
    ...manifest,
    name: appTitle,
    short_name: appTitle,
    description: APP_DESCRIPTION,
  }, undefined, 2);
}

// The place where a page names Telegram in a way that is not allowed, with some text around it
export function findTelegramMention(source: string) {
  const text = ALLOWED_MENTIONS.reduce((result, mention) => result.replaceAll(mention, ''), source);
  const index = text.search(TELEGRAM_RE);
  if (index === -1) return undefined;

  return text
    .slice(Math.max(index - MENTION_CONTEXT_LENGTH, 0), index + MENTION_CONTEXT_LENGTH)
    .replace(/\s+/g, ' ')
    .trim();
}

function assertNoTelegramMention(fileName: string, source: string) {
  const mention = findTelegramMention(source);
  if (mention) {
    throw new Error(
      `[gorbushkin-branding] \`${fileName}\` still mentions Telegram, update the replacements: …${mention}…`,
    );
  }
}

function rebrandManifestResponse(res: ServerResponse, appTitle: string) {
  const end = res.end.bind(res);

  // The upstream middleware answers with a single string chunk
  res.end = ((chunk?: unknown) => (
    end(typeof chunk === 'string' ? rebrandManifest(chunk, appTitle) : chunk)
  )) as ServerResponse['end'];
}

async function rewriteFile(filePath: string, rewrite: (source: string) => string) {
  await writeFile(filePath, rewrite(await readFile(filePath, 'utf8')));
}

async function getIsFile(filePath: string) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
