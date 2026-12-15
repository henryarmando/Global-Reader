# Global Reader

A personal reading hub: one installable web app, backed by a small server you run yourself, that searches free Sources for books, light novels, manga, manhwa and manhua. Vocabulary is in [GLOSSARY.md](GLOSSARY.md); decisions are in [docs/adr/](docs/adr/).

## Layout

One TypeScript codebase (npm workspaces, ADR 0003):

| Package | What it holds |
| --- | --- |
| `packages/domain` (`@global-reader/domain`) | The glossary's types and rules, shared by server and app. |
| `packages/server` (`@global-reader/server`) | Node server (Fastify, SQLite via `node:sqlite`): passphrase login, the API, the Connector registry and Connectors in `src/connectors/`. |
| `packages/app` (`@global-reader/app`) | React installable web app (Vite + vite-plugin-pwa). |
| `e2e/` | Browser end-to-end tests (Playwright). |

## Install

Needs Node 22.13 or newer.

```sh
npm install
```

## Run

Build the app, then start the server, which serves it:

```sh
npm run build
GLOBAL_READER_PASSPHRASE='choose a passphrase' npm start
```

Open http://127.0.0.1:8787, enter the passphrase once per device, and search. The app can then be installed from the browser's menu.

Server settings (environment variables):

| Variable | Default | Meaning |
| --- | --- | --- |
| `GLOBAL_READER_PASSPHRASE` | (required) | Unlocks the server for a new device. |
| `GLOBAL_READER_DATA_DIR` | `./data` | Where the SQLite database lives. |
| `GLOBAL_READER_APP_DIR` | `packages/app/dist` | Built app to serve. |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Where to listen. |
| `GLOBAL_READER_STAND_IN` | on | Set to `0` to drop the made-up stand-in Source. |
| `GLOBAL_READER_MANGADEX` | on | Set to `0` to drop MangaDex. |
| `GLOBAL_READER_MANGADEX_EXCLUDED_GROUPS` | (none) | Comma-separated MangaDex Scanlation Group ids whose Releases are hidden, for honouring removal requests. |


For development with live reload, run the server and the app's dev server side by side; the dev server forwards `/api` to the server:

```sh
GLOBAL_READER_PASSPHRASE=dev npm run dev:server
npm run dev:app        # http://localhost:5173
```

## Test

```sh
npm test               # typecheck, server and Connector tests, then browser tests
npm run test:unit      # server API and Connector contract tests only (Vitest)
npm run test:e2e       # build the app and run browser tests (Playwright, Chromium)
```

The three test points (see the spec, issue #1):

1. **Server API** — `packages/server/test/api.test.ts`. Starts the real server with stand-in Connectors (`test/support/test-server.ts`) and calls the API over HTTP.
2. **Connector contract** — `packages/server/test/connectors/contract.ts`. Every Connector runs this suite from its own `<source>.test.ts`, answering from saved copies of its Source's responses, never the live site. The stand-in passes it too.
3. **Browser** — `e2e/`. Drives the built app against the server with stand-in Connectors.

## Sources

| Source | How the Connector reaches it |
| --- | --- |
| Standard Ebooks (`standard-ebooks`) | Its full OPDS/Atom catalogue feeds are for Patrons Circle members only (HTTP 401 without a login; only the 15-book New Releases feed is open), so the Connector uses the open pages instead: the search page `/ebooks?query=` and each book's page, both annotated with schema.org RDFa. A book is one EPUB Text Chapter; its download link answers with an interstitial page whose refresh link carries a short-lived `download-token`, which the Connector resolves each time content is requested. Saved responses: `packages/server/test/connectors/standard-ebooks/`. |
| MangaDex (`mangadex`) | Its official public API, following the usage rules checked and written down in [docs/sources/mangadex.md](docs/sources/mangadex.md): crediting MangaDex and each Scanlation Group, 5 requests per second and 40 @Home lookups per minute, pages from MangaDex@Home with the required reports. Saved responses: `packages/server/test/connectors/mangadex/saved/`. |

Covers and pages from a Source reach the app only through the server, at signed `/api/images/<source>` URLs (`packages/server/src/images.ts`).

## Adding a Source

Write a Connector (`packages/server/src/connectors/connector.ts`), add saved responses and a contract test for it, and register it in `packages/server/src/connectors/index.ts`. Only Sources that may legally distribute their content get Connectors (ADR 0001).
