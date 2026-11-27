# Gorbushkin Chat

Gorbushkin Chat is an unofficial browser client for Gorbushka sellers. It is a modified version of
[Telegram Web A](https://github.com/Ajaxy/telegram-tt) (GPL-3.0-or-later), changed starting from November 2026,
and works on Telegram API. It is not affiliated with Telegram.

On top of the upstream client it adds the `src/gorbushkin/` module that connects the seller's account to the
Gorbushkin bot backend. The backend lives in a separate repository; the two talk over HTTP only.

## Setup

```sh
cp .env.example .env
npm i
```

| Variable | Meaning |
| --- | --- |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` | Your own application from [my.telegram.org](https://my.telegram.org) |
| `APP_NAME`, `APP_TITLE` | Name of the app, `Gorbushkin Chat` when unset |
| `BASE_URL` | Public address of the deployment; a build without it fails |
| `VITE_GB_API_URL` | Origin of the backend API |
| `VITE_GB_BOT_USERNAMES` | Bot usernames, comma-separated; `/login` goes to the first one |

`npm run build:production` writes to `dist/gorbushkin/`, which is ignored by Git. The rest of `dist/` is the
upstream build tracked by upstream; it is never edited here, so that upstream updates merge cleanly.

npm 11.11, which comes with Node 25.8, refuses the Git dependencies under the `allow-git=root` policy of
`.npmrc`; npm 11.21 installs them. On Node 25.8 ESLint also runs out of the default 4 GB heap when it checks
the whole repository, the untouched upstream included. `.npmrc` replaces `NODE_OPTIONS`, so the limit is
raised on the command line:

```sh
npm run check:ts --node-options="--no-experimental-strip-types --max-old-space-size=8192"
```

## Changes to upstream files

Everything else lives in new files (`src/gorbushkin/`, `plugins/gorbushkinBranding.ts`, `tests/init.ts`).
`tests/` is ignored by upstream, which keeps its own Vitest setup out of the repository, so `tests/init.ts`
is added with `git add -f`.

| File | Change |
| --- | --- |
| `src/global/actions/all.ts` | Imports the module |
| `src/components/left/main/LeftSideMenuItems.tsx` | Menu item that opens the module window |
| `src/components/auth/Auth.tsx` | "Unofficial client" notice on the login screens |
| `src/util/localization/index.ts` | Renames the app in the login screen titles |
| `src/util/websync.ts` | No login state sync with `t.me` |
| `vite.config.ts` | Branding plugin; no `_websync_` script sources in the CSP |
| `public/favicon*`, `public/apple-touch-icon*`, `public/icon-*`, `src/assets/telegram-logo*.svg` | Placeholder icons under the upstream names |
| `.env.example`, `.gitignore` | Own variables and the build folder |

## Updating from upstream

```sh
git fetch upstream
git merge upstream/master
npm i
npm run check
npm run test
```

The branding plugin fails the build when `index.html` gains a new mention of Telegram, which is the signal
to update its replacements.
