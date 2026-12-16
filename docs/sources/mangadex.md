# MangaDex: usage rules and how the Connector follows them

Checked 2026-12-15 against the official API docs (https://api.mangadex.org/docs/: the Acceptable Usage Policy,
"Limitations", manga search, covers, chapter feed, "Retrieving a chapter") and the live API. This settles the
spec's "Verify before building the MangaDex Connector" item (issue #1). Code: `packages/server/src/connectors/mangadex/`.

| Rule (from the docs) | What the Connector does |
| --- | --- |
| The API is free only for projects that credit MangaDex, credit Scanlation Groups, and run no ads or paid services. | The Source is named "MangaDex" with homepage https://mangadex.org; every Release carries its Scanlation Group (joint Releases name every group, "A & B"). Global Reader has no ads. Screens that show Releases must show both credits. |
| Scanlation Groups' content removal requests must be honoured. | `GLOBAL_READER_MANGADEX_EXCLUDED_GROUPS` (comma-separated MangaDex group ids) is sent as `excludedGroups[]` on every chapter feed request, so those groups' Releases never appear. |
| HTTPS only; every request needs a `User-Agent` that is not spoofed; no `Via` header. | Sends `User-Agent: GlobalReader/0.1 (personal reading app)`, no `Via`, and no credentials (none are needed for the endpoints used, and they must never go to image servers). |
| About 5 requests per second per IP across the API; over it, HTTP 429, then a temporary IP ban. `GET /at-home/server/{id}` allows 40 per minute. | Declares and enforces 5 requests per second for api.mangadex.org and uploads.mangadex.org, plus 40 per minute for @Home lookups. On a 429 it fails that request and starts nothing more until `X-RateLimit-Retry-After` (or `Retry-After`, else 60 s). Search asks for authors, artists and covers in one request with `includes[]`. |
| Collections allow `offset + limit <= 10000`; the feed allows `limit <= 500`. | Pages the chapter feed 500 at a time and stops at the 10,000 window. The first page gives the total; the remaining pages are asked for together, each still waiting its turn under the 5-per-second limit. |
| Hotlinked images get a wrong response; there is no CORS for other sites. | Covers and pages go through the server (signed `/api/sources/mangadex/covers?…` and `/api/sources/mangadex/releases/…/files/…` URLs) and its file safety gate; the app never calls MangaDex. |
| Pages come from MangaDex@Home: `GET /at-home/server/{chapterId}` gives a `baseUrl` (valid at least ~15 min) and file names; page URL = `{baseUrl}/data/{hash}/{file}`. | Uses `baseUrl` as given (never hard-coded), caches each chapter's answer for 5 minutes to stay under 40 per minute, shares one lookup among pages that ask together, and if a node fails asks for a fresh one once and retries (pages failing on the same node together share that one fresh lookup). |
| For every image fetched from a node outside `mangadex.org`, POST a report to `https://api.mangadex.network/report` (`url`, `success`, `cached` from `X-Cache`, `bytes`, `duration`). | Reports every node fetch, success or failure, without holding up the image. Images from uploads.mangadex.org are not reported. |
| Offline caching or downloading | **Not addressed by the docs.** The docs' own chapter-download example saves pages to a local folder, so personal offline copies appear tolerated. |

## Mapping onto the glossary

- **Media Type**: MangaDex has none; the original language decides it: `ko` is Manhwa, `zh`/`zh-hk` Manhua, anything else Manga.
- **Title** name: the English title or English alternate title, else the main title (which may be romanized, e.g. Korean). All other titles become alternate titles.
- **Genres**: tags in MangaDex's `genre` group (Sci-Fi becomes Science Fiction). Theme, format and content tags are not Genres.
- **Content Rating** and status map one to one. The chapter feed is asked for all four ratings because it hides pornographic chapters by default; search filters by the user's ratings.
- **Releases**: a chapter with an https external URL (official chapters of licensed series, e.g. Chainsaw Man on MANGA Plus or VIZ) is an External Release (ADR 0006): `external` names the platform (by host: MANGA Plus, VIZ, WEBTOON, Comikey, Azuki, INKR, else the host name) and its URL, the Scanlation Group is still credited, and asking for its content throws `ExternalReleaseError` (MangaDex@Home answers with no pages, so the Connector looks up the chapter's external URL). The feed is asked without `includeExternalUrl` or `includeEmptyPages` (`includeExternalUrl=1` means *only* external chapters, and `includeEmptyPages=0` drops them). Chapters with no pages and no external URL, or marked unavailable, are left out. Chapter and Volume numbers are decimals; a one-shot has no number. `readableAt` is the date.

## Saved responses for tests

`packages/server/test/connectors/mangadex/saved/` holds real responses, replayed by `replay.ts`; tests never call
the live API. Re-record with `npx tsx packages/server/test/connectors/mangadex/record.ts` (needs api.mangadex.org and
uploads.mangadex.org): it records only requests not saved yet and drops saved responses no longer asked for;
`--all` records everything afresh. The development network blocks @Home nodes (`*.mangadex.network`), so the recorder fetches
the same page path from uploads.mangadex.org and saves it under the node URL, and sends no reports.
