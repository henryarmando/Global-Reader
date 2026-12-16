# Open Library: public-domain Books from open Internet Archive scans

Checked 2026-12-15 and 2026-12-16 by calling openlibrary.org's `search.json` and `/works/<id>.json` and archive.org's
`advancedsearch.php` and `/metadata/<id>` directly, about 60 requests in all, with
`User-Agent: GlobalReader/0.1 (personal reading app)`. Code: `packages/server/src/connectors/open-library/` (Source id
`open-library`); archive.org access goes through the shared `connectors/internet-archive/client.ts`.

## What "public" means on Open Library, and why it isn't enough

Open Library marks a work's e-book access as `no_ebook`, `printdisabled`, `borrowable` or `public`. Only `public` is in
scope (ADR 0001); borrowable books are Internet Archive's controlled lending, with DRM (LCP/ACS) files.

- The filter must go **inside `q`** (`q=dracula ebook_access:public`); a separate `&ebook_access=public` parameter is
  ignored and returns borrowable works too.
- A work is `public` when *any* edition is, and that edition may not be an archive.org scan at all: Dracula's
  (`OL85892W`) best public edition is Standard Ebooks'; another Dracula work (`OL35956226W`) is public only through
  Project Gutenberg. Those Sources have their own Connectors, so this one never offers such an edition.
- `public` also covers user uploads to archive.org: a 1993 film magazine and a 2008 Frankenstein edition are listed as
  public. So the Connector adds its own public-domain check (below).
- A work's `ia` field lists *every* scan, lending ones included (Dracula: 81). It is never used to pick a file.

## The rules the Connector keeps

