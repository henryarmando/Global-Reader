# Global Reader speed benchmark

- Date: 2026-12-16
- Commit: af0cb61
- Node v22.23.5, linux 6.18.44-fc-v2641 x64, 4 CPUs, 16 GB
- Chromium 158.0.8127.88 (headless, Playwright)
- Real server (prebuilt bundle `packages/server/dist/main.mjs`, as `npm start`) with the real Connectors, stand-in off, empty data directory
- Server start: 271 ms; memory 157 MB before the first search, 225 MB after

Notes:

- Cold: the first time this server process is asked (fresh process and data directory). Warm: asked again straight after, on the same server. Every page opens in a fresh browser context, so the browser's own cache never helps.
- The first search after the start is Moby-Dick's cold search; memory is the server's resident set size.
- Preferences are the defaults except showing adult content (Chainsaw Man is Suggestive on MangaDex), so languages are English only and official links are hidden.
- Title page and reader times run from the page being asked for until the answer arrives or the content is on screen, so they include loading the app shell.
- Taken from the same cloud sandbox as the baseline, whose egress proxy blocks MangaDex@Home image servers and archive.org storage nodes (the hosts page images and item files are downloaded from). Page-image and file downloads from them can't be timed here: those reader cells show the error instead of a time. Measure them on a PC that can reach those hosts.
- After: app and server code are the spec #26 integration tip b201518 plus this ticket's two commits: the benchmark starts the prebuilt server bundle (as `npm start`; `--server tsx` starts it from source like the baseline), and Internet Archive comics look an item's metadata up once for a Title page and a read.

## Search

Times from sending the search: when the Source's first result arrived, and when it answered (or failed).

| Title | Source | Cold first result | Cold answered | Warm first result | Warm answered |
| --- | --- | --- | --- | --- | --- |
| Moby-Dick | Standard Ebooks | 166 ms | 166 ms | 61 ms | 61 ms |
| Moby-Dick | Project Gutenberg | 1.03 s | 1.03 s | 14 ms | 14 ms |
| Moby-Dick | Wikisource | — | 1.05 s | — | 14 ms |
| Moby-Dick | Open Library | 800 ms | 800 ms | 671 ms | 671 ms |
| Moby-Dick | Internet Archive (public-domain comics) | — | 20 ms | — | 14 ms |
| Moby-Dick | MangaDex | 206 ms | 206 ms | 43 ms | 43 ms |
| Moby-Dick | All Sources done |  | 1.05 s |  | 671 ms |
| Dracula | Standard Ebooks | 55 ms | 55 ms | 52 ms | 52 ms |
| Dracula | Project Gutenberg | 15 ms | 15 ms | 12 ms | 12 ms |
| Dracula | Wikisource | 1.06 s | 1.06 s | 12 ms | 12 ms |
| Dracula | Open Library | 729 ms | 729 ms | 593 ms | 593 ms |
| Dracula | Internet Archive (public-domain comics) | — | 15 ms | — | 12 ms |
| Dracula | MangaDex | 112 ms | 112 ms | 46 ms | 46 ms |
| Dracula | All Sources done |  | 1.06 s |  | 593 ms |
| Chainsaw Man | Standard Ebooks | — | 98 ms | — | 36 ms |
| Chainsaw Man | Project Gutenberg | — | 13 ms | — | 10 ms |
| Chainsaw Man | Wikisource | — | 246 ms | — | 10 ms |
| Chainsaw Man | Open Library | — | 168 ms | — | 991 ms |
| Chainsaw Man | Internet Archive (public-domain comics) | — | 13 ms | — | 10 ms |
| Chainsaw Man | MangaDex | 113 ms | 113 ms | 41 ms | 41 ms |
| Chainsaw Man | All Sources done |  | 246 ms |  | 991 ms |
| Buster Brown | Standard Ebooks | — | 226 ms | — | 110 ms |
| Buster Brown | Project Gutenberg | 21 ms | 21 ms | 17 ms | 17 ms |
| Buster Brown | Wikisource | 1.08 s | 1.08 s | 17 ms | 17 ms |
| Buster Brown | Open Library | 758 ms | 758 ms | 607 ms | 607 ms |
| Buster Brown | Internet Archive (public-domain comics) | 21 ms | 21 ms | 17 ms | 17 ms |
| Buster Brown | MangaDex | — | 481 ms | — | 348 ms |
| Buster Brown | All Sources done |  | 1.08 s |  | 607 ms |
| RuriDragon | Standard Ebooks | — | 126 ms | — | 49 ms |
| RuriDragon | Project Gutenberg | — | 29 ms | — | 15 ms |
| RuriDragon | Wikisource | — | 292 ms | — | 15 ms |
| RuriDragon | Open Library | — | 369 ms | — | 768 ms |
| RuriDragon | Internet Archive (public-domain comics) | — | 29 ms | — | 15 ms |
| RuriDragon | MangaDex | 142 ms | 142 ms | 376 ms | 376 ms |
| RuriDragon | All Sources done |  | 369 ms |  | 768 ms |

