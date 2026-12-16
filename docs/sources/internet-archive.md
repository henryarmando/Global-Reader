# Internet Archive: public-domain comics from a reviewed allowlist

Checked 2026-12-16 by calling archive.org's `advancedsearch.php` and `/metadata/<id>` APIs directly, about 40 requests
in all, with `User-Agent: GlobalReader/0.1 (personal reading app)`. Code:
`packages/server/src/connectors/internet-archive/` (`client.ts` is the shared archive.org API access; `comics.ts` is
the Connector, Source id `internet-archive-comics`; `comics-allowlist.json` is the list).

## Why an allowlist

archive.org's open `comics` collection (about 82,000 items) and its `comics_inbox` (about 26,000) are user uploads.
They include plainly infringing scans of modern licensed comics (a 2016 Marvel trade paperback was the first hit
for a plain search). Their `licenseurl` and `date` fields are whatever the uploader typed: a 2005 Iron Man tagged
CC0, a 1986 Amar Chitra Katha and a Disney comic tagged public domain. Even library-scan collections have vandalised
records (several `americana` items are titled "Mickey Mouse" with a made-up London publisher). No archive.org
collection was found whose every item is clearly public domain. Collection-curated golden-age sets such as
`ace-comics` (Ace Magazines, 1940-56, uploaded by IA staff) are probably public domain through non-renewal, but
proving that takes a renewal search for each title, so they are left out for now.

So the Connector never searches archive.org (ADR 0001). A search is answered from the allowlist itself: an item
matches when every search word is a word of its title, cartoonist (`creator`) or publisher, so a search takes no
archive.org request at all. Any other id counts as unknown without asking archive.org. **Anything not on the list
never appears.**

Until spec #26 a search asked archive.org (an `advancedsearch.php` query limited to the allowlist), which also
matched words of an item's subjects, description and date. Those words no longer find it: a search for "humor" or
"1918" finds a comic only if that word is in its title, cartoonist or publisher. The item's subjects still give its
Genres and its description still shows on the Title page.

## The review rule

An item goes on the list only when all of these hold:

1. **It is public domain in the US on the date checked.** Either it was published in 1930 or earlier (published
   works of 1930 entered the US public domain on 1 January 2026; each new year adds one more year), or a documented
   non-renewal search shows its copyright lapsed (write the evidence in `reason`).
2. **Its date and publisher come from a library's catalogue record, not an uploader.** In practice: Internet Archive
   scanned it from a named library's copy (`contributor`/`sponsor` such as Smithsonian Libraries, Boston Public
   Library, Ohio State University), and the record's title, creator, date and publisher agree with each other and
   with what the work is.
3. **It is a comic**: a book of a comic strip or a comic book, not an illustrated book, a novel or a picture book.
4. **It can be read**: `/metadata/<id>` shows no `access-restricted-item` and a public `Text PDF` or `Comic Book ZIP`
   file (lending-library books have neither).

When in doubt, leave it out. A small, correct list beats a big doubtful one.

## Editing the list

Each entry in `comics-allowlist.json` has the archive.org identifier (`id`), `title`, `creator` (the cartoonist as the
catalogue record's `creator` field gives it; search matches it and the Listing's authors come from it), `year`, `publisher`, the
`library` whose copy was scanned, and a short `reason` it is public domain. An entry may add `contentRating` when the
item is not Safe (archive.org has no rating field, so items are Safe unless the list says otherwise).

To add one: find the item, read `https://archive.org/metadata/<id>`, check it against the rule above, add the entry,
then re-record the saved responses (`npx tsx packages/server/test/connectors/internet-archive/record.ts`, run with
`NODE_USE_ENV_PROXY=1` behind a proxy) and run `npm run test:unit`. To remove one, delete its entry; it disappears
from search at once. Titles already in someone's Library keep their Listing, which then counts as not found.

## Reviewed 2026-12-16

