// Project Gutenberg as a Source.
// Gutenberg asks automated tools not to crawl or search its website (robots.txt disallows
// /ebooks/search) and to use its machine-readable catalogue instead. So this Connector
// downloads the catalogue file and searches its own copy; per-book requests are only
// the book's RDF metadata (when a Listing is opened) under /cache/epub/, which is allowed.
// The catalogue file is kept in the data directory, so a restart reads it from disk; once it
// is a week old a new one is downloaded in the background while the kept one answers.
import type { Listing, ListingDetails, Release, Source } from "@global-reader/domain";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { ListingNotFoundError, ReleaseNotFoundError, type Connector, type SearchQuery } from "../connector";
import { searchWords } from "../../text/normalize";
import { systemClock, throttledFetch, type Clock } from "../rate-limiter";
import { readCatalogue, type Book, type Catalogue } from "./catalogue";

/** A generic, honest User-Agent: names the app, never the person running it. */
export const GUTENBERG_USER_AGENT = "GlobalReader/0.1 (personal reading app)";

const BASE = "https://www.gutenberg.org";

export const gutenbergUrls = {
  catalogue: `${BASE}/cache/epub/feeds/pg_catalog.csv.gz`,
  rdf: (id: string) => `${BASE}/cache/epub/${id}/pg${id}.rdf`,
  cover: (id: string) => `${BASE}/cache/epub/${id}/pg${id}.cover.medium.jpg`,
  epub: (id: string) => `${BASE}/cache/epub/${id}/pg${id}-images-3.epub`,
};

export interface GutenbergOptions {
  /** How to reach gutenberg.org; tests pass a replay of saved responses. */
  fetch?: typeof fetch;
  /** The clock the rate limit and the catalogue's age run on; tests pass one that doesn't wait. */
  clock?: Clock;
  /**
   * The server's data directory; the catalogue is kept in its gutenberg/ folder. Without one
   * the catalogue lives in memory only and is downloaded again after every start.
   */
  dataDir?: string;
}

/** Gutenberg asks automated tools to wait 2 s between requests. */
const RATE_LIMIT = { requests: 1, perMs: 2000 };

/** A query as broad as "the" would match most of the catalogue's 78,000 books. */
const MAX_RESULTS = 100;
const CATALOGUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** After a failed background download, the kept catalogue answers for this long before the next try. */
const CATALOGUE_RETRY_MS = 60 * 60 * 1000;

const SOURCE: Source = { id: "gutenberg", name: "Project Gutenberg", homepage: "https://www.gutenberg.org" };