## Title page

Times from opening the Title page: its details and Chapter List answers, and Read visible.

| Title | Cold details | Cold Chapter List | Cold Read visible | Warm details | Warm Chapter List | Warm Read visible |
| --- | --- | --- | --- | --- | --- | --- |
| Moby-Dick | 4.24 s | 891 ms | 4.41 s | 54 ms | 53 ms | 86 ms |
| Dracula | 7.50 s | 4.06 s | 7.90 s | 60 ms | 48 ms | 97 ms |
| Chainsaw Man | 165 ms | 2.15 s | 2.37 s | 63 ms | 64 ms | 163 ms |
| Buster Brown | 963 ms | 962 ms | 1.36 s | 72 ms | 72 ms | 103 ms |
| RuriDragon | 170 ms | 575 ms | — (nothing readable shown) | 64 ms | 65 ms | — (nothing readable shown) |

## Reader

Times from opening the reader: the Release content answer, and the first content shown.

| Title | Release from | Cold content | Cold first content | Warm content | Warm first content |
| --- | --- | --- | --- | --- | --- |
| Moby-Dick | standard-ebooks | 983 ms | 2.55 s | 64 ms | 864 ms |
| Dracula | gutenberg | 70 ms | 626 ms | 63 ms | 583 ms |
| Chainsaw Man | mangadex | 434 ms | — (page images failed (502)) | 72 ms | — (page images failed (502)) |
| Buster Brown | internet-archive-comics | 69 ms | — (error: Internet Archive (public-domain comics) could not be reached) | 72 ms | — (error: Internet Archive (public-domain comics) could not be reached) |
| RuriDragon | — | — | — | — | — |

## Titles not measured in full

- RuriDragon: nothing to read on the Title page

## Reading this run (added by hand)

- Compared with the baseline in [comparison.md](comparison.md), with each regression looked into.
- RuriDragon: every English Chapter on MangaDex is still an External Release, so with the default preferences (English, official links hidden) there is nothing to read; the Title page now says so and offers the languages it can be read in (#28), which this benchmark doesn't time.
- Chainsaw Man's page images (MangaDex@Home, 502) and Buster Brown's comic file (archive.org storage node, "could not be reached") are blocked by this sandbox's network, as in the baseline.
- Warm search for Wikisource answers from its 10-minute cache; the warm "All Sources done" is set by Open Library, whose one-request-a-second limit the warm search, sent straight after the cold one, now waits for.
- Server start and memory are for the prebuilt bundle run with `--enable-source-maps`, as `npm start` runs it; the baseline ran the sources through tsx. See comparison.md for like-for-like start times.
- This is the second of two full runs. The first, before Internet Archive comics shared their metadata lookup, measured the same within noise except Buster Brown's cold Title page (details 15.0 s, archive.org slow that once).