| Item | Year, publisher | Library copy |
| --- | --- | --- |
| `BusterBrownhisd00Outc` Buster Brown, his dog Tige and their troubles (R. F. Outcault) | 1904, Frederick A. Stokes | Smithsonian Libraries |
| `myresolutionsbus00outc` My resolutions, Buster Brown (Outcault) | 1910, R. F. Outcault | UNC Chapel Hill |
| `seamansiadventur00pear` Seaman Si (Perce Pearce) | 1918, Reilly & Britton | Getty Research Institute |
| `barneygooglehisf0000debe_d8b9` Barney Google and his faithful nag Spark Plug (Billy De Beck) | 1923, Cupples & Leon | Ohio State University |
| `skippyfromlife00cros` Skippy, from Life (Percy Crosby) | 1924, H. Holt | Getty Research Institute |
| `highlightsofhist01mans` Highlights of history (J. Carroll Mansfield) | 1925, Bobbs-Merrill | Boston Public Library |
| `barneygooglespar0000debe` Barney Google & Spark Plug (De Beck) | 1926, Cupples & Leon | Ohio State University |
| `McGillLibrary-132334-5275` Bringing up father (George McManus) | 1930, Cupples & Leon | McGill University Library |
| `littleorphananni01gray` Little Orphan Annie never say die! (Harold Gray) | 1930, Cupples & Leon | Internet Archive's own scan, catalogued 1930 |

Looked at and left out: `skippypercycrosb0000perc` ("Skippy - Percy Crosby 1929", a hand-typed record that couldn't
be matched to an edition); `holebook00newell` (Peter Newell's *The Hole Book*, 1908, a picture book, not a comic);
`comics_inbox` uploads of 1900s Foxy Grandpa and Bringing Up Father books (dates typed by the uploader); the
`ace-comics` and `fawcett-comics` collections (see above; Fawcett's characters are now DC's).

## How the Connector uses archive.org

| Rule or fact | What the Connector does |
| --- | --- |
| No published rate limit or API key; archive.org asks for polite use. | At most one request a second (a throttled fetch), the generic User-Agent above, nothing fetched ahead of need. |
| `advancedsearch.php?q=…&fl[]=…&output=json` answers a Lucene query. | Not used for comics: search matches the user's words against the allowlist's title, `creator` and publisher, so it never takes the archive.org request slot shared with Open Library. |
| `/metadata/<id>` gives the record (`title`, `creator`, `date`, `publisher`, `language`, `subject`) and `files[]` (`name`, `format`). An unknown id answers `{}`. | Read when a Listing is opened, its Releases listed or its content asked for: one lookup per item, shared by those asks and kept 10 minutes, so a Title page (details and Chapter List together) and a read cost one request, not one each a second apart. A failed lookup is not kept. |
| `/services/img/<id>` is the item's thumbnail (served by archive.org itself). | The Listing's cover. |
| `/download/<id>/<file>` redirects to a storage node (`ia*.us.archive.org`, `dn*.ca.archive.org`). | Content URLs are `/download/` URLs; the server follows the redirect when it fetches the file. The cloud environment this was built in blocks the storage nodes, so the saved responses hold no file bytes and the tests serve small generated files at those URLs. |
| Library scans have `Text PDF` (derived from the page scans) and `Single Page Processed JP2 ZIP`; uploaded comics often have `Comic Book ZIP`. `/download/<id>/page/n<k>.jpg` converts pages one at a time, but the page count isn't in every record. | A Release's content is the item's CBZ when it has one (unpacked into pages by the server), otherwise its PDF, shown in the image reader. Private files are skipped; an item with neither has no Release. |

## Mapping onto the glossary

- **Listing**: one item, Media Type Comic, Publication Status Completed, Content Rating Safe unless the list says
  otherwise. Authors from the catalogue's `creator` ("De Beck, Billy, 1890-1942, author, illustrator" becomes "Billy De
  Beck"). The description ends with the publisher and year from the list.
- **Genres**: catalogue subject headings: "wit and humor" is Comedy, "history" Historical, "juvenile" Children's.
- **Release**: each item is one book of strips, so one Chapter, numbered 1, in the record's language, dated 1 January
  of its publication year.

## Saved responses for tests

`packages/server/test/connectors/internet-archive/responses/`: every allowlisted item's
`/metadata` record, an unknown id, and one item not on the list (`super-mystery-comics-v02n04`, which has both a CBZ
and a PDF) used only to test the CBZ choice. Re-record with `record.ts`.
