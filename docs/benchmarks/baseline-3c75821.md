# Global Reader speed benchmark

- Date: 2026-12-16
- Commit: 4a5e602
- Node v22.23.5, linux 6.18.44-fc-v2641 x64, 4 CPUs, 16 GB
- Chromium 158.0.8127.88 (headless, Playwright)
- Real server (`packages/server/src/main.ts` via tsx) with the real Connectors, stand-in off, empty data directory
- Server start: 602 ms; memory 100 MB before the first search, 786 MB after

Notes:

- Cold: the first time this server process is asked (fresh process and data directory). Warm: asked again straight after, on the same server. Every page opens in a fresh browser context, so the browser's own cache never helps.
- The first search after the start is Moby-Dick's cold search; memory is the server's resident set size.
- Preferences are the defaults except showing adult content (Chainsaw Man is Suggestive on MangaDex), so languages are English only and official links are hidden.
- Title page and reader times run from the page being asked for until the answer arrives or the content is on screen, so they include loading the app shell.
- Baseline: app and server code are main 3c75821 (the commit above adds only this benchmark script).
- Taken from a cloud sandbox whose egress proxy blocks MangaDex@Home image servers and archive.org storage nodes (the hosts page images and item files are downloaded from). Page-image and file downloads from them can't be timed here: those reader cells show the error instead of a time. Measure them on a PC that can reach those hosts.

## Search

Times from sending the search: when the Source's first result arrived, and when it answered (or failed).

| Title | Source | Cold first result | Cold answered | Warm first result | Warm answered |
| --- | --- | --- | --- | --- | --- |
| Moby-Dick | Standard Ebooks | 2.99 s | 2.99 s | 58 ms | 58 ms |
| Moby-Dick | Project Gutenberg | 2.97 s | 2.97 s | 17 ms | 17 ms |
| Moby-Dick | Wikisource | — | 4.04 s | — | 17 ms |
| Moby-Dick | Open Library | 3.31 s | 3.31 s | 1.41 s | 1.41 s |
| Moby-Dick | Internet Archive (public-domain comics) | — | 2.97 s | — | 278 ms |
| Moby-Dick | MangaDex | 2.99 s | 2.99 s | 106 ms | 106 ms |
| Moby-Dick | All Sources done |  | 4.04 s |  | 1.41 s |
| Dracula | Standard Ebooks | 61 ms | 61 ms | 65 ms | 65 ms |
| Dracula | Project Gutenberg | 19 ms | 19 ms | 19 ms | 19 ms |
| Dracula | Wikisource | 2.08 s | 2.08 s | 19 ms | 19 ms |
| Dracula | Open Library | 1.34 s | 1.34 s | 2.74 s | 2.74 s |
| Dracula | Internet Archive (public-domain comics) | — | 354 ms | — | 321 ms |
| Dracula | MangaDex | 565 ms | 565 ms | 55 ms | 55 ms |
| Dracula | All Sources done |  | 2.08 s |  | 2.74 s |
| Chainsaw Man | Standard Ebooks | — | 141 ms | — | 48 ms |
| Chainsaw Man | Project Gutenberg | — | 20 ms | — | 18 ms |
| Chainsaw Man | Wikisource | — | 1.12 s | — | 18 ms |
| Chainsaw Man | Open Library | — | 471 ms | — | 203 ms |
| Chainsaw Man | Internet Archive (public-domain comics) | — | 356 ms | — | 280 ms |
| Chainsaw Man | MangaDex | 513 ms | 513 ms | 51 ms | 51 ms |
| Chainsaw Man | All Sources done |  | 1.12 s |  | 280 ms |
| Buster Brown | Standard Ebooks | — | 124 ms | — | 54 ms |
| Buster Brown | Project Gutenberg | 22 ms | 22 ms | 21 ms | 21 ms |
| Buster Brown | Wikisource | 2.07 s | 2.07 s | 21 ms | 21 ms |
| Buster Brown | Open Library | 1.28 s | 1.28 s | 1.29 s | 1.29 s |
| Buster Brown | Internet Archive (public-domain comics) | 412 ms | 412 ms | 281 ms | 281 ms |
| Buster Brown | MangaDex | — | 509 ms | — | 340 ms |
| Buster Brown | All Sources done |  | 2.07 s |  | 1.29 s |
| RuriDragon | Standard Ebooks | — | 145 ms | — | 62 ms |
| RuriDragon | Project Gutenberg | — | 24 ms | — | 26 ms |
| RuriDragon | Wikisource | — | 197 ms | — | 26 ms |
| RuriDragon | Open Library | — | 324 ms | — | 218 ms |
| RuriDragon | Internet Archive (public-domain comics) | — | 941 ms | — | 1.06 s |
| RuriDragon | MangaDex | 440 ms | 440 ms | 71 ms | 71 ms |
| RuriDragon | All Sources done |  | 941 ms |  | 1.06 s |

## Title page

Times from opening the Title page: its details and Chapter List answers, and Read visible.

| Title | Cold details | Cold Chapter List | Cold Read visible | Warm details | Warm Chapter List | Warm Read visible |
| --- | --- | --- | --- | --- | --- | --- |
| Moby-Dick | 4.12 s | 9.47 s | 9.52 s | 4.12 s | 4.16 s | 4.44 s |
| Dracula | 7.18 s | 15.43 s | 15.45 s | 7.21 s | 7.22 s | 7.38 s |
| Chainsaw Man | 408 ms | 5.31 s | 5.46 s | 415 ms | 440 ms | 879 ms |
| Buster Brown | 915 ms | 2.95 s | 3.01 s | 1.62 s | 1.64 s | 1.96 s |
| RuriDragon | 188 ms | 951 ms | — (nothing readable shown) | 310 ms | 337 ms | — (nothing readable shown) |

## Reader

Times from opening the reader: the Release content answer, and the first content shown.

| Title | Release from | Cold content | Cold first content | Warm content | Warm first content |
| --- | --- | --- | --- | --- | --- |
| Moby-Dick | standard-ebooks | 1.16 s | 6.82 s | 1.16 s | 5.83 s |
| Dracula | gutenberg | 51 ms | 8.41 s | 61 ms | 8.00 s |
| Chainsaw Man | mangadex | 524 ms | — (page images failed (502)) | 96 ms | — (page images failed (502)) |
| Buster Brown | internet-archive-comics | 1.85 s | — (error: Internet Archive (public-domain comics) could not be reached) | 1.43 s | — (error: Internet Archive (public-domain comics) could not be reached) |
| RuriDragon | — | — | — | — | — |

## Titles not measured in full

- RuriDragon: nothing to read on the Title page

## Reading this baseline (added by hand)

- RuriDragon: every English Chapter on MangaDex is an External Release, so with the default preferences (English, official links hidden) the Chapter List has nothing to read. That is problem 1 of spec #26, not a failed measurement.
- Chainsaw Man's page images (MangaDex@Home, 502) and Buster Brown's comic file (archive.org storage node, "could not be reached") are blocked by this sandbox's network, so their reader times are missing here.
- Warm search for Wikisource answers from its 10-minute cache; the warm "All Sources done" is set by Open Library (or the Internet Archive comics) instead.
