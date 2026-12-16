# Global Reader

A personal reading hub: one installable web app, backed by a small server you run yourself, that searches free Sources for books, light novels, manga, manhwa, manhua and comics. Vocabulary is in [GLOSSARY.md](GLOSSARY.md); decisions are in [docs/adr/](docs/adr/).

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

Build the app and the server, then start the server, which serves the app:

```sh
npm run build
GLOBAL_READER_PASSPHRASE='choose a passphrase' npm start
```

`npm run build` builds the app into `packages/app/dist` and bundles the server into `packages/server/dist/main.mjs` (esbuild, `packages/server/build.mjs`); `npm run build:app` and `npm run build:server` build one of them. `npm start` runs that bundle with plain Node (`node packages/server/dist/main.mjs` from the repository root does the same), so nothing is compiled at start; build again after changing the server. Source maps are left off at start (they cost memory and start time); `main.mjs.map` sits next to the bundle, so to see TypeScript lines in a stack trace, start it with `node --enable-source-maps packages/server/dist/main.mjs`. A worker thread's script or any other file Node must load on its own is added to `ENTRY_POINTS` in `build.mjs` and lands next to `main.mjs`. The server sends the app shell, JSON answers and the streamed search compressed (gzip, deflate, Brotli or zstd, whichever the browser accepts); the search stream is flushed each time a Source answers, so results still show as they arrive.

Open http://127.0.0.1:8787, enter the passphrase once per device, and search. The app can then be installed from the browser's menu.

Server settings (environment variables):

