import { readFile, writeFile } from 'fs/promises';
import type { ServerResponse } from 'http';
import { resolve } from 'path';
import type { Plugin } from 'vite';

const DEFAULT_APP_TITLE = 'Gorbushkin Chat';
const APP_DESCRIPTION = 'Неофициальный клиент для продавцов «Горбушки». Работает на Telegram API.';
const OUT_DIR = 'dist/gorbushkin';
const MANIFEST_FILE_NAMES = ['site.webmanifest', 'site_apple.webmanifest'];
const DESCRIPTION_META_RE = /(<meta\s+(?:name|property)="(?:og:|twitter:)?description"\s+content=")[^"]*(")/g;
const NOSCRIPT_TITLE_RE = /(<noscript>[\s\S]*?<h1>)[^<]*(<\/h1>)/;
const TELEGRAM_RE = /telegram/i;

// Keeps every rebranding of the upstream build in one place, so `index.html` and `plugins/webManifest.ts` stay intact
export default function buildGorbushkinBrandingPlugin(): Plugin {
  // `vite.config.ts` copies `.env` into `process.env` before it creates the plugins
  const appName = process.env.APP_NAME || DEFAULT_APP_TITLE;
  const appTitle = process.env.APP_TITLE || DEFAULT_APP_TITLE;
  let outDir = OUT_DIR;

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
    },
    transformIndexHtml: {
      // Runs before Vite substitutes `%TG_*%` placeholders
      order: 'pre',
      handler(html) {
        const result = html
          .replace(DESCRIPTION_META_RE, (_, start: string, end: string) => `${start}${APP_DESCRIPTION}${end}`)
          .replace(NOSCRIPT_TITLE_RE, (_, start: string, end: string) => `${start}%TG_APP_TITLE%${end}`);

        if (TELEGRAM_RE.test(result.replaceAll(APP_DESCRIPTION, ''))) {
          throw new Error('[gorbushkin-branding] `index.html` still mentions Telegram, update the replacements');
        }

        return result;
      },
    },
    configureServer: {
      // Registers the middleware ahead of the upstream `web-manifest` one, whose response it rewrites
      order: 'pre',
      handler(server) {
        server.middlewares.use((req, res, next) => {
          const fileName = req.url?.split('?')[0].slice(1);
          if (fileName && MANIFEST_FILE_NAMES.includes(fileName)) {
            rebrandManifestResponse(res, appTitle);
          }

          next();
        });
      },
    },
    async writeBundle() {
      await Promise.all(MANIFEST_FILE_NAMES.map(async (fileName) => {
        const filePath = resolve(outDir, fileName);
        await writeFile(filePath, rebrandManifest(await readFile(filePath, 'utf8'), appTitle));
      }));
    },
  };
}

function rebrandManifestResponse(res: ServerResponse, appTitle: string) {
  const end = res.end.bind(res);

  // The upstream middleware answers with a single string chunk
  res.end = ((chunk?: unknown) => (
    end(typeof chunk === 'string' ? rebrandManifest(chunk, appTitle) : chunk)
  )) as ServerResponse['end'];
}

function rebrandManifest(source: string, appTitle: string) {
  const manifest = JSON.parse(source) as Record<string, unknown>;

  return JSON.stringify({
    ...manifest,
    name: appTitle,
    short_name: appTitle,
    description: APP_DESCRIPTION,
  }, undefined, 2);
}
