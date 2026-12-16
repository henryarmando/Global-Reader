// Connector for Standard Ebooks (standardebooks.org): carefully produced
// public-domain books, offered as one EPUB Text Chapter each.
//
// Open access only. Standard Ebooks' OPDS and full Atom catalogue feeds are a
// Patrons Circle benefit (HTTP 401 without a login); only the New Releases feed
// (15 newest books) is open. So this Connector uses the open pages the site's
// own OpenSearch description points to:
//   - search:  GET /ebooks?query=...&per-page=48   (XHTML, schema.org RDFa)
//   - details: GET /ebooks/{author}/{title}        (XHTML, schema.org RDFa)
//   - EPUB:    GET the book's "compatible epub" link, which answers with an
//              interstitial page whose <meta http-equiv="refresh"> points at
//              the same file with a short-lived ?download-token=. That token
//              URL (good for about 30 seconds) is the Release content. It is
//              resolved each time content is asked for and never stored; the
//              server shares one answer between an open's content and file
//              requests for up to 30 seconds and asks again once the token has
//              expired (see release-contents.ts).
// Search results and book URLs also include placeholders: books Standard
// Ebooks hasn't produced, such as ones not yet in the U.S. public domain
// ("not-pd"). They have no cover, date or download, so they are not Listings.
import type {
  Genre,
  Listing,
  ListingDetails,
  MediaType,
  Release,
  ReleaseContent,
  Source,
} from "@global-reader/domain";
import { parse, type HTMLElement } from "node-html-parser";
import {
  ListingNotFoundError,
  ReleaseNotFoundError,
  type Connector,
  type SearchQuery,
} from "../connector";
import { throttledFetch, type Clock } from "../rate-limiter";

const BASE = "https://standardebooks.org";
const USER_AGENT = "GlobalReader/0.1 (personal reading app)";

const SOURCE: Source = { id: "standard-ebooks", name: "Standard Ebooks", homepage: BASE };
const MEDIA_TYPES: readonly MediaType[] = ["Book"];

/** A Listing id is the book's path under /ebooks/, e.g. "bram-stoker/dracula". */
const LISTING_ID = /^[a-z0-9-]+(\/[a-z0-9-]+)+$/;

/**
 * Standard Ebooks subjects (its fixed list) mapped to the app's Genres.
 * "Fiction" says nothing a Book doesn't, so it is dropped.
 */
const GENRES: Record<string, Genre | null> = {
  Adventure: "Adventure",
  Autobiography: "Biography",
  Biography: "Biography",
  "Children’s": "Children's",
  Comedy: "Comedy",
  Drama: "Drama",
  Fantasy: "Fantasy",
  Fiction: null,
  Horror: "Horror",
  Memoir: "Biography",
  Mystery: "Mystery",
  Nonfiction: "Nonfiction",
  Philosophy: "Philosophical",
  Poetry: "Poetry",
  Satire: "Comedy",
  "Science Fiction": "Science Fiction",
  Shorts: "Short Stories",
  Spirituality: "Spirituality",
  Travel: "Travel",
};

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface StandardEbooksOptions {
  /** How to reach the site; tests pass a replay of saved responses. */
  fetch?: Fetch;
  /** The clock the rate limit runs on; tests pass one that doesn't wait. */
  clock?: Clock;
}

/** Be gentle: the site is run by volunteers. */
const RATE_LIMIT = { requests: 2, perMs: 1000 };

