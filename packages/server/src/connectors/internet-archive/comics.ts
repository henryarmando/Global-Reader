// Public-domain comics from Internet Archive, from a reviewed allowlist only.
// archive.org's open "comics" collection holds pirated and mislabelled uploads, and its
// licence and date fields are whatever the uploader typed, so no collection-wide search is
// ever made: every query is restricted to the identifiers in comics-allowlist.json, and
// anything else archive.org might answer with is dropped. Review rule:
// docs/sources/internet-archive.md.
import type { Genre, Listing, ListingDetails, Release, Source } from "@global-reader/domain";
import {
  ListingNotFoundError,
  ReleaseNotFoundError,
  type ArchiveChapterContent,
  type Connector,
  type SearchQuery,
  type SourceReleaseContent,
} from "../connector";
import type { Clock } from "../rate-limiter";
import { searchWords } from "../../text/normalize";
import allowlistData from "./comics-allowlist.json" with { type: "json" };
import {
  archiveUrls,
  createArchiveClient,
  lucenePhrase,
  values,
  type ArchiveDoc,
  type ArchiveFile,
  type ArchiveItem,
} from "./client";

export interface ComicsAllowlist {
  items: {
    id: string;
    title: string;
    year: number;
    publisher: string;
    library: string;
    reason: string;
    /** Only when the item's content is not Safe. */
    contentRating?: Listing["contentRating"];
  }[];
}

export const comicsAllowlist: ComicsAllowlist = allowlistData as ComicsAllowlist;

export interface InternetArchiveComicsOptions {
  /** How to reach archive.org; tests pass a replay of saved responses. */
  fetch?: typeof fetch;
  /** The clock the rate limit runs on; tests pass one that doesn't wait. */
  clock?: Clock;
  /** The reviewed items; defaults to comics-allowlist.json. */
  allowlist?: ComicsAllowlist;
}

const SOURCE: Source = {
  id: "internet-archive-comics",
  name: "Internet Archive (public-domain comics)",
  homepage: "https://archive.org",
};

const SEARCH_FIELDS = ["identifier", "title", "creator", "date", "language"] as const;

/** The advancedsearch query for a search, restricted to the allowlist; undefined when there is nothing to search for. */
function comicsSearchQuery(text: string, allowlist: ComicsAllowlist): string | undefined {
  const words = searchWords(text);
  if (words.length === 0 || allowlist.items.length === 0) return undefined;
  const ids = allowlist.items.map((item) => lucenePhrase(item.id)).join(" OR ");
  return `identifier:(${ids}) AND (${words.map(lucenePhrase).join(" AND ")})`;
}

/** The advancedsearch URL the Connector asks for a search (record.ts saves these). */
export function comicsSearchUrl(text: string, allowlist: ComicsAllowlist = comicsAllowlist): string | undefined {
  const query = comicsSearchQuery(text, allowlist);
  return query && archiveUrls.search(query, SEARCH_FIELDS, allowlist.items.length);
}

