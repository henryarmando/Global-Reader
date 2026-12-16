// archive.org's public APIs, shared by the Connectors that read from Internet Archive.
// No key is needed. Search is advancedsearch.php (Lucene query, JSON out); an item's
// metadata and file list is /metadata/<id>; files are /download/<id>/<name>, which
// redirects to a storage node; /services/img/<id> is the item's thumbnail.
import { RateLimiter, systemClock, type Clock } from "../rate-limiter";

/** A generic, honest User-Agent: names the app, never the person running it. */
export const ARCHIVE_USER_AGENT = "GlobalReader/0.1 (personal reading app)";

const BASE = "https://archive.org";

/** Internet Archive publishes no rate limit; one request a second keeps us a light user. */
const RATE_LIMIT = { requests: 1, perMs: 1000 };

export const archiveUrls = {
  search(query: string, fields: readonly string[], rows: number): string {
    const params = new URLSearchParams({ q: query });
    for (const field of fields) params.append("fl[]", field);
    params.append("rows", String(rows));
    params.append("page", "1");
    params.append("output", "json");
    return `${BASE}/advancedsearch.php?${params}`;
  },
  metadata: (id: string) => `${BASE}/metadata/${encodeURIComponent(id)}`,
  download: (id: string, file: string) =>
    `${BASE}/download/${encodeURIComponent(id)}/${file.split("/").map(encodeURIComponent).join("/")}`,
  thumbnail: (id: string) => `${BASE}/services/img/${encodeURIComponent(id)}`,
};

/** One search hit: the fields asked for, each a string or a list of strings. */
export type ArchiveDoc = { identifier: string } & Record<string, string | string[] | undefined>;

export interface ArchiveFile {
  name: string;
  /** Internet Archive's own name for the kind of file, e.g. "Text PDF" or "Comic Book ZIP". */
  format: string;
  size?: string;
  /** Set on files only the uploader or staff may download. */
  private?: string | boolean;
}

export interface ArchiveItem {
  metadata: Record<string, string | string[] | undefined>;
  files: ArchiveFile[];
}

export interface ArchiveClientOptions {
  /** How to reach archive.org; tests pass a replay of saved responses. */
  fetch?: typeof fetch;
  /** The clock the rate limit runs on; tests pass one that doesn't wait. */
  clock?: Clock;
  /** The User-Agent to send; defaults to ARCHIVE_USER_AGENT. */
  userAgent?: string;
}

/**
 * One rate limit for archive.org across every Internet Archive Connector, so together they
 * stay at one request a second. A client given its own clock (tests) gets its own limiter.
 */
let sharedLimiter: RateLimiter | undefined;

export interface ArchiveClient {
  /** Runs an advancedsearch query and returns its hits, at most `rows` of them. */
  search(query: string, options: { fields: readonly string[]; rows: number }, signal?: AbortSignal): Promise<ArchiveDoc[]>;
  /** An item's metadata and files, or undefined when archive.org has no such item. */
  item(id: string, signal?: AbortSignal): Promise<ArchiveItem | undefined>;
  /** Downloads a file; only archive.org download and thumbnail URLs are fetched. */
  fetchFile(url: string, signal?: AbortSignal): Promise<Response>;
}

export function createArchiveClient(options: ArchiveClientOptions = {}): ArchiveClient {
  const fetchFn = options.fetch ?? fetch;
  const limiter = options.clock ? new RateLimiter(RATE_LIMIT, options.clock) : (sharedLimiter ??= new RateLimiter(RATE_LIMIT, systemClock));
  const userAgent = options.userAgent ?? ARCHIVE_USER_AGENT;
  const get = async (url: string, signal?: AbortSignal) => {
    await limiter.acquire();
    return fetchFn(url, { headers: { "User-Agent": userAgent }, signal });
  };

  return {
    async search(query, { fields, rows }, signal) {
      const response = await get(archiveUrls.search(query, fields, rows), signal);
      if (!response.ok) throw new Error(`Internet Archive search: HTTP ${response.status}`);
      const body = (await response.json()) as { response?: { docs?: ArchiveDoc[] } };
      return body.response?.docs ?? [];
    },

    async item(id, signal) {
      const response = await get(archiveUrls.metadata(id), signal);
      if (!response.ok) throw new Error(`Internet Archive metadata for ${id}: HTTP ${response.status}`);
      // An unknown identifier answers 200 with an empty object.
      const body = (await response.json()) as Partial<ArchiveItem>;
      if (!body.metadata) return undefined;
      return { metadata: body.metadata, files: body.files ?? [] };
    },

    fetchFile(url, signal) {
      if (!isArchiveFileUrl(url)) throw new Error(`not an Internet Archive file URL: ${url}`);
      return get(url, signal);
    },
  };
}

function isArchiveFileUrl(url: string): boolean {
  return url.startsWith(`${BASE}/download/`) || url.startsWith(`${BASE}/services/img/`);
}

/** A metadata field as a list: archive.org gives one value as a string and several as an array. */
export function values(field: string | string[] | undefined): string[] {
  if (field === undefined) return [];
  return (Array.isArray(field) ? field : [field]).map((v) => v.trim()).filter(Boolean);
}

/** A word as a Lucene phrase, so nothing in it is read as query syntax. */
export function lucenePhrase(word: string): string {
  return `"${word.replace(/["\\]/g, "\\$&")}"`;
}