| Variable | Default | Meaning |
| --- | --- | --- |
| `GLOBAL_READER_PASSPHRASE` | (required) | Unlocks the server for a new device. |
| `GLOBAL_READER_DATA_DIR` | `./data` | Where the SQLite database lives, with files Sources keep (Project Gutenberg's catalogue). |
| `GLOBAL_READER_APP_DIR` | `packages/app/dist` | Built app to serve. |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Where to listen. |
| `GLOBAL_READER_STAND_IN` | on | Set to `0` to drop the made-up stand-in Source. |
| `GLOBAL_READER_MANGADEX` | on | Set to `0` to drop MangaDex. |
| `GLOBAL_READER_WIKISOURCE` | on | Set to `0` to drop Wikisource. |
| `GLOBAL_READER_OPEN_LIBRARY` | on | Set to `0` to drop Open Library. |
| `GLOBAL_READER_CONTACT` | (none) | Optional: a way to contact you (an email address or a web page), added to the User-Agent Global Reader sends Wikisource, Open Library and archive.org (for Open Library), as Wikimedia's User-Agent policy and Open Library's API terms ask ([docs/sources/wikisource.md](docs/sources/wikisource.md), [docs/sources/open-library.md](docs/sources/open-library.md)). Without it the User-Agent names only the app. |
| `GLOBAL_READER_MANGADEX_EXCLUDED_GROUPS` | (none) | Comma-separated MangaDex Scanlation Group ids whose Releases are hidden. MangaDex's usage rules require honouring Scanlation Groups' removal requests ([docs/sources/mangadex.md](docs/sources/mangadex.md)); this is how. |
| `GLOBAL_READER_INTERNET_ARCHIVE_COMICS` | on | Set to `0` to drop the Internet Archive public-domain comics. |


For development with live reload, run the server and the app's dev server side by side; the dev server forwards `/api` to the server. `npm run dev:server` runs the server's TypeScript sources with tsx, so it needs no build:

```sh
GLOBAL_READER_PASSPHRASE=dev npm run dev:server
npm run dev:app        # http://localhost:5173
```

## Windows desktop shortcut

On Windows, `scripts\windows\setup.cmd` does the install, build and passphrase for you and puts two shortcuts on the desktop:

1. Get the repo onto your PC: `git clone`, or **Code → Download ZIP** on GitHub and unzip it (for example into `E:\Global Reader`).
2. Double-click `scripts\windows\setup.cmd`. It checks for Node.js 22.13 or newer and offers to install the current LTS with winget. It then runs `npm ci` and `npm run build`, asks for a passphrase, and creates the shortcuts. If Windows warns about a file from the internet, choose **More info → Run anyway**.
3. Double-click **Global Reader** on the desktop. It starts the server in the background if it isn't running and opens the app in its own Edge or Chrome window. Enter the passphrase once. The shortcut runs the prebuilt server bundle (`packages\server\dist\main.mjs`, as `npm start` does), so nothing is compiled at start.

- **Stop Global Reader** stops the server. Closing the window leaves it running.
- If the shortcut says Global Reader isn't set up or built, run `setup.cmd` again (for example after getting new code by hand).
- Your data, the encrypted passphrase and `server.log` live in `%LOCALAPPDATA%\GlobalReader`, outside the repo, so updating the repo keeps them.
- To update, get the new code and run `setup.cmd` again. To change the passphrase, run `setup.cmd -ResetPassphrase`.
- The shortcut leaves out the made-up stand-in Source (`GLOBAL_READER_STAND_IN=0`) and listens on 127.0.0.1 only.

### Automatic updates

When `E:\Global Reader` (or wherever you put it) is a **git clone** rather than an unzipped download, the **Global Reader** shortcut updates itself without slowing a normal start:

- After it has opened the app, it fetches the latest `main` from GitHub in the background (`git fetch`) and doesn't wait for it.
- The next time it starts the server, it moves to what was fetched, if anything is newer. It runs `npm ci` only when `package-lock.json` changed and `npm run build` only when something that goes into the build changed (anything under `packages\` except tests, the root `package.json`, or a `tsconfig`); `scripts\windows\update-steps.mjs` decides, and `scripts/windows/update-steps.test.ts` pins its rules. An update that changed only docs, tests or these scripts starts as fast as a normal start.
- It updates only while the server is stopped, so a running server is never swapped out underneath you; stop and restart to pick up a new version. It moves only forward: commits of your own in the clone are left alone.
- A failed fetch (offline, say), install or build never blocks you: it logs why to `%LOCALAPPDATA%\GlobalReader\update.log` and starts the version you had, going back to it if needed.
- To switch off automatic updates, create an empty file named `no-auto-update` in that folder.

The scripts in `scripts\windows` are written for Windows PowerShell 5.1, so they must stay ASCII-only with CRLF line endings (`.gitattributes` keeps the endings); `scripts/windows/file-format.test.ts` checks both.

To switch an unzipped copy to a git clone (your Library, Reading Positions and passphrase live in `%LOCALAPPDATA%\GlobalReader`, so nothing is lost):

1. Double-click **Stop Global Reader**.
2. Install Git once, for example `winget install --id Git.Git -e` in a terminal, or from https://git-scm.com.
3. Delete everything inside `E:\Global Reader`. Then, in a new terminal:
   ```bat
   git clone https://github.com/henryarmando/Global-Reader.git "E:\Global Reader"
   ```
   The repo is private, so the first clone opens a browser window to sign in to GitHub. Git remembers it after that.
4. Run `scripts\windows\setup.cmd` again.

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

Each browser test starts a server of its own (`e2e/support/own-server.ts`: the built app, stand-in Connectors and an empty data directory) on a free port, so it begins with nothing read, saved or set, and no browser storage, however often it runs (e.g. `--repeat-each`) and whatever ran before it. Import `test` and `expect` from `./support/own-server`, not `@playwright/test`. The one exception is `e2e/server-bundle.spec.ts`, which starts the server the way people do (`npm start`, the prebuilt bundle, with its own data directory) to check the bundle finds and serves the built app. Since every test picks a free port, several e2e runs can share a machine.

## Speed benchmark

A hand-run benchmark times Global Reader against the live Sources. It is never run by `npm test` or CI.

```sh
npm run benchmark                          # build the app and the server bundle, run, write docs/benchmarks/<date>-<commit>.md
npm run benchmark -- --no-build            # reuse packages/app/dist and packages/server/dist as they are
npm run benchmark -- --only Dracula        # some Titles only (repeatable)
npm run benchmark -- --out my-run.md --note "on my PC, home Wi-Fi"
npm run benchmark -- --server tsx          # start the server from source via tsx, as the baseline did
```

It starts the real server (the prebuilt bundle that `npm start` runs, real Connectors, no stand-in, an empty data directory) on a free port and, for Moby-Dick, Dracula, Chainsaw Man, Buster Brown and RuriDragon, times cold (first ask after the start) and warm (asked again straight after):

- search, per Source: first result and answer, and when all Sources are done; plus the server's start time and memory before and after the first search;
- the Title page in headless Chromium: the details and Chapter List answers, and the Read button (or first Chapter link) on screen;
- the reader: the Release content answer and the first content on screen (text laid out, or the first page image shown).

It prints the table and writes it as Markdown. It sends little: one search and one repeat per Title, each Title page and one Chapter twice, through the Connectors' own rate limits and generic User-Agent (`GLOBAL_READER_CONTACT` is not passed on). The baseline taken on main 3c75821, before the speed work of spec #26, is [docs/benchmarks/baseline-3c75821.md](docs/benchmarks/baseline-3c75821.md); compare a new run with it (the baseline started the server through tsx; use `--server tsx` to compare start times like-for-like). The run after that speed work and a before/after summary are in [docs/benchmarks/comparison.md](docs/benchmarks/comparison.md). Code: `scripts/benchmark/` (`run.ts` measures, `report.ts` makes the table and `server-launch.ts` says how the server starts; both are unit-tested).

## Sources

| Source | How the Connector reaches it |
| --- | --- |
| Standard Ebooks (`standard-ebooks`) | Its open search page and book pages, not its catalogue feed, which is for Patrons Circle members only (ADR 0004). Findings and rules: [docs/sources/standard-ebooks.md](docs/sources/standard-ebooks.md). Saved responses: `packages/server/test/connectors/standard-ebooks/`. |
| Project Gutenberg (`gutenberg`) | Its weekly machine-readable catalogue (`pg_catalog.csv.gz`), searched locally, because Gutenberg's robots.txt asks automated tools not to use its search. The catalogue is kept in the data directory (`gutenberg/`), so a restart reads it from disk (if that directory can't be written to, it is kept in memory only and downloaded again at the next start); once it is a week old a new one is downloaded in the background while the kept one answers. It is read a chunk at a time, so other Sources and requests answer while it loads; when a Listing is opened, that book's RDF record for its summary and cover. Books come as the EPUB 3 with images from `/cache/epub/`. One request every 2 s, with a generic User-Agent. Saved responses: `packages/server/test/connectors/gutenberg/` (re-record with its `record.ts`). |
| Wikisource (`wikisource`) | English Wikisource's MediaWiki API for search (one generator search with the works' headers and categories, then their scans: two requests, a third when the API cut the answer short) and work details, and ws-export (Wikisource's own export tool) for each work's EPUB 3, as one whole-book Text Chapter. Lists only complete works: never chapters (subpages), and only works whose scans are fully transcluded and proofread or, without scans, whose badge or category says proofread or validated. No covers. One request a second; answers kept 10 minutes; a 429 is waited out for its Retry-After when that is short, else Wikisource shows as unavailable. Generic User-Agent, plus `GLOBAL_READER_CONTACT` if you set it. Findings and rules: [docs/sources/wikisource.md](docs/sources/wikisource.md). Saved responses: `packages/server/test/connectors/wikisource/responses/` (re-record with its `record.ts`); one exception, the generator search answer `generator-search-yellow-wallpaper.json`, is composed from that day's recorded answers because Wikisource answered 429 when it was recorded (see its doc), until it can be re-recorded. |
| Open Library (`open-library`) | Open Library's `search.json`, restricted to public e-books (`ebook_access:public` inside `q`), for search and work details; each work's open scans come from one archive.org search (one for all of a Title's works asked for together; what a search found is kept 10 minutes, so a Title page opened from it asks only for the description), and a scan's file is chosen from its metadata when it is opened (the shared `connectors/internet-archive/client.ts`). Lists only works first published by the US public-domain cut-off (95 years) that have an open archive.org scan: never lending-library, print-disabled or access-restricted items, and never editions that are really Gutenberg's or Standard Ebooks' (those Sources cover them). Each scan is one whole-book Text Chapter read from its EPUB, else its PDF, else its OCR text; private, LCP/ACS-encrypted and over-size files are never chosen. Covers from covers.openlibrary.org (by cover id, not rate-limited). One request a second to openlibrary.org and to archive.org; generic User-Agent, plus `GLOBAL_READER_CONTACT` if you set it. Findings and rules: [docs/sources/open-library.md](docs/sources/open-library.md). Saved responses: `packages/server/test/connectors/open-library/responses/` (re-record with its `record.ts`). |
| MangaDex (`mangadex`) | Its official public API, following the usage rules checked and written down in [docs/sources/mangadex.md](docs/sources/mangadex.md): crediting MangaDex and each Scanlation Group, 5 requests per second and 40 @Home lookups per minute, pages from MangaDex@Home with the required reports. Saved responses: `packages/server/test/connectors/mangadex/saved/`. |
| Internet Archive comics (`internet-archive-comics`) | A reviewed allowlist of public-domain comics (`connectors/internet-archive/comics-allowlist.json`), which search matches locally without asking archive.org; archive.org's metadata API for details and files, because its open comics collection holds pirated and mislabelled uploads; nothing off the list is ever shown. Each item is one Chapter, read from its CBZ or else its PDF. One request a second, generic User-Agent. Review rule and how to edit the list: [docs/sources/internet-archive.md](docs/sources/internet-archive.md). The archive.org API access in `connectors/internet-archive/client.ts` is shared with other Internet Archive Connectors. Saved responses: `packages/server/test/connectors/internet-archive/responses/` (re-record with its `record.ts`). |

## Search, Titles and reading: rules beyond the spec

- **Titles keep their ids.** The server stores every Title it shows, with the Listings combined into it, and gives it a stable id (ADR 0005). Search answers are the only place ids come from.
- **A Source that never answers is given up on.** Search marks a Source "still searching" after 5 s and, after 60 s, stops waiting and shows it as unavailable, so a search always finishes; searching again asks it afresh. (The spec only says late results are added: they are, for up to a minute.) Timings: `packages/server/src/search/aggregator.ts`.
- **One failing Source doesn't hide a Title.** The Title page, Chapter List and Library use the Sources that answer and name the ones that didn't (`unavailableSources`); only when none answers is it an error (502).
- **A Title's Releases are fresh for 5 minutes, then answer at once while new ones load.** The server asks each Source for a Listing's Releases once and keeps them, so changing the Chapter List's languages, Scanlation Group or sort never asks a Source again (MangaDex needs several feed pages per Listing). After 5 minutes the kept Releases (up to a day old) still answer at once while the Source is asked again in the background, so an old Chapter List shows immediately and the next look shows new Chapters; older than a day, the server waits for the Source. Requests that arrive together share one call. When asking again fails, the Releases kept before stand in, so a failed refresh never empties the list. Rule: `packages/server/src/release-cache.ts`.
- **A Title's details are kept for 30 minutes.** The server keeps each Listing's details (title, cover, authors, description...) once asked, so opening a Title page again, or adding it to the Library, asks no Source. Requests that arrive together share one call. When asking again fails, the details kept before (up to a day old) stand in. A Library item still follows its Title page: it takes the details the page shows, kept or new. Rule: `packages/server/src/details-cache.ts` (built, like the Release cache, on `kept-answers.ts`).
- **A Release's content is kept for 30 seconds, for every Source.** Opening a Release asks its Source for the content once: the content route and then each file route of that open share the answer (in memory, at most 100 Releases), so a Standard Ebooks download token is fetched once per open. A file that fails from kept content is asked for again with fresh content, in case its short-lived link (a download token, a MangaDex@Home node) ran out; a failure is never kept. Rule: `packages/server/src/release-contents.ts`.
- **The reader shows a Release once its content and my Reading Position have answered**, without waiting for the Title's details or Chapter List, which fill in later. The Reading Position is a read of the server's own database (no Source is asked), and its answer also gives the Title's Media Type, so a Manga turns pages right to left from the first page. Code: `packages/app/src/ReaderPage.tsx`.
- **Authors match through a missing middle name.** Listings combine only when title (or alternate title), author and Media Type agree. Two author names agree when they have the same words in any order, or the same surname and full first name with middle names left out or shortened to initials ("Mary Shelley" = "Mary Wollstonecraft Shelley"); a shared surname alone or an initial for a first name ("M. Shelley") is not enough. Gutenberg Listings offer the title before any subtitle ("Frankenstein" for "Frankenstein; or, The Modern Prometheus") as an alternate title. Rule: `packages/server/src/search/titles.ts`.
- **A one-shot is not its series.** A Listing whose own title marks it as a one-shot or pilot ("Ruri Dragon (Oneshot)", "[One-shot]", "(Pilot)") only combines with another one-shot, even when it shares an alternate title, author and Media Type with the series. Titles an older version joined this way were split (the Title id and its Library item stay with the series), and opening a Title page brings its Library item's name and cover up to date with the page.
- **A whole book is Chapter 1.** A Book a Source offers as one Release is numbered Chapter 1 on every Source (the Connector contract checks it), so one book from two Sources is one Chapter List row.
- **The most mature Content Rating wins.** When a Title's Listings disagree, the Title takes the most mature rating any of its Sources gives, so a Title is never shown as safer than one Source says.
- **A Text Chapter is read at its end.** An Image Chapter counts as read when its last page is reached; a Text Chapter when the reader reports reaching its end (`atEnd` on the text location), since text has no fixed last page.
- **The preferred group** follows the last Release read until I pick a Release's group myself; from then on reading doesn't change it.
- **Comics read left-to-right.** A Comic (a Western comic) gets the manga-style Title page and the image reader, left-to-right unless I choose otherwise; only Manga default to right-to-left.
- **External Releases are hidden by default** (ADR 0007, amending ADR 0006), at my request: everything shown should be readable here. With the `showOfficialLinks` preference off (the default), the Chapter List, Other Releases, the offered groups and languages, the next Chapter and downloads leave them out, and a Chapter only on an official platform is a Gap saying "Not readable here (official only)" (not "No Source has this Chapter"), unless it is readable here in another language (ADR 0009). With "Show official links" on in the Chapter List options, such a Chapter is a row "Only on MANGA Plus ↗" that opens the platform's page in a new tab, and other External Releases appear under Other Releases ("Read on MANGA Plus ↗"). Either way a Release readable here is always chosen over an External Release, whatever the preferred group, and "New group" ignores External Releases. An External Release can't be downloaded, Swift Reading and carrying on past the last page never go into it, and at a Chapter's end the reader links out to it. The content and file routes answer 409 `{ error, external }` for it.
- **When nothing is readable in my languages, the Chapter List says where it is** (ADR 0008): "No English Chapters readable here. Readable in: Vietnamese (4), French (2)", each language added to my languages in one click, and "Official in English on MANGA Plus / VIZ" (no link, so no link arrow) even while official links are hidden. Filtered by a Scanlation Group that has no Chapters in my languages while others do, it says that instead ("Coral Scans ES has no Chapters in English or Vietnamese."). The counts are Chapters readable here per language, whatever the list is filtered by; a Chapter only on an official platform counts only while official links are shown. Rule: `chaptersByLanguage` in `packages/domain/src/chapter-list.ts`.
- **A Chapter only in other languages is its own row** (ADR 0009): "Chapter 5 · Only in Spanish · Add Spanish", never read, downloaded or offered as the next Chapter (download controls, Volume ones included, show only where a Chapter can be downloaded), and left out when filtering by a Scanlation Group. A Gap is only a Chapter no Source has, readable here, in any language. Rule: `buildChapterList` in `packages/domain/src/chapter-list.ts`.
- **Search marks Titles with nothing readable in my languages** ("No English Chapters readable here"), without asking any Source for more than its search answer. It goes by the Releases the server keeps from a Chapter List already seen (counting official-platform Releases only while official links are shown), else by the languages a Source's search answer names (MangaDex's chapter languages, a Gutenberg book's language), which can only rule a Title out: MangaDex names English for a Title whose English Chapters are all on MANGA Plus, so such a Title is marked only once its Chapter List has been seen. Ordering: readability only breaks genuine ties. Within a run of next-to-each-other Titles from one Source whose names match the search alike (the name itself; a name beginning with the words asked for; a name with them together inside; anything else), Titles with nothing readable come last; a Title never moves past another Source's Title or past one that matches differently, so search streams as before. Rule: `packages/server/src/search/readable.ts`.

## Adding a Source

Write a Connector (`packages/server/src/connectors/connector.ts`) that keeps to its Source's rate limit (`connectors/rate-limiter.ts`) and maps its tags onto the shared Genre list (`GENRES` in the domain package), add saved responses and a contract test for it, and register it in `packages/server/src/connectors/index.ts`. A Chapter readable only on an official platform is an External Release: give the Release `external: { platform, url }` (https) and throw `ExternalReleaseError` from `getReleaseContent` for it. Only Sources that may legally distribute their content get Connectors (ADR 0001).

## Files from Sources

The app never fetches from a Source. Every file the server hands out (covers, page images and text documents) is fetched by the server and passes the file safety gate in `packages/server/src/file-safety/` first. The gate accepts only EPUB, comic book archives (CBZ), PDF, JPEG, PNG, WebP, GIF, AVIF and UTF-8 text, identified by content, enforces size and archive limits, strips active content from EPUBs, and refuses anything else with HTTP 422 and a reason.

| Route | Auth | What it gives |
| --- | --- | --- |
| `GET /api/sources/:sourceId/releases/:releaseId/content` | Device token (`Authorization: Bearer`) | The Release content, with every file URL rewritten to a signed file URL below. |
| `GET /api/sources/:sourceId/releases/:releaseId/files/:index?sig=…` | The signature | Page `index` of an image Release, or the document (`index` 0) of a text Release. The server takes the file's URL from the Release's content (kept 30 seconds, see above, and asked for again if the file fails), so short-lived Source URLs are never handed out. |
| `GET /api/sources/:sourceId/covers?url=…&sig=…` | The signature | A Listing's cover. Search results carry these in `coverUrl` (inline `data:` covers are left as they are). |

File URLs are signed with a key derived from the passphrase (`packages/server/src/file-urls.ts`) and are only ever given to device-token holders; the signature is the permission, so a plain `<img src>` (or a download link) works without the token. Use the URLs exactly as the server gives them; never build them. The server fetches images with the Connector's optional `fetchImage` (MangaDex uses it for MangaDex@Home and its reports) and other files with `fetchFile`, falling back to plain `fetch`.

Comic book archives: a Connector can give an Image Chapter as one CBZ file instead of a page list, with `getReleaseContent` returning `{ kind: "archive", format: "cbz", url }` (`ArchiveChapterContent` in `packages/server/src/connectors/connector.ts`; the app never sees this shape). The server fetches the archive once (through `fetchFile` or plain fetch), checks it (`file-safety/comic.ts`) and unpacks its pages into `<data dir>/comic-archives/`, one page in memory at a time; the content route then answers with ordinary image content whose pages are signed file URLs, so the image reader, preloading, Reading Positions and downloads (which store the page images) work as for any Image Chapter. The check: a ZIP identified by its bytes (any ZIP that is not an EPUB), within the archive limits (`maxArchiveEntries` 5,000 files, `maxUnpackedBytes` 300 MB in all, `maxArchiveEntryBytes` 50 MB per file, besides the 100 MB `maxFileBytes`), with no absolute or `..` paths, links, encryption or ZIP64; every page must be a JPEG, PNG, WebP, GIF or AVIF by its bytes; leftovers (`__MACOSX/`, dot-files such as `.DS_Store`, `Thumbs.db`, `desktop.ini`, `ComicInfo.xml`, `.nfo`/`.sfv`/`.md5`) are left out unless they are programs; anything else (a program, a script, SVG, HTML) refuses the whole archive. Pages are in natural order of their paths (`page2` before `page10`). CBR (RAR) and CB7 (7-Zip) are refused with "RAR comic archives (CBR) aren't supported; CBZ and PDF are." (and the same for CB7). Unpacked archives are kept up to `comicCacheBytes` (server option, 1 GiB by default), least recently read dropped first; a dropped archive is fetched again when next read. The stand-in Title "Lamplight Gazette" has a CBZ Chapter.

PDF Chapters are drawn in the browser with pdf.js (`packages/app/src/pdf/`) and shown as fixed pages in the image reader. pdf.js's own data files (fonts, character maps, image decoders; never its scripting engine) are copied into the build under `/pdfjs/` by `packages/app/vite.config.ts`. They are not part of the offline install: the service worker keeps each one the first time the PDF reader asks for it, and downloading a PDF Chapter keeps all of them, as does starting the app while a PDF Chapter is downloaded (for one downloaded before this, or after the browser dropped them), so a downloaded PDF opens with no connection whatever is in it (`packages/app/src/pdf/reader-data.ts`). A PDF with selectable text is a Text Chapter; a scanned PDF is not.

The reader's next Chapter is the domain's `nextChapter` rule: the Chapter List row after the open Release's row, whichever of that row's Releases is open, or, for a Release the Chapter List doesn't show, the row after its Chapter's number. When the Chapter List came back without some Source (`unavailableSources`) and no next Chapter is found, the reader asks again a few times and then says the next Chapter can't be found just now, never that this is the last. Going on past the last page (the next-page button or key, or scrolling on below a vertical scroll) opens the next Chapter; that is the `carryOnToNextChapter` preference (on by default), and with no connection it only opens a downloaded Release of the next Chapter.

Swift Reading lives in `packages/app/src/swift/`: `swift-text.ts` splits a Text Chapter's sections into words and sentences with their text locators, `swift-player.ts` is its clock (each step schedules the next from its own timer, so browser tests drive it with Playwright's controllable clock, `page.clock`), and `SwiftReading.tsx` is the panel. The text reader and the PDF reader (PDFs with selectable text only) offer it; stopping moves the Reading Position to the word it stopped on. With no connection it goes on into the next Chapter when that one is downloaded, and stopping there opens it at the word it stopped on from the position kept on the device. Its pace and mode are the `swiftReading` preference.
## Downloads

Downloads live in each browser's own storage (IndexedDB), not on the server: `packages/app/src/downloads/`. A download takes the Release its Chapter List row shows, asks the server for that Release's content and stores every file at its signed URL, one Release at a time. The reader opens a downloaded Release from storage before trying the server, so it reads with no connection; the Title, Chapter List and Reading Position come from the server when it answers and from what the download kept when it doesn't. With no connection, the Library shows the Titles downloaded to this device and a downloaded Title's page shows its downloaded Chapters, both from what the downloads kept and marked as offline (`downloads/OfflineViews.tsx`). Reading Positions saved with no connection are kept and sent when the device is back online. The service worker keeps the app shell available offline (pdf.js's data files are kept on first use instead; see the PDF reader above). Auto-download of the next Chapters is the `autoDownloadNext` preference (0, off, by default).
