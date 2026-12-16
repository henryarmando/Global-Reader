// Open Library as a Source: public-domain Books read from Internet Archive's open scans.
// Open Library's "public" e-book flag is the first gate (search.json with ebook_access:public
// inside q). It is not enough on its own: a work's public edition may be Gutenberg's or
// Standard Ebooks' (those Sources have their own Connectors), and user uploads such as a 1993
// magazine are flagged public too. So a Release is only ever an archive.org scan linked to the
// work, outside the lending library, published early enough to be public domain in the US,
// read from an open (not private, not LCP/ACS-encrypted) EPUB, PDF or OCR text file.
// Findings and rules: docs/sources/open-library.md.
import type { Genre, ListingDetails, Source } from "@global-reader/domain";
import { DEFAULT_FILE_LIMITS } from "../../file-safety";
import { searchWords } from "../../text/normalize";
import {
  ListingNotFoundError,
  NoOpenFileError,
  ReleaseNotFoundError,
  searchListing,
  type Connector,
  type SearchQuery,
  type SourceReleaseContent,
} from "../connector";
import {
  archiveUrls,
  createArchiveClient,
  lucenePhrase,
  values,
  type ArchiveDoc,
  type ArchiveFile,
  type ArchiveItem,
} from "../internet-archive/client";
import { systemClock, throttledFetch, type Clock } from "../rate-limiter";

/** A generic, honest User-Agent: names the app, never the person running it. */
export const OPEN_LIBRARY_USER_AGENT = "GlobalReader/0.1 (personal reading app)";

/** Open Library's API terms ask apps to identify themselves; a contact is added only when the user sets one. */
export function openLibraryUserAgent(contact?: string): string {
  const clean = contact?.replace(/[\r\n()]/g, " ").trim();
  return clean ? `GlobalReader/0.1 (personal reading app; ${clean})` : OPEN_LIBRARY_USER_AGENT;
}

const SEARCH_FIELDS = "key,title,author_name,first_publish_year,cover_i,subject";
/** Works asked for per search; public e-books are few, so this is rarely reached. */
const SEARCH_LIMIT = 40;

export const openLibraryUrls = {
  search(text: string): string {
    const q = `${searchWords(text).join(" ")} ebook_access:public`;
    return `https://openlibrary.org/search.json?${new URLSearchParams({ q, fields: SEARCH_FIELDS, limit: String(SEARCH_LIMIT) })}`;
  },
  /** One work through search.json, so its Listing matches the one search gives. */
  searchWork(workId: string): string {
    const q = `key:"/works/${workId}" ebook_access:public`;
    return `https://openlibrary.org/search.json?${new URLSearchParams({ q, fields: SEARCH_FIELDS, limit: "1" })}`;
  },
  work: (workId: string) => `https://openlibrary.org/works/${workId}.json`,
  cover: (coverId: number) => `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`,
};

export interface OpenLibraryOptions {
  /** How to reach openlibrary.org and archive.org; tests pass a replay of saved responses. */
  fetch?: typeof fetch;
  /** The clock the rate limits run on; tests pass one that doesn't wait. */
  clock?: Clock;
  /** Today, which sets the public-domain cut-off year; tests pass the day the responses were recorded. */
  now?: () => Date;
  /** A way to contact the person running this server (GLOBAL_READER_CONTACT), added to the User-Agent. */
  contact?: string;
}

const SOURCE: Source = { id: "open-library", name: "Open Library", homepage: "https://openlibrary.org" };

/** Open Library allows unidentified apps one request a second. */
const RATE_LIMIT = { requests: 1, perMs: 1000 };

const WORK_ID = /^OL\d+W$/;
const SCAN_FIELDS = ["identifier", "openlibrary_work", "title", "date", "language", "possible-copyright-status"] as const;
/** Scans asked for per archive.org search; an answer this long may have been cut short. */
const SCAN_ROWS = 200;
/**
 * How long what a search found (each work's Open Library record and its archive.org scans)
 * is used again, so a Title page opened from the search asks for neither. Short: a work's
 * record or scans rarely change, but a new scan still shows up the same hour.
 */
const FOUND_KEEP_MS = 10 * 60_000;
/** Lending-library and Gutenberg-mirror collections: never a Release here. */
const EXCLUDED_COLLECTIONS = ["inlibrary", "printdisabled", "lendinglibrary", "gutenberg"];

interface SearchDoc {
  key: string;
  title?: string;
  author_name?: string[];
  first_publish_year?: number;
  cover_i?: number;
  subject?: string[];
}

