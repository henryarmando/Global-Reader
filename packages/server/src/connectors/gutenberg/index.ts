// Project Gutenberg as a Source.
// Gutenberg asks automated tools not to crawl or search its website (robots.txt disallows
// /ebooks/search) and to use its machine-readable catalogue instead. So this Connector
// downloads the catalogue file and searches its own copy; per-book requests are only
// the book's RDF metadata (when a Listing is opened) under /cache/epub/, which is allowed.
import type { Genre, Listing, ListingDetails, Release, Source } from "@global-reader/domain";
import { gunzipSync } from "node:zlib";
import { ListingNotFoundError, ReleaseNotFoundError, type Connector, type SearchQuery } from "../connector";
import { normalizeName, searchWords } from "../../text/normalize";
import { throttledFetch, type Clock } from "../rate-limiter";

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
  /** The clock the rate limit runs on; tests pass one that doesn't wait. */
  clock?: Clock;
}

/** Gutenberg asks automated tools to wait 2 s between requests. */
const RATE_LIMIT = { requests: 1, perMs: 2000 };

/** A query as broad as "the" would match most of the catalogue's 78,000 books. */
const MAX_RESULTS = 100;
const CATALOGUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const SOURCE: Source = { id: "gutenberg", name: "Project Gutenberg", homepage: "https://www.gutenberg.org" };

/** One Text row of the catalogue CSV. */
interface Book {
  id: string;
  issued: string;
  title: string;
  /** The title before any subtitle ("Frankenstein" for "Frankenstein; or, The modern Prometheus"). */
  shortTitle: string;
  languages: string[];
  authors: string[];
  genres: Genre[];
  /** Normalized title and authors, the text a search matches. */
  searchText: string;
}