export function createStandardEbooksConnector(options: StandardEbooksOptions = {}): Connector {
  const fetch = throttledFetch(options.fetch ?? globalThis.fetch, RATE_LIMIT, options.clock);

  const get = async (url: string, signal?: AbortSignal): Promise<Response> => {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/xhtml+xml, text/html" },
      signal,
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Standard Ebooks answered ${response.status} for ${url}`);
    }
    return response;
  };

  /** The book's page, or undefined when Standard Ebooks has no such ebook (only, at most, a placeholder). */
  const bookPage = async (listingId: string, signal?: AbortSignal) => {
    if (!LISTING_ID.test(listingId)) return undefined;
    const response = await get(`${BASE}/ebooks/${listingId}`, signal);
    if (response.status === 404) return undefined;
    const page = parse(await response.text());
    const book = page.querySelector('article.ebook[typeof="schema:Book"]');
    if (!book || book.classList.contains("ebook-placeholder")) return undefined;
    return page;
  };

  const details = async (listingId: string, signal?: AbortSignal) => {
    const page = await bookPage(listingId, signal);
    if (!page) throw new ListingNotFoundError(SOURCE.id, listingId);
    return { page, details: readDetails(listingId, page) };
  };

  return {
    source: SOURCE,
    mediaTypes: MEDIA_TYPES,

    async search({ text, mediaTypes, contentRatings }: SearchQuery, signal) {
      if (mediaTypes && !mediaTypes.includes("Book")) return [];
      if (contentRatings && !contentRatings.includes("Safe")) return [];
      const query = text.trim();
      if (!query) return [];
      const url = new URL("/ebooks", BASE);
      url.searchParams.set("query", query);
      url.searchParams.set("per-page", "48");
      const response = await get(url.href, signal);
      if (!response.ok) throw new Error(`Standard Ebooks search answered ${response.status}`);
      return readSearchResults(parse(await response.text()));
    },

    async getListingDetails(listingId, signal) {
      return (await details(listingId, signal)).details;
    },

    async getReleases(listingId, { languages } = {}, signal) {
      const { page, details: book } = await details(listingId, signal);
      const release = readRelease(book, page);
      // Without a publication date there is no honest Release to offer.
      if (!release) return [];
      if (languages && !languages.some((l) => sameLanguage(l, release.language))) return [];
      return [release];
    },

    async getReleaseContent(releaseId, signal): Promise<ReleaseContent> {
      const page = await bookPage(releaseId, signal);
      if (!page) throw new ReleaseNotFoundError(SOURCE.id, releaseId);
      const href = page.querySelector('a.epub[property="schema:contentUrl"]')?.getAttribute("href");
      if (!href) throw new Error(`Standard Ebooks' page for ${releaseId} has no EPUB download link`);
      const downloadUrl = new URL(href, BASE).href;
      const response = await get(downloadUrl, signal);
      if (response.status === 404) {
        throw new Error(`Standard Ebooks answered 404 for ${releaseId}'s EPUB download ${downloadUrl}`);
      }
      if (response.headers.get("content-type")?.startsWith("application/epub+zip")) {
        await response.body?.cancel();
        return { kind: "text", format: "epub", url: downloadUrl };
      }
      const refresh = parse(await response.text())
        .querySelector('meta[http-equiv="refresh"]')
        ?.getAttribute("content");
      const target = refresh?.match(/url=(.+)$/i)?.[1]?.trim();
      if (!target) {
        throw new Error(`Standard Ebooks' download page for ${releaseId} gave no link to the EPUB file (${downloadUrl})`);
      }
      return { kind: "text", format: "epub", url: new URL(target, BASE).href };
    },

    // The EPUB (under /ebooks/) and the covers (under /images/) come through the
    // same throttled, plainly named fetch as the pages.
    fetchFile(url, signal) {
      if (!url.startsWith(`${BASE}/ebooks/`) && !url.startsWith(`${BASE}/images/`)) {
        throw new Error(`not a Standard Ebooks file URL: ${url}`);
      }
      return fetch(url, { headers: { "user-agent": USER_AGENT }, signal });
    },
  };
}

function readSearchResults(page: HTMLElement): Listing[] {
  return page.querySelectorAll('ol.ebooks-list > li[typeof="schema:Book"]').flatMap((item) => {
    if (isPlaceholder(item)) return [];
    const id = item.getAttribute("about")?.replace(/^\/ebooks\//, "");
    const title = item.querySelector('p > a[property="schema:url"] > [property="schema:name"]')?.text.trim();
    if (!id || !LISTING_ID.test(id) || !title) return [];
    const cover = item.querySelector('img[property="schema:image"]')?.getAttribute("src");
    return [
      {
        id,
        sourceId: SOURCE.id,
        title,
        mediaType: "Book",
        authors: item
          .querySelectorAll('[property="schema:author"] [property="schema:name"]')
          .map((name) => name.text.trim()),
        coverUrl: cover ? new URL(cover, BASE).href : undefined,
        contentRating: "Safe",
        // Standard Ebooks only publishes finished books.
        status: "Completed",
      },
    ];
  });
}

/** A search result for a book Standard Ebooks hasn't produced: it has a placeholder in place of a cover. */
function isPlaceholder(item: HTMLElement): boolean {
  return item.classList.contains("not-pd") || !!item.querySelector(".placeholder-cover");
}

function readDetails(listingId: string, page: HTMLElement): ListingDetails {
  const meta = (property: string) =>
    page.querySelector(`meta[property="${property}"]`)?.getAttribute("content")?.trim();
  const genres = page
    .querySelectorAll("ul.tags a")
    .map((tag) => GENRES[tag.text.trim()])
    .filter((genre): genre is Genre => !!genre);
  return {
    id: listingId,
    sourceId: SOURCE.id,
    title: page.querySelector('h1[property="schema:name"]')?.text.trim() ?? "",
    mediaType: "Book",
    authors: page
      .querySelectorAll('[property="schema:author"] > [property="schema:name"]')
      .map((name) => name.text.trim()),
    coverUrl: meta("schema:image"),
    contentRating: "Safe",
    alternateTitles: [],
    description: meta("schema:abstract"),
    genres: [...new Set(genres)],
    // Standard Ebooks only publishes finished books.
    status: "Completed",
  };
}

/** A book is one Text Chapter, released once, in its own language; undefined when the page gives no date. */
function readRelease(book: ListingDetails, page: HTMLElement): Release | undefined {
  const meta = (property: string) =>
    page.querySelector(`meta[property="${property}"]`)?.getAttribute("content")?.trim();
  const language = (meta("schema:inLanguage") ?? "en").split("-")[0]!.toLowerCase();
  const published = Date.parse(meta("schema:datePublished") ?? "");
  if (Number.isNaN(published)) return undefined;
  return {
    id: book.id,
    sourceId: SOURCE.id,
    listingId: book.id,
    chapter: { number: 1, title: book.title },
    language,
    publishedAt: new Date(published).toISOString(),
  };
}

function sameLanguage(requested: string, language: string): boolean {
  return requested.toLowerCase().split("-")[0] === language;
}