export function createOpenLibraryConnector(options: OpenLibraryOptions = {}): Connector {
  const userAgent = openLibraryUserAgent(options.contact);
  const now = options.now ?? (() => new Date());
  const archive = createArchiveClient({ fetch: options.fetch, clock: options.clock, userAgent });
  const olFetch = throttledFetch(options.fetch ?? fetch, RATE_LIMIT, options.clock);
  // Covers by cover id are not rate-limited by Open Library, so they skip the one-a-second queue.
  const coverFetch = options.fetch ?? fetch;

  const getJson = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
    const response = await olFetch(url, { headers: { "User-Agent": userAgent }, signal });
    if (!response.ok) throw new Error(`Open Library: HTTP ${response.status} for ${url}`);
    return (await response.json()) as T;
  };

  /** Only US public-domain years: works published more than 95 years before this year's 1 January. */
  const cutoffYear = () => now().getUTCFullYear() - 96;

  /** Whether a scan (a search hit or an item's metadata) may be offered: public domain, not lent, linked to a work. */
  const isOpenScan = (fields: ArchiveDoc | ArchiveItem["metadata"]): boolean => {
    if (values(fields.openlibrary_work).length === 0) return false;
    if (values(fields["access-restricted-item"]).includes("true")) return false;
    if (values(fields.collection).some((c) => EXCLUDED_COLLECTIONS.includes(c))) return false;
    if (values(fields["possible-copyright-status"]).includes("NOT_IN_COPYRIGHT")) return true;
    const year = yearOf(fields.date);
    return year !== undefined && year <= cutoffYear();
  };

  // What searches and scan lookups found, kept a few minutes by work (see FOUND_KEEP_MS).
  const clock = options.clock ?? systemClock;
  const foundWorks = new Map<string, { at: number; doc: SearchDoc }>();
  const foundScans = new Map<string, { at: number; scans: ArchiveDoc[] }>();
  const recent = <T extends { at: number }>(kept: T | undefined): T | undefined =>
    kept && clock.now() - kept.at < FOUND_KEEP_MS ? kept : undefined;
  const forgetOld = (kept: Map<string, { at: number }>) => {
    for (const [id, entry] of kept) if (!recent(entry)) kept.delete(id);
  };
  const keepWork = (doc: SearchDoc) => {
    forgetOld(foundWorks);
    foundWorks.set(doc.key.replace(/^\/works\//, ""), { at: clock.now(), doc });
  };

  /**
   * archive.org's open scans of these works, by work, in one search. Kept for each work when
   * the answer is whole; `complete` is false when it may have been cut short.
   */
  const scansOf = async (workIds: string[], signal?: AbortSignal) => {
    const byWork = new Map<string, ArchiveDoc[]>();
    if (workIds.length === 0) return { byWork, complete: true };
    const query =
      `openlibrary_work:(${workIds.map(lucenePhrase).join(" OR ")}) AND mediatype:texts` +
      ` AND -access-restricted-item:true AND -collection:(${EXCLUDED_COLLECTIONS.join(" OR ")})`;
    const docs = await archive.search(query, { fields: SCAN_FIELDS, rows: SCAN_ROWS }, signal);
    for (const doc of docs.filter(isOpenScan)) {
      for (const work of values(doc.openlibrary_work)) {
        if (workIds.includes(work)) byWork.set(work, [...(byWork.get(work) ?? []), doc]);
      }
    }
    const complete = docs.length < SCAN_ROWS;
    if (complete) {
      forgetOld(foundScans);
      for (const work of workIds) foundScans.set(work, { at: clock.now(), scans: byWork.get(work) ?? [] });
    }
    return { byWork, complete };
  };

  // Releases asked for together (a Title's Open Library Listings, when its Chapter List opens)
  // share one archive.org search, rather than queueing one a second each.
  let together: { works: string[]; answer: Promise<Map<string, ArchiveDoc[]>> } | undefined;
  const scansTogether = (workId: string): Promise<ArchiveDoc[]> => {
    if (!together) {
      const works: string[] = [];
      const answer = Promise.resolve().then(async () => {
        together = undefined;
        const { byWork, complete } = await scansOf(works);
        if (complete || works.length === 1) return byWork;
        // Cut short: some work's scans may be missing, so each is asked for on its own.
        return new Map(await Promise.all(works.map(async (w) => [w, (await scansOf([w])).byWork.get(w) ?? []] as const)));
      });
      together = { works, answer };
    }
    if (!together.works.includes(workId)) together.works.push(workId);
    return together.answer.then((byWork) => byWork.get(workId) ?? []);
  };

  /**
   * The open file a scan is read from. Throws ReleaseNotFoundError when the scan may not be
   * offered, and NoOpenFileError when it may but none of its files may be read here.
   */
  const readableFileOf = async (id: string, signal?: AbortSignal) => {
    const item = await archive.item(id, signal);
    if (!item || !isOpenScan(item.metadata)) throw new ReleaseNotFoundError(SOURCE.id, id);
    const file = readableFile(id, item.files);
    if (!file) throw new NoOpenFileError(SOURCE.id, id);
    return { item, file };
  };

  const toListing = (doc: SearchDoc): ListingDetails => {
    const id = doc.key.replace(/^\/works\//, "");
    const title = displayTitle(doc.title ?? "");
    const short = title.split(/[;:]/)[0]!.trim();
    return {
      id,
      sourceId: SOURCE.id,
      title,
      alternateTitles: short && short !== title ? [short] : [],
      mediaType: "Book",
      authors: [...new Set((doc.author_name ?? []).flatMap(authorName))],
      ...(doc.cover_i ? { coverUrl: openLibraryUrls.cover(doc.cover_i) } : {}),
      contentRating: "Safe",
      status: "Completed",
      genres: genresOf(doc.subject ?? []),
    };
  };

  /** A public work old enough to be public domain, or undefined; one a search just found is not asked for again. */
  const findWork = async (workId: string, signal?: AbortSignal) => {
    if (!WORK_ID.test(workId)) return undefined;
    const found = recent(foundWorks.get(workId));
    if (found) return found.doc;
    const { docs = [] } = await getJson<{ docs?: SearchDoc[] }>(openLibraryUrls.searchWork(workId), signal);
    const doc = docs.find((d) => d.key === `/works/${workId}` && isOldEnough(d));
    if (doc) keepWork(doc);
    return doc;
  };

  const isOldEnough = (doc: SearchDoc) => doc.first_publish_year !== undefined && doc.first_publish_year <= cutoffYear();

  return {
    source: SOURCE,
    mediaTypes: ["Book"],

    async search({ text, mediaTypes, contentRatings }: SearchQuery, signal) {
      if (mediaTypes && !mediaTypes.includes("Book")) return [];
      if (contentRatings && !contentRatings.includes("Safe")) return [];
      if (searchWords(text).length === 0) return [];
      const { docs = [] } = await getJson<{ docs?: SearchDoc[] }>(openLibraryUrls.search(text), signal);
      const works = docs.filter((d) => d.key?.startsWith("/works/") && isOldEnough(d));
      const { byWork: scans } = await scansOf(works.map((d) => d.key.replace(/^\/works\//, "")), signal);
      // Kept, so opening one of these works asks neither site for what the search just told.
      for (const work of works) keepWork(work);
      return works.map(toListing).filter((l) => scans.has(l.id)).map(searchListing);
    },

    async getListingDetails(listingId, signal) {
      const doc = await findWork(listingId, signal);
      if (!doc) throw new ListingNotFoundError(SOURCE.id, listingId);
      const details = toListing(doc);
      const work = await getJson<{ description?: string | { value?: string } }>(openLibraryUrls.work(listingId), signal);
      const description = typeof work.description === "string" ? work.description : work.description?.value;
      if (description?.trim()) details.description = description.trim();
      return details;
    },

    async getReleases(listingId, { languages } = {}, signal) {
      if (!WORK_ID.test(listingId)) return [];
      // Built from the scan search alone: each scan's file is chosen and checked when it is opened (getReleaseContent).
      const scans = recent(foundScans.get(listingId))?.scans ?? (await scansTogether(listingId));
      return scans
        .filter((doc) => !languages || languages.includes(languageOf(values(doc.language)[0])))
        // A Release is dated by its year of publication; a scan with no year is left out.
        .filter((doc) => yearOf(doc.date) !== undefined)
        .map((doc) => ({
          id: doc.identifier,
          sourceId: SOURCE.id,
          listingId,
          // A whole book is Chapter 1, as on every Source, so the Chapter List shows one row for it.
          chapter: { number: 1, title: values(doc.title)[0] ?? doc.identifier },
          language: languageOf(values(doc.language)[0]),
          publishedAt: new Date(Date.UTC(yearOf(doc.date)!, 0, 1)).toISOString(),
        }));
    },

    async getReleaseContent(releaseId, signal): Promise<SourceReleaseContent> {
      const found = await readableFileOf(releaseId, signal);
      const url = archiveUrls.download(releaseId, found.file.name);
      return { kind: "text", format: found.file.kind, url };
    },

    fetchFile(url, signal) {
      if (url.startsWith("https://covers.openlibrary.org/b/id/")) {
        return coverFetch(url, { headers: { "User-Agent": userAgent }, signal });
      }
      return archive.fetchFile(url, signal);
    },
  };
}

type FileKind = "epub" | "pdf" | "text";

/**
 * The file a scan is read from, in order: Internet Archive's EPUB (made from the OCR), the PDF
 * of the page scans, the plain OCR text. Never a private file (a lent book's open files are
 * private), never a DRM-encrypted one (LCP, ACS), never one larger than the file safety gate takes.
 */
function readableFile(id: string, files: ArchiveFile[]): (ArchiveFile & { kind: FileKind }) | undefined {
  const open = files.filter(
    (f) =>
      (!f.private || f.private === "false") &&
      !/lcp|acs|encrypted/i.test(f.format) &&
      !(Number(f.size) > DEFAULT_FILE_LIMITS.maxFileBytes),
  );
  const named = (name: string, formats: string[]) => open.find((f) => f.name === name && formats.includes(f.format));
  const epub = named(`${id}.epub`, ["EPUB"]);
  if (epub) return { ...epub, kind: "epub" };
  const pdf = named(`${id}.pdf`, ["Text PDF", "Image Container PDF"]);
  if (pdf) return { ...pdf, kind: "pdf" };
  const text = named(`${id}_djvu.txt`, ["DjVuTXT"]);
  return text && { ...text, kind: "text" };
}

function yearOf(date: string | string[] | undefined): number | undefined {
  const match = /^\s*(\d{4})/.exec(values(date)[0] ?? "");
  return match ? Number(match[1]) : undefined;
}

/** archive.org's MARC language codes ("eng") as BCP 47; "und" when unknown. */
function languageOf(language: string | undefined): string {
  const code = (language ?? "").trim().toLowerCase();
  return LANGUAGES[code] ?? (/^[a-z]{2}$/.test(code) ? code : "und");
}

const LANGUAGES: Record<string, string> = {
  eng: "en", english: "en", fre: "fr", fra: "fr", french: "fr", ger: "de", deu: "de", german: "de",
  spa: "es", spanish: "es", ita: "it", italian: "it", por: "pt", dut: "nl", nld: "nl", lat: "la",
  rus: "ru", swe: "sv", dan: "da", nor: "no", fin: "fi", pol: "pl", gre: "el", ell: "el", grc: "grc",
  chi: "zh", zho: "zh", jpn: "ja", kor: "ko", ara: "ar", heb: "he", hun: "hu", cze: "cs", ces: "cs",
  tur: "tr", wel: "cy", cym: "cy", gle: "ga", san: "sa", hin: "hi",
};

/** A title Open Library has only in lower case ("dracula") in title case. */
function displayTitle(title: string): string {
  const trimmed = title.trim();
  return trimmed === trimmed.toLowerCase() ? trimmed.replace(/(^|\s)(\p{L})/gu, (_, s: string, c: string) => s + c.toUpperCase()) : trimmed;
}

/**
 * An author as a reader writes it, like the other Sources, so Listings combine: Open Library
 * mostly has "Bram Stoker" already; "Stoker, Bram" is turned round and "bram stoker" capitalised.
 */
function authorName(entry: string): string[] {
  const parts = entry.split(",").map((p) => p.replace(/\([^)]*\)/g, "").trim()).filter((p) => p && !/\d/.test(p));
  if (parts.length === 0) return [];
  const [last, first, ...rest] = parts;
  return [displayTitle(parts.length === 1 ? last! : [first, last, ...rest].join(" "))];
}

/** Open Library's free-form subjects mapped onto Genres (whole words, any case). */
const SUBJECT_GENRES: [pattern: RegExp, genre: Genre][] = [
  [/\bscience fiction\b/i, "Science Fiction"],
  [/\bfantasy\b/i, "Fantasy"],
  [/\bhorror\b|\bghost stories\b/i, "Horror"],
  [/\blove stories\b|\bromance\b/i, "Romance"],
  [/\bdetective and mystery\b|\bmystery\b/i, "Mystery"],
  [/\bthriller/i, "Thriller"],
  [/\badventure stories\b|\bsea stories\b/i, "Adventure"],
  [/\bhistorical fiction\b/i, "Historical"],
  [/\bhumorous\b|\bhumor\b/i, "Comedy"],
  [/\bpsychological fiction\b/i, "Psychological"],
  [/\bpoetry\b|\bpoems\b/i, "Poetry"],
  [/\bdrama\b|\bplays\b/i, "Drama"],
  [/\btragedies\b/i, "Tragedy"],
  [/\bshort stories\b/i, "Short Stories"],
  [/\bmythology\b|\bfolklore\b/i, "Mythology"],
  [/\bjuvenile fiction\b|\bchildren's stories\b/i, "Children's"],
  [/\bbiography\b|\bautobiograph/i, "Biography"],
  [/\bphilosophy\b/i, "Philosophical"],
  [/\bvoyages and travels\b|\bdescription and travel\b/i, "Travel"],
];

function genresOf(subjects: string[]): Genre[] {
  const genres = new Set<Genre>();
  for (const subject of subjects) for (const [pattern, genre] of SUBJECT_GENRES) if (pattern.test(subject)) genres.add(genre);
  return [...genres];
}