| Rule | Where |
| --- | --- |
| Search asks `search.json?q=<words> ebook_access:public` (the user's words normalised to plain words, so nothing is read as query syntax), 40 works. | `openLibraryUrls.search` |
| A work is listed only when its `first_publish_year` is at most this year − 96 (US public domain: published works of 1930 entered it on 1 January 2026). | `isOldEnough` |
| ...and only when archive.org has an open scan of it: one `advancedsearch.php` request for all the works found, `openlibrary_work:("OL…W" OR …) AND mediatype:texts AND -access-restricted-item:true AND -collection:(inlibrary OR printdisabled OR lendinglibrary OR gutenberg)`. A scan counts only if its `date` year is within the cut-off or archive.org marks it `possible-copyright-status: NOT_IN_COPYRIGHT`. | `scansOf`, `isOpenScan` |
| Each such scan with a publication year is a Release, built from that one scan search (title, language, date): listing a work's Releases costs one archive.org request, with no per-scan lookups. Every scan is listed (up to 200 per search; there used to be a cap of 5), as the Title page tells many editions apart, newest first, with the rest under "More editions". A scan with no year is left out: the search's `date` is archive.org's normalised publication date, and when it is missing the scan's own metadata has none either (checked 2026-12-16 on every saved search: the one such Dracula/Frankenstein scan, `poeticalworksofp00shelrich`, has `date: "[n.d.]"` and no `year`; asking for `year` too adds nothing), so there is no honest date to give it. The upload date (`publicdate`) is not a publication date. | `getReleases` |
| Releases asked for together (a Title's several Open Library Listings, when its Chapter List opens) share one scan search for all their works; if that answer may have been cut short (200 scans), each work is asked for on its own. What a search found (each work's `search.json` record and, when the scan search was whole, its scans) is kept for 10 minutes, so a Title page opened from the search asks openlibrary.org only for the work's description (`/works/<id>.json`) and archive.org nothing. | `scansTogether`, `FOUND_KEEP_MS` |
| The file is chosen when a Release is opened or downloaded, not when it is listed: its `/metadata` record is read and checked again (linked to an Open Library work, not `access-restricted-item`, in none of those collections, within the cut-off), then the file is `<id>.epub` (format `EPUB`), else `<id>.pdf` (`Text PDF`), else `<id>_djvu.txt` (`DjVuTXT`). A file marked `private`, a format naming LCP, ACS or Encrypted (`_lcp.epub`, `.lcpdf`, `_encrypted.pdf`), or a declared size over the file safety gate's 100 MB is never chosen. A scan that fails the checks is not found; one that passes but has no such file answers "no open file" (`NoOpenFileError`, a 404 with `noOpenFile`), and the reader says "This edition has no open file to read." with a link back to choose another edition. The server keeps the answer for one open (`release-contents.ts`), so the content and file routes share one lookup. | `getReleaseContent`, `readableFileOf`, `readableFile` |
| At most one request a second to openlibrary.org (its limit for apps that give no contact) and one a second to archive.org shared with the other Internet Archive Connectors. Covers by cover id are not rate-limited by Open Library, so they are fetched without waiting. | `RATE_LIMIT`, `client.ts` |
| Generic User-Agent; `GLOBAL_READER_CONTACT`, when set, is added (`GlobalReader/0.1 (personal reading app; <contact>)`), as Open Library's API terms ask apps to identify themselves. Nothing personal by default. | `openLibraryUserAgent` |

A lending-library scan, for comparison (`dracula0000stok_g6d6`): `access-restricted-item: "true"`, collections
`inlibrary` and `printdisabled`; its `.epub`, `.pdf` and `_djvu.txt` are `private`, and its unflagged files are all DRM
(`LCP Encrypted EPUB`, `LCP Encrypted PDF`, `ACS Encrypted PDF`). Even an open scan can carry an LCP file beside its open
EPUB (`dracula0000bram_u0d5`).

## Files and the file safety gate

Internet Archive's EPUB is generated from the OCR (quality varies); its PDF is the faithful page scan with a text layer,
typically about 20-25 MB (Dracula: 22.9 MB), well inside the gate's 100 MB `maxFileBytes`; the OCR text is about 1 MB. A
file over the server's limit is refused by the gate with HTTP 422 and "Refused: The file is … MB, larger than the
… MB limit." (the Connector already skips files whose declared size is over the default limit). Content URLs are
`https://archive.org/download/<id>/<file>`, which redirect to a storage node (`ia*.us.archive.org`,
`dn*.archive.org`); the server follows the redirect through the Connector's `fetchFile`. Covers are
`https://covers.openlibrary.org/b/id/<cover_i>-M.jpg` (by cover id, which Open Library does not rate-limit), which
also redirect to archive.org.

## Mapping onto the glossary

- **Listing**: one Open Library work (id `OL…W`), Media Type Book, Content Rating Safe, Publication Status Completed.
  Title from the work (an all-lower-case title is capitalised; the part before `;` or `:` is an alternate title, as on
  Gutenberg), authors from `author_name` ("Stoker, Bram" turned round), so Listings combine across Sources. Details add
  the work's `description`.
- **Genres**: Open Library's free-form `subject`s matched onto the shared list ("Horror tales" is Horror, "Psychological
  fiction" Psychological, "Love stories" Romance, "Juvenile fiction" Children's, and so on).
- **Release**: one archive.org scan, one whole-book Chapter numbered 1, titled by the scan, in its language (MARC codes
  such as `eng` become `en`), dated 1 January of its publication year. Several scans of a work are several Releases of
  Chapter 1.

## Saved responses for tests

`packages/server/test/connectors/open-library/responses/`: everything the Connector asked for while running the
scenarios in `scenarios.ts` (searches for "dracula", "frankenstein" and a word with no match; Dracula's work details and
scans; the Toronto scan, an open scan with an LCP file, and a borrow-only scan), plus one scan search for two Dracula
works together (`OL85892W` and `OL46717222W`), recorded on its own on 2026-12-16 from archive.org (openlibrary.org
could not be reached from there). Re-record with
`NODE_USE_ENV_PROXY=1 npx tsx packages/server/test/connectors/open-library/record.ts` (the variable makes Node use the
proxy). archive.org's file downloads can't be reached from the environment this was built in, so no file bytes are
saved; the tests serve small generated EPUB and PDF files at the download URLs.
