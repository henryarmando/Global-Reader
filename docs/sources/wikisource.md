# Wikisource: what the Connector uses, and how

Checked 2026-12-15 and 2026-12-16 against en.wikisource.org and ws-export.wmcloud.org with
`User-Agent: GlobalReader/0.1 (personal reading app)`. Code: `packages/server/src/connectors/wikisource/`.

Wikisource hosts public-domain and freely licensed texts transcribed and proofread by volunteers, so it may
legally distribute them (ADR 0001). The text is public domain; Wikisource's formatting is CC BY-SA 3.0 / GFDL,
and ws-export puts that credit and the source link inside each EPUB.

## Requests

| Step | Request |
| --- | --- |
| Search | `GET https://{lang}.wikisource.org/w/api.php?action=query&generator=search&gsrsearch={terms}&gsrnamespace=0&gsrlimit=50&prop=revisions\|categories\|pageprops\|info&rvprop=content\|timestamp&rvslots=main&cllimit=max`: the hits with their `{{header}}`, categories and Wikidata quality badges, each with its search rank as `index` (pages come in no particular order) |
| A Listing's details (and any hit the search answer left without its wikitext) | One batched `action=query&titles=A\|B\|…&prop=revisions\|categories\|pageprops\|info&rvprop=content\|timestamp&rvslots=main&redirects=1` |
| Their scans | One batched `action=query&titles=Index:A.djvu\|…&prop=categories` for the Index pages the works transclude (`<pages index="…">`) |
| Content | `GET https://ws-export.wmcloud.org/?lang={lang}&page={title}&format=epub-3`: an EPUB 3 of the whole work |

So a search costs two API requests, the generator search and the Index pages, and a third (the works query)
when the API cut the answer short. The API cuts a long answer short
(leaving some pages without their revisions); a root page the search answer has no wikitext for is asked for with
the works query, so the completeness rule below always sees its scans.

Every API request carries `format=json&formatversion=2&maxlag=5`; an API `error` (such as `maxlag`) counts as the
Source being unavailable.

## Which works are listed

Only complete works are Listings:

- **Never a subpage.** A title with `/` (`Dracula/Chapter 1`) is a chapter of a work; search drops it.
- **Never** a page in `Category:Incomplete texts`, `Disambiguation pages`, `Versions pages` or `Translations pages`.
- **Scan-backed works** (the page transcludes from one or more Index pages): every Index must be in
  `Category:Fully transcluded` and in `Index Validated` or `Index Proofread`. "Index not transcluded" or no
  "Fully transcluded" means only part of the scan is on the work's page: not listed.
- **Works without a scan**: the Wikidata sitelink badge (`pageprops` `wikibase-badge-Q20748093` validated,
  `-Q20748092` proofread) or `Category:Validated texts` / `Proofread texts`.

Checking the same rule again for `getListingDetails` and `getReleases` keeps a fragment out even if its id is
asked for directly. `getReleaseContent` asks only ws-export (not the API), so reading costs no API requests.

## Mapping onto the glossary

- **Listing** id: `{lang}:{page title}`, e.g. `en:The Yellow Wall Paper`. Media Type Book, Content Rating Safe,
  Publication Status Completed (only complete works are listed).
- **Title, author, year** from the `{{header}}` template (`title`, `author` or `override_author`, `year`), the
  year falling back to a `Category:1901 works`. The page title is an alternate title when the header's differs.
- **Genres**: the page's categories and the header's `categories` list, matched on words onto the shared Genre
  list ("Short stories in periodicals" → Short Stories, "Gothic fiction" → Horror, "Mental health" →
  Psychological…); anything else (maintenance categories, "Modern fiction") maps to nothing.
- **Cover**: none. Wikisource has no cover images as such (ws-export's EPUB uses a generated title page), so the
  Title page shows its typeset placeholder.
- **Release**: one whole-book Text Chapter, Chapter 1, in the edition's language, dated 1 January of its year (or
  its last edit when the year is unknown). Its content is ws-export's EPUB, which passes the file safety gate
  as it is. ws-export answers a page it can't find with its form page (HTTP 404, `text/html`): that is "no such
  Release".

## Rate limits and identification

The API answered **429** (from envoy, `retry-after` 1-55 s, "You are making too many requests to the API") to
over half our requests from a shared address, even at one request every 10-40 s. ws-export was not limited. So:

- **One request a second** across the API and ws-export, through one `RateLimiter`.
- **Answers are kept 10 minutes** (API answers by URL, the last 3 EPUBs), so browsing, opening and reading a work
  asks again for nothing; failures are not kept. The EPUB fetched to check a Release exists is the one served.
- **A 429 pauses the limiter until its Retry-After** (or a 2 s, then 4 s, backoff without one) and is retried up
  to twice when the wait is at most 10 s. Longer, and the call throws `WikisourceUnavailableError`: search shows
  Wikisource as unavailable, the Title page lists it in `unavailableSources`, and a content request answers 503.
  The pause still holds for the next request.
- **User-Agent**: `GlobalReader/0.1 (personal reading app)`. Wikimedia's
  [User-Agent policy](https://meta.wikimedia.org/wiki/User-Agent_policy) asks clients to include contact
  information, and unidentified clients on shared addresses are limited hardest. Nothing personal is sent by
  default; set **`GLOBAL_READER_CONTACT`** (an email address or a web page) to send
  `GlobalReader/0.1 (personal reading app; <contact>)`.
- ws-export is a volunteer tool: nothing is fetched ahead of need, and no `nocache`.

`GLOBAL_READER_WIKISOURCE=0` drops the Source.

## Other languages

The API, the quality badges and ws-export are the same on every edition (ws-export takes ~70 `lang` codes);
category names, the header template and genre categories differ (German uses `{{Textdaten}}`, French
`{{TextQuality}}` and `auteur`). Each edition is an `Edition` in `editions.ts`; only English (`en`) is there now.
`createWikisourceConnector({ languages: [...] })` picks which are searched.

## Saved responses for tests

`packages/server/test/connectors/wikisource/responses/`, recorded 2026-12-16 by `record.ts` (which drives the
real Connector and waits out 429s itself): a search for "yellow wallpaper" (chapters of other works and six root
pages, of which two are complete), the works and Index answers for it and for "The Yellow Wall Paper" alone,
ws-export's EPUB of it (134 KB) and its 404 page for a made-up title, and a real 429 body
(`too-many-requests.txt`).

The generator search answer (`generator-search-yellow-wallpaper.json`) was not recorded live: en.wikisource.org
answered 429 to every request from the recording machine when search moved to `generator=search`. It is composed
from that day's recorded `list=search` answer and works answer for the same query, in the API's `generator=search`
shape (pages by page id, each hit's rank as `index`, `continue.gsroffset`): the six root pages carry their recorded
wikitext, categories and badges; the chapters carry only their title, page id and rank. Re-record with `record.ts`
when the API lets you.
