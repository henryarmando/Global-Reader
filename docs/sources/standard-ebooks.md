# Standard Ebooks: what is open, and how the Connector uses it

Checked 2026-12-15 by requesting standardebooks.org directly (`/robots.txt`, `/feeds`, `/feeds/*`, `/opensearch`,
`/ebooks?query=…`, a book page and its downloads, `/bulk-downloads`). This settles the spec's "Verify before building
the Standard Ebooks Connector" item (issue #1). Code: `packages/server/src/connectors/standard-ebooks/`.
Why the Connector reads pages rather than a feed: [ADR 0004](../adr/0004-standard-ebooks-open-pages.md).

## What is open

| URL | Without a login |
| --- | --- |
| `/feeds/atom/new-releases` (RSS redirects here) | **200**, but only the 15 newest books |
| `/feeds/opds`, `/feeds/opds/all`, `/feeds/atom/all` (with or without `?query=`) | **401**: a Patrons Circle benefit ("Access to our other feeds is a benefit of membership in our Patrons Circle") |
| `/bulk-downloads` | Patrons only |
| `/ebooks?query={terms}&per-page={n}&page={p}` | **200** XHTML. The site's own OpenSearch description lists it as its search endpoint (`SyndicationRight: open`). |
| `/ebooks/{author}/{title}` (the book page) | **200** XHTML |
| The book's EPUB download link | **200**, an interstitial page (see below) |

`robots.txt` disallows nothing for `User-agent: *` except `/honeypot`; its `/ebooks/*/downloads/*` rules name
specific crawlers only.

| Rule or fact | What the Connector does |
| --- | --- |
| The full catalogue feeds need a Patrons Circle login. | Uses only open pages: the search page and each book page, both annotated with schema.org RDFa (`typeof="schema:Book"`, `property="schema:name"`, `schema:author`, `schema:image`, `schema:abstract`, `schema:inLanguage`). |
| The site is run by volunteers. | At most 2 requests a second (a throttled fetch), a plain `User-Agent: GlobalReader/0.1 (personal reading app)`, nothing fetched ahead of need. |
| The "compatible epub" download answers with a "Your Download Has Started!" page whose `<meta http-equiv="refresh">` points at the same file with a short-lived `?download-token=<expiry>.<hmac>` (checked 2026-12-16: the expiry is about 30 seconds after the page was served; an expired token link answers 200 with the download page again, not the EPUB). | Resolves the token link once per open: the server keeps that content in memory for at most 30 seconds, shared by the content and file requests, and resolves a new token when the kept one has expired (the site then answers the token link with the download page again). The token is never stored. The EPUB is fetched through the Connector's own throttled fetch, and passes the file safety gate like any other file. |
| Standard Ebooks publishes finished, public-domain books only. | Every Listing is a Book, Content Rating Safe, Publication Status Completed. |
| Search results and `/ebooks/{author}/{title}` also answer for **placeholders**: books not produced yet, e.g. ones not yet in the U.S. public domain (`<li class="ribbon not-pd">` with a `placeholder-cover`; book page `<article class="ebook ebook-placeholder">` with no download or date). | A placeholder is not a Listing: search leaves it out and its page counts as no such book. |
| A book page gives its release date as `schema:datePublished`. | That is the Release's date; with no date, the Connector offers no Release rather than make one up. |

## Mapping onto the glossary

- **Listing** id: the book's path under `/ebooks/` (`bram-stoker/dracula`; may have more segments, e.g. a translator).
- **Genres**: Standard Ebooks' fixed subject list is mapped onto the shared Genre list (Science Fiction, Horror,
  Mystery…); "Fiction" says nothing a Book doesn't and is dropped, as is any subject not mapped.
- **Release**: a book is one Text Chapter (EPUB), released once, in the book's language (`schema:inLanguage`,
  e.g. `en-GB` read as `en`).

## Saved responses for tests

`packages/server/test/connectors/standard-ebooks/responses/` holds real pages (searches, a search with no match,
a search listing a not-public-domain placeholder and that placeholder's page, the Dracula book page, its download
interstitial, a 404), replayed by `replay.ts`; tests never call the live site.

## Not used, and why

- The open New Releases feed: fine for "what's new", useless for search.
- `/sitemap` (950 KB, every book URL): would mean crawling the site into a local index.
- Patrons Circle credentials would unlock `/feeds/opds/all` with server-side search; they could be an optional
  extra for a user who is a patron, never the default.