export function createGutenbergConnector(options: GutenbergOptions = {}): Connector {
  const clock = options.clock ?? systemClock;
  const fetchFn = throttledFetch(options.fetch ?? fetch, RATE_LIMIT, clock);
  const store = options.dataDir ? catalogueStore(join(options.dataDir, "gutenberg")) : undefined;

  const get = (url: string, signal?: AbortSignal) =>
    fetchFn(url, { headers: { "User-Agent": GUTENBERG_USER_AGENT }, signal });

  // The catalogue in use and when it was downloaded; the first load and a background refresh.
  let current: { catalogue: Catalogue; downloadedAt: number } | undefined;
  let loading: Promise<Catalogue> | undefined;
  let refreshing: Promise<void> | undefined;
  let nextRefresh = 0;

  /**
   * Downloads the catalogue and reads it as it arrives, keeping a copy on disk when there is a
   * data directory. A copy that can't be saved (a data directory that can't be written to)
   * only means the next start downloads it again: the catalogue still answers from memory.
   */
  const download = async (): Promise<Catalogue> => {
    const downloadedAt = clock.now();
    // Not the caller's signal: one download serves every request waiting for it.
    const response = await get(gutenbergUrls.catalogue);
    if (!response.ok || !response.body) throw new Error(`Project Gutenberg catalogue: HTTP ${response.status}`);
    const fromWeb = (body: ReadableStream<Uint8Array>) => Readable.fromWeb(body as WebReadableStream<Uint8Array>);
    const [toRead, toKeep] = store ? response.body.tee() : [response.body];
    const kept = toKeep && store!.save(fromWeb(toKeep), downloadedAt).catch(() => undefined);
    const catalogue = await readCatalogue(fromWeb(toRead));
    await kept;
    current = { catalogue, downloadedAt };
    return catalogue;
  };

  /** Downloads a new catalogue in the background once the one in use is a week old. */
  const refreshIfOld = () => {
    const now = clock.now();
    if (!current || now - current.downloadedAt <= CATALOGUE_MAX_AGE_MS || refreshing || now < nextRefresh) return;
    refreshing = download()
      .then(() => undefined)
      .catch(() => void (nextRefresh = clock.now() + CATALOGUE_RETRY_MS))
      .finally(() => (refreshing = undefined));
  };

  const load = async (): Promise<Catalogue> => {
    const kept = await store?.kept();
    if (kept) {
      try {
        const catalogue = await store!.read();
        current = { catalogue, downloadedAt: kept.downloadedAt };
        refreshIfOld();
        return catalogue;
      } catch {
        // An unreadable copy (cut short, say) is replaced by a new download.
      }
    }
    return download();
  };

  const loadCatalogue = (): Promise<Catalogue> => {
    if (!current) {
      loading ??= load().finally(() => (loading = undefined));
      return loading;
    }
    refreshIfOld();
    return Promise.resolve(current.catalogue);
  };

  const findBook = async (listingId: string) => {
    const book = (await loadCatalogue()).get(listingId);
    if (!book) throw new ListingNotFoundError(SOURCE.id, listingId);
    return book;
  };

  return {
    source: SOURCE,
    mediaTypes: ["Book"],

    async search({ text, mediaTypes, contentRatings }: SearchQuery) {
      if (mediaTypes && !mediaTypes.includes("Book")) return [];
      if (contentRatings && !contentRatings.includes("Safe")) return [];
      const words = searchWords(text);
      if (words.length === 0) return [];
      return (await loadCatalogue()).search(words, MAX_RESULTS).map(toListing);
    },

    async getListingDetails(listingId, signal) {
      const book = await findBook(listingId);
      const details: ListingDetails = {
        ...toListing(book),
        alternateTitles: alternateTitles(book),
        genres: book.genres,
        status: "Completed",
      };
      // The book's RDF record (one request, when the Listing is opened) has its summary and
      // says whether it has a cover. Without it, the Listing keeps what the catalogue gave.
      const response = await get(gutenbergUrls.rdf(book.id), signal);
      if (response.ok) {
        const rdf = await response.text();
        const summary = /<pgterms:marc520>([\s\S]*?)<\/pgterms:marc520>/.exec(rdf)?.[1];
        if (summary) details.description = decodeXml(summary.trim());
        if (!rdf.includes(`"${gutenbergUrls.cover(book.id)}"`)) delete details.coverUrl;
      }
      return details;
    },

    async getReleases(listingId, { languages } = {}) {
      const book = await findBook(listingId);
      const language = languages ? book.languages.find((l) => languages.includes(l)) : book.languages[0];
      if (!language) return [];
      const release: Release = {
        id: book.id,
        sourceId: SOURCE.id,
        listingId: book.id,
        // A whole book is Chapter 1, as on every Source, so the Chapter List shows one row for it.
        chapter: { number: 1, title: book.title },
        language,
        publishedAt: new Date(book.issued).toISOString(),
      };
      return [release];
    },

    async getReleaseContent(releaseId) {
      const book = (await loadCatalogue()).get(releaseId);
      if (!book) throw new ReleaseNotFoundError(SOURCE.id, releaseId);
      // The EPUB 3 with images, which Gutenberg makes for every book; fetched directly from
      // /cache/epub/ to skip the /ebooks/{id}.epub3.images redirect.
      return { kind: "text", format: "epub", url: gutenbergUrls.epub(book.id) };
    },
  };
}

// Gutenberg generates a cover for every book, so search results link it without a request per
// result; getListingDetails drops it if the book's RDF record lists no cover.
function toListing(book: Book): Listing {
  return {
    id: book.id,
    sourceId: SOURCE.id,
    title: book.title,
    alternateTitles: alternateTitles(book),
    mediaType: "Book",
    authors: book.authors,
    coverUrl: gutenbergUrls.cover(book.id),
    contentRating: "Safe",
    status: "Completed",
    languages: book.languages,
  };
}

/** The title without its subtitle, so "Frankenstein; or, ..." can match another Source's "Frankenstein". */
function alternateTitles(book: Book): string[] {
  return book.shortTitle && book.shortTitle !== book.title ? [book.shortTitle] : [];
}

/** The catalogue file in the data directory, and when it was downloaded. */
function catalogueStore(dir: string) {
  const file = join(dir, "pg_catalog.csv.gz");
  const meta = join(dir, "pg_catalog.json");
  return {
    /** When the kept copy was downloaded, if there is one. */
    async kept(): Promise<{ downloadedAt: number } | undefined> {
      try {
        const { downloadedAt } = JSON.parse(await readFile(meta, "utf8")) as { downloadedAt: unknown };
        return typeof downloadedAt === "number" ? { downloadedAt } : undefined;
      } catch {
        return undefined;
      }
    },
    read: () => readCatalogue(createReadStream(file)),
    /** Writes the download next to the kept copy, then swaps it in, so a cut-off download never replaces it. */
    async save(body: Readable, downloadedAt: number): Promise<void> {
      await mkdir(dir, { recursive: true });
      await pipeline(body, createWriteStream(`${file}.download`));
      await rename(`${file}.download`, file);
      await writeFile(meta, JSON.stringify({ downloadedAt }));
    },
  };
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(Number(e[1] === "x" || e[1] === "X" ? `0${e.slice(1)}` : e.slice(1)));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()]!;
  });
}

