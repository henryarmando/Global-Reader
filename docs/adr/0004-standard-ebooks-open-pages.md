# Standard Ebooks through its open search and book pages, not its catalogue feed

The spec planned to reach Standard Ebooks through its public catalogue feed, but its full OPDS and Atom feeds are a Patrons Circle benefit (HTTP 401 without a login) and the one open feed lists only the 15 newest books. The Connector therefore reads the open pages the site's own OpenSearch description points to: the search page `/ebooks?query=` and each book's page, both annotated with schema.org RDFa, and resolves the EPUB download's short-lived token link on each request. Findings and rules: [docs/sources/standard-ebooks.md](../sources/standard-ebooks.md).

## Considered Options

- The catalogue feed, as the spec planned: needs a Patrons Circle login. Could return as an option for a user who is a patron.
- The open New Releases feed: no search, only the 15 newest books.
- Crawling `/sitemap` into a local index: a crawl of a volunteer-run site, and stale between crawls.

## Consequences

Parsing HTML is more fragile than reading a feed: a redesign of the site can break the Connector. The saved pages in the Connector's tests show what it expects, and the RDFa properties it reads are the stable part of those pages.
