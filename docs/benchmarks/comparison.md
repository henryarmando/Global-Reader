# Before and after the speed work of spec #26

Before: [baseline-3c75821.md](baseline-3c75821.md) (main 3c75821, server from source via tsx). After: [after-af0cb61.md](after-af0cb61.md) (the spec #26 integration tip b201518 plus ticket #40's two commits; server from the prebuilt bundle, as `npm start` runs it). Same sandbox, same machine (Node v22.23.5, 4 CPUs, 16 GB, headless Chromium 158), same Titles, default preferences plus adult content shown, empty data directory. Cold is the first ask after the server starts; warm is the same ask straight after. Times are from one run each against live Sources, so differences of a few hundred milliseconds are network noise.

MangaDex@Home (page images) and archive.org storage nodes (item files) are blocked by this sandbox's proxy, in both runs: Chainsaw Man's and Buster Brown's first page can't be shown here, so their reader rows are missing. Measure those on a PC that can reach those hosts.

| What | Title | Before cold | After cold | Before warm | After warm |
| --- | --- | --- | --- | --- | --- |
| Reader first content | Moby-Dick (Standard Ebooks) | 6.82 s | 2.55 s | 5.83 s | 864 ms |
| Reader first content | Dracula (Gutenberg) | 8.41 s | 626 ms | 8.00 s | 583 ms |
| Reader content answer | Buster Brown (IA comics; file blocked here) | 1.85 s | 69 ms | 1.43 s | 72 ms |
| Title page details | Moby-Dick | 4.12 s | 4.24 s | 4.12 s | 54 ms |
| Title page Chapter List | Moby-Dick | 9.47 s | 891 ms | 4.16 s | 53 ms |
| Title page Read visible | Moby-Dick | 9.52 s | 4.41 s | 4.44 s | 86 ms |
| Title page details | Dracula | 7.18 s | 7.50 s | 7.21 s | 60 ms |
| Title page Chapter List | Dracula | 15.43 s | 4.06 s | 7.22 s | 48 ms |
| Title page Read visible | Dracula | 15.45 s | 7.90 s | 7.38 s | 97 ms |
| Title page details | Chainsaw Man | 408 ms | 165 ms | 415 ms | 63 ms |
| Title page Chapter List | Chainsaw Man | 5.31 s | 2.15 s | 440 ms | 64 ms |
| Title page Read visible | Chainsaw Man | 5.46 s | 2.37 s | 879 ms | 163 ms |
| Title page details | Buster Brown | 915 ms | 963 ms | 1.62 s | 72 ms |
| Title page Chapter List | Buster Brown | 2.95 s | 962 ms | 1.64 s | 72 ms |
| Title page Read visible | Buster Brown | 3.01 s | 1.36 s | 1.96 s | 103 ms |
| Title page Chapter List | RuriDragon (nothing in English to read, both runs) | 951 ms | 575 ms | 337 ms | 65 ms |
| Search, all Sources done | Moby-Dick | 4.04 s | 1.05 s | 1.41 s | 671 ms |
| Search, all Sources done | Dracula | 2.08 s | 1.06 s | 2.74 s | 593 ms |
| Search, all Sources done | Chainsaw Man | 1.12 s | 246 ms | 280 ms | 991 ms |
| Search, all Sources done | Buster Brown | 2.07 s | 1.08 s | 1.29 s | 607 ms |
| Search, all Sources done | RuriDragon | 941 ms | 369 ms | 1.06 s | 768 ms |

| Server | Before | After |
| --- | --- | --- |
| Start, as the benchmark ran it (one start) | 602 ms (tsx) | 271 ms (bundle) |
| Start, like-for-like, median of 5 starts with no Source asked | 361 ms (tsx) | 409 ms (tsx), 308 ms (bundle), about 200 ms (bundle without `--enable-source-maps`) |
| Memory before the first search | 100 MB | 157 MB |
| Memory after the first search | 786 MB | 225 MB |

## Regressions looked into

- **Buster Brown's Title page details (fixed in this ticket).** The Title page now asks for details and the Chapter List together (#32). For Internet Archive comics both read the same `/metadata/<id>` record, and archive.org's shared one-request-a-second limit made whichever came second wait a full second: details went from 915 ms to 2.0 s in a diagnostic run. The comics Connector now looks an item up once, shared by details, Chapters, content and its files, and keeps it 10 minutes (test-first, `packages/server/test/connectors/internet-archive.test.ts`). After: details and Chapter List both 963 ms, Read visible 1.36 s, and the reader's content answer 69 ms instead of a second lookup. A first after run, before this fix, measured Buster Brown's cold details at 15.0 s; a diagnostic run straight after measured 2.0 s with every outgoing request logged, so the 15 s was archive.org answering slowly that once, made worse by the second lookup.
- **Memory before the first search, 100 to 157 MB (expected).** `npm start` runs the bundle with `--enable-source-maps` (#38), and Node keeps the 5 MB source map in memory: the same bundle without the flag starts at 90 MB (tsx: 105 MB). Building the map without `sourcesContent` measured 133 MB. That is the price of readable stack traces; memory after the first search, the number that grew with use, fell from 786 to 225 MB.
- **Server start from source, 361 to 409 ms median (noise or small).** The from-source start loads more code now (compression, the Gutenberg catalogue store); users run the bundle, which starts in 308 ms. Use `npm run benchmark -- --server tsx` to compare start times like-for-like with the baseline.
- **Warm search for Chainsaw Man, 280 to 991 ms, and RuriDragon, 1.06 s to 768 ms (expected).** The warm search is sent straight after the cold one, and Open Library allows one request a second. The cold search now finishes in about 250 ms instead of 1.1 s, so the warm one waits for Open Library's next slot (its `search.json` started exactly 1 s after the cold one's). A person searching twice that fast would see the same; Open Library search answers are not kept.
- **Title page details for Moby-Dick and Dracula, 4.1 to 4.2 s and 7.2 to 7.5 s (unchanged, noise).** Both are set by Open Library's details for each of the Title's works, at one request a second to openlibrary.org and to archive.org (Dracula has four works). The Read button of a book waits for details, because the Book layout is chosen from them, so Read visible follows details for books.
