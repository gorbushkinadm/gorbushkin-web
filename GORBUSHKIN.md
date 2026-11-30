# Gorbushkin Chat

Gorbushkin Chat is an unofficial browser client for Gorbushka sellers. It is a modified version of
[Telegram Web A](https://github.com/Ajaxy/telegram-tt) (GPL-3.0-or-later), changed starting from November 2026,
and works on Telegram API. It is not affiliated with Telegram.

On top of the upstream client it adds the `src/gorbushkin/` module that connects the seller's account to the
Gorbushkin bot backend. The backend lives in a separate repository; the two talk over HTTP only, and the
contract is `docs/client-api.md` of the bot repository.

While the page is open in the tab that holds the Telegram connection, the module:

- answers the buyers the bot has notified the seller of, with the text the server hands out for each
  notification (`autoReply.ts`, `resolve.ts`);
- sends the messages of the group chats the server has approved to the server, where the bot recognizes
  devices in them (`ingest.ts`).

Both are off until the seller turns them on, and both stop when the tab is closed. A reconnect does not stop
them: while Telegram is out of reach the module only holds its work back, and it stops when another tab takes
the connection over or the account logs out (`lifecycle.ts`).

The seller runs the module from its window, the "Горбушкин" item of the main menu (`ui/`). The window binds
the account to the bot, turns the auto-reply and the forwarding on, each after a consent, edits the hours of
the auto-reply and shows the journal of what the module has done (`journal.ts`). It opens in any tab; the
strings of the window are in Russian and live in the module, not in the language packs of Telegram.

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

A development build also takes a login token of a local backend from the address, `?gb_auth=<token>`, and
binds the account with it. Production builds do not contain this code.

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

Everything else lives in new files (`src/gorbushkin/`, `src/api/gramjs/methods/gorbushkin.ts`,
`plugins/gorbushkinBranding.ts`, `tests/init.ts`).
`tests/` is ignored by upstream, which keeps its own Vitest setup out of the repository, so `tests/init.ts`
is added with `git add -f`.

| File | Change |
| --- | --- |
| `src/global/actions/all.ts` | Imports the module |
| `src/api/gramjs/methods/index.ts` | Exports the module's own Telegram methods |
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