export function createGutenbergConnector(options: GutenbergOptions = {}): Connector {
  const fetchFn = throttledFetch(options.fetch ?? fetch, RATE_LIMIT, options.clock);
  // Loaded on first use and kept; Gutenberg rebuilds the file weekly, so reload after a week.
  let catalogue: Promise<Map<string, Book>> | undefined;
  let loadedAt = 0;

  const get = (url: string, signal?: AbortSignal) =>
    fetchFn(url, { headers: { "User-Agent": GUTENBERG_USER_AGENT }, signal });

  const loadCatalogue = (signal?: AbortSignal) => {
    if (Date.now() - loadedAt > CATALOGUE_MAX_AGE_MS) catalogue = undefined;
    catalogue ??= (async () => {
      loadedAt = Date.now();
      const response = await get(gutenbergUrls.catalogue, signal);
      if (!response.ok) throw new Error(`Project Gutenberg catalogue: HTTP ${response.status}`);
      const csv = gunzipSync(Buffer.from(await response.arrayBuffer())).toString("utf8");
      return parseCatalogue(csv);
    })();
    catalogue.catch(() => (catalogue = undefined));
    return catalogue;
  };

  const findBook = async (listingId: string, signal?: AbortSignal) => {
    const book = (await loadCatalogue(signal)).get(listingId);
    if (!book) throw new ListingNotFoundError(SOURCE.id, listingId);
    return book;
  };

  return {
    source: SOURCE,
    mediaTypes: ["Book"],

    async search({ text, mediaTypes, contentRatings }: SearchQuery, signal) {
      if (mediaTypes && !mediaTypes.includes("Book")) return [];
      if (contentRatings && !contentRatings.includes("Safe")) return [];
      const words = searchWords(text);
      if (words.length === 0) return [];
      const results: Listing[] = [];
      for (const book of (await loadCatalogue(signal)).values()) {
        if (words.every((w) => book.searchText.includes(w))) results.push(toListing(book));
        if (results.length === MAX_RESULTS) break;
      }
      return results;
    },

    async getListingDetails(listingId, signal) {
      const book = await findBook(listingId, signal);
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

    async getReleases(listingId, { languages } = {}, signal) {
      const book = await findBook(listingId, signal);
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

    async getReleaseContent(releaseId, signal) {
      const book = (await loadCatalogue(signal)).get(releaseId);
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

/** Parses the catalogue CSV (RFC 4180: quoted fields may hold commas, quotes and newlines). */
function parseCatalogue(csv: string): Map<string, Book> {
  const books = new Map<string, Book>();
  const [header, ...rows] = parseCsv(csv);
  const col = (name: string) => {
    const i = header!.indexOf(name);
    if (i < 0) throw new Error(`Project Gutenberg catalogue has no "${name}" column`);
    return i;
  };
  const [id, type, issued, title, language, authors, subjects, bookshelves] = [
    "Text#", "Type", "Issued", "Title", "Language", "Authors", "Subjects", "Bookshelves",
  ].map(col);
  for (const row of rows) {
    if (row[type!] !== "Text") continue;
    const book = {
      id: row[id!]!,
      issued: row[issued!]!,
      title: row[title!]!.split(/\s*\n\s*/).join(": "),
      shortTitle: row[title!]!.split(/[;:\n]/)[0]!.trim(),
      languages: split(row[language!]),
      authors: split(row[authors!]).flatMap(authorName),
      genres: genresOf(split(row[subjects!]), split(row[bookshelves!])),
    };
    books.set(book.id, { ...book, searchText: normalizeName([book.title, ...book.authors].join(" ")) });
  }
  return books;
}

/** Library of Congress subject headings (matched at the start) mapped onto Genres. */
const SUBJECT_GENRES: [prefix: string, genre: Genre][] = [
  ["science fiction", "Science Fiction"],
  ["fantasy fiction", "Fantasy"],
  ["horror tales", "Horror"],
  ["ghost stories", "Horror"],
  ["love stories", "Romance"],
  ["detective and mystery stories", "Mystery"],
  ["adventure stories", "Adventure"],
  ["sea stories", "Adventure"],
  ["historical fiction", "Historical"],
  ["humorous stories", "Comedy"],
  ["psychological fiction", "Psychological"],
  ["tragedies", "Tragedy"],
];

/** Gutenberg's own "Category: ..." bookshelves mapped onto Genres. */
const CATEGORY_GENRES: Record<string, Genre> = {
  "Category: Romance": "Romance",
  "Category: Crime, Thrillers and Mystery": "Mystery",
  "Category: Adventure": "Adventure",
  "Category: Historical Novels": "Historical",
  "Category: Humour": "Comedy",
  "Category: Poetry": "Poetry",
  "Category: Plays/Films/Dramas": "Drama",
  "Category: Mythology, Legends & Folklore": "Mythology",
};

function genresOf(subjects: string[], bookshelves: string[]): Genre[] {
  const genres = new Set<Genre>();
  for (const subject of subjects) {
    const heading = subject.toLowerCase();
    for (const [prefix, genre] of SUBJECT_GENRES) if (heading.startsWith(prefix)) genres.add(genre);
  }
  for (const shelf of bookshelves) {
    const genre = CATEGORY_GENRES[shelf];
    if (genre) genres.add(genre);
  }
  return [...genres];
}

/**
 * "Shelley, Mary Wollstonecraft, 1797-1851" -> "Mary Wollstonecraft Shelley".
 * Contributors with a role ("[Translator]", "[Illustrator]"...) are not authors and are left out.
 */
function authorName(entry: string): string[] {
  if (/\[[^\]]*\]\s*$/.test(entry)) return [];
  const parts = entry
    .split(",")
    .map((p) => p.replace(/\([^)]*\)/g, "").trim())
    .filter((p) => p && !/\d/.test(p));
  const [last, first, ...rest] = parts;
  return [[first, last, ...rest].filter(Boolean).join(" ")];
}

function split(field: string | undefined): string[] {
  return (field ?? "").split("; ").map((s) => s.trim()).filter(Boolean);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") row.push(field), (field = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field), rows.push(row), (row = []), (field = "");
    } else field += ch;
  }
  if (field !== "" || row.length > 0) row.push(field), rows.push(row);
  return rows;
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(Number(e[1] === "x" || e[1] === "X" ? `0${e.slice(1)}` : e.slice(1)));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()]!;
  });
}