export function createInternetArchiveComicsConnector(options: InternetArchiveComicsOptions = {}): Connector {
  const allowlist = options.allowlist ?? comicsAllowlist;
  const allowed = new Map(allowlist.items.map((item) => [item.id, item]));
  const client = createArchiveClient(options);

  /** The item's metadata, only for an allowlisted id; anything else is "not found" without asking archive.org. */
  const findItem = async (id: string, signal?: AbortSignal) => {
    const entry = allowed.get(id);
    const item = entry && (await client.item(id, signal));
    return entry && item ? { entry, item } : undefined;
  };

  const toListing = (id: string, fields: ArchiveDoc | ArchiveItem["metadata"]): Listing => ({
    id,
    sourceId: SOURCE.id,
    title: values(fields.title)[0] ?? allowed.get(id)!.title,
    alternateTitles: [],
    mediaType: "Comic",
    authors: values(fields.creator).flatMap(authorName),
    coverUrl: archiveUrls.thumbnail(id),
    contentRating: allowed.get(id)!.contentRating ?? "Safe",
    status: "Completed",
  });

  return {
    source: SOURCE,
    mediaTypes: ["Comic"],

    async search({ text, mediaTypes, contentRatings }: SearchQuery, signal) {
      if (mediaTypes && !mediaTypes.includes("Comic")) return [];
      const query = comicsSearchQuery(text, allowlist);
      if (!query) return [];
      const docs = await client.search(query, { fields: SEARCH_FIELDS, rows: allowlist.items.length }, signal);
      return docs
        .filter((doc) => allowed.has(doc.identifier))
        .map((doc) => toListing(doc.identifier, doc))
        .filter((listing) => !contentRatings || contentRatings.includes(listing.contentRating));
    },

    async getListingDetails(listingId, signal) {
      const found = await findItem(listingId, signal);
      if (!found) throw new ListingNotFoundError(SOURCE.id, listingId);
      const { entry, item } = found;
      const details: ListingDetails = {
        ...toListing(listingId, item.metadata),
        alternateTitles: [],
        genres: genresOf(values(item.metadata.subject)),
        status: "Completed",
        description: [values(item.metadata.description).join("\n\n"), `Published by ${entry.publisher}, ${entry.year}.`]
          .filter(Boolean)
          .join("\n\n"),
      };
      return details;
    },

    async getReleases(listingId, { languages } = {}, signal) {
      const found = await findItem(listingId, signal);
      if (!found) return [];
      const { entry, item } = found;
      const language = languageOf(values(item.metadata.language)[0]);
      if (languages && !languages.includes(language)) return [];
      if (!readableFile(item.files)) return [];
      const release: Release = {
        id: listingId,
        sourceId: SOURCE.id,
        listingId,
        // One item is one whole book of strips: Chapter 1, like a whole Book on any Source.
        chapter: { number: 1, title: values(item.metadata.title)[0] ?? entry.title },
        language,
        publishedAt: new Date(Date.UTC(entry.year, 0, 1)).toISOString(),
      };
      return [release];
    },

    async getReleaseContent(releaseId, signal): Promise<SourceReleaseContent> {
      const found = await findItem(releaseId, signal);
      const file = found && readableFile(found.item.files);
      if (!file) throw new ReleaseNotFoundError(SOURCE.id, releaseId);
      const url = archiveUrls.download(releaseId, file.name);
      if (file.format === CBZ) return { kind: "archive", format: "cbz", url } satisfies ArchiveChapterContent;
      return { kind: "text", format: "pdf", url };
    },

    fetchFile: (url, signal) => client.fetchFile(url, signal),
  };
}

const CBZ = "Comic Book ZIP";
const PDF_FORMATS = ["Text PDF", "Image Container PDF"];

/**
 * The file a Release is read from: the uploaded CBZ when there is one (the original page
 * scans), otherwise the PDF Internet Archive makes from the scans. Private files are skipped.
 * archive.org's per-page images (/download/<id>/page/n<k>.jpg) are not used: the page count
 * isn't in every item's metadata, and the pages are converted on the fly from JPEG 2000.
 */
function readableFile(files: ArchiveFile[]): ArchiveFile | undefined {
  const open = files.filter((f) => !f.private || f.private === "false");
  return open.find((f) => f.format === CBZ) ?? open.find((f) => PDF_FORMATS.includes(f.format));
}

/** archive.org's MARC language codes ("eng") or names ("English") as BCP 47. */
function languageOf(language: string | undefined): string {
  const code = (language ?? "").toLowerCase();
  return LANGUAGES[code] ?? (/^[a-z]{2}$/.test(code) ? code : "en");
}

const LANGUAGES: Record<string, string> = {
  eng: "en",
  english: "en",
  fre: "fr",
  fra: "fr",
  french: "fr",
  ger: "de",
  deu: "de",
  german: "de",
  spa: "es",
  spanish: "es",
  ita: "it",
  italian: "it",
};

/** Library of Congress subject headings (matched anywhere) mapped onto Genres. */
const SUBJECT_GENRES: [pattern: RegExp, genre: Genre][] = [
  [/wit and humor|humor/i, "Comedy"],
  [/history/i, "Historical"],
  [/juvenile/i, "Children's"],
];

function genresOf(subjects: string[]): Genre[] {
  const genres = new Set<Genre>();
  for (const subject of subjects) for (const [pattern, genre] of SUBJECT_GENRES) if (pattern.test(subject)) genres.add(genre);
  return [...genres];
}

const ROLES = /^(author|illustrator|artist|joint author|editor|creator)\.?$/i;

/**
 * A library catalogue name as a reader writes it: "De Beck, Billy, 1890-1942, author, illustrator"
 * -> "Billy De Beck"; "Crosby, Percy L. (Percy Leo), 1891-1964" -> "Percy L. Crosby".
 */
function authorName(entry: string): string[] {
  const parts = entry
    .split(",")
    .map((p) => p.replace(/\([^)]*\)/g, "").trim())
    .filter((p) => p && !/\d/.test(p) && !ROLES.test(p));
  if (parts.length === 0) return [];
  if (!entry.includes(",")) return [parts[0]!];
  const [last, first, ...rest] = parts;
  return [[first, last, ...rest].filter(Boolean).join(" ")];
}
