// Wikisource as a Source: public-domain Books transcribed and proofread by volunteers.
//
//   - search:  the MediaWiki API's full-text search as a generator, which answers with
//              the works found (their {{header}}, categories and quality badges), then
//              one query for the Index pages (scans) they are transcluded from: two requests.
//   - content: ws-export (ws-export.wmcloud.org), Wikisource's own export tool, makes
//              an EPUB 3 of the whole work. A Book is one Text Chapter: Chapter 1.
//
// Only complete works are Listings (see `isComplete`): a chapter is a subpage
// ("Dracula/Chapter 1") and is never listed, nor is a work that is unproofread,
// marked incomplete, or transcluded only in part from its scan.
//
// Wikimedia's API answers 429 readily on shared addresses, so every request goes
// through one rate limiter (at most 1 a second), answers are kept for a while, and
// a 429 pauses the limiter for its Retry-After; when that is too long to wait for,
// the Source is reported unavailable (WikisourceUnavailableError).
// Findings and rules: docs/sources/wikisource.md.
import type { Genre, Listing, ListingDetails, Release, ReleaseContent, Source } from "@global-reader/domain";
import {
  ListingNotFoundError,
  ReleaseNotFoundError,
  searchListing,
  type Connector,
  type SearchQuery,
} from "../connector";
import { RateLimiter, systemClock, type Clock } from "../rate-limiter";
import { EDITIONS, type Edition } from "./editions";
import { wikisourceUrls, wikisourceUserAgent } from "./urls";

export { WIKISOURCE_USER_AGENT, wikisourceUrls, wikisourceUserAgent } from "./urls";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface WikisourceOptions {
  /** How to reach Wikisource and ws-export; tests pass a replay of saved responses. */
  fetch?: Fetch;
  /** The clock the rate limit and caches run on; tests pass one that doesn't wait. */
  clock?: Clock;
  /** A way to contact the person running this server (GLOBAL_READER_CONTACT), added to the User-Agent. */
  contact?: string;
  /** Which language editions to search, e.g. ["en"]. Defaults to English. */
  languages?: string[];
}

/** Thrown when Wikisource is rate limiting us for longer than is worth waiting: the Source is unavailable. */
export class WikisourceUnavailableError extends Error {
  /** Fastify answers with this status if the error reaches a route. */
  readonly statusCode = 503;
  constructor(reason: string) {
    super(`Wikisource is unavailable just now: ${reason}`);
    this.name = "WikisourceUnavailableError";
  }
}

const SOURCE: Source = { id: "wikisource", name: "Wikisource", homepage: "https://wikisource.org" };

/** One request a second across the API and ws-export. */
const RATE_LIMIT = { requests: 1, perMs: 1000 };
/** A 429 is retried this many times, if its Retry-After (or the backoff) is short enough. */
const MAX_RETRIES = 2;
const MAX_RETRY_WAIT_MS = 10_000;
const BACKOFF_MS = 2_000;
/** API answers and EPUBs are kept this long, so browsing back and forth costs no requests. */
const CACHE_MS = 10 * 60 * 1000;
const MAX_CACHED_ANSWERS = 200;
const MAX_CACHED_EPUBS = 3;
const MAX_EPUB_BYTES = 100 * 1024 * 1024;

/** Wikidata's sitelink badges for a text's proofreading status. */
const VALIDATED_BADGE = "wikibase-badge-Q20748093";
const PROOFREAD_BADGE = "wikibase-badge-Q20748092";

/** One page of the API's answer to a works query. */
interface WikiPage {
  title: string;
  missing?: boolean;
  invalid?: boolean;
  categories?: { title: string }[];
  pageprops?: Record<string, string>;
  revisions?: { timestamp?: string; slots?: { main?: { content?: string } } }[];
}

/** The API's note that it answered for a title under another name (normalized, or a redirect's target). */
interface Renamed {
  from: string;
  to: string;
}

/** Pages about works, and the page title an answer used for a title asked for when it differs (normalized or redirected). */
interface WorksAnswer {
  pages: WikiPage[];
  renames: Map<string, string>;
}

/** A complete work, ready to be a Listing. */
interface Work {
  details: ListingDetails;
  lang: string;
  /** The year it was published, from its header or a "1901 works" category. */
  year?: number;
  /** When its page was last edited, the Release date when the year is unknown. */
  revised?: string;
}

export function createWikisourceConnector(options: WikisourceOptions = {}): Connector {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const clock = options.clock ?? systemClock;
  const limiter = new RateLimiter(RATE_LIMIT, clock);
  const userAgent = wikisourceUserAgent(options.contact);
  const editions = (options.languages ?? ["en"]).flatMap((lang) => EDITIONS[lang] ?? []);

  const answers = new Map<string, { at: number; value: Promise<unknown> }>();
  const epubs = new Map<string, { at: number; bytes: Uint8Array<ArrayBuffer> }>();

  /** One request through the rate limiter; a 429 pauses the limiter and is retried while the wait is short. */
  const request = async (url: string, signal?: AbortSignal): Promise<Response> => {
    for (let attempt = 0; ; attempt++) {
      await limiter.acquire();
      signal?.throwIfAborted();
      const response = await fetchFn(url, { headers: { "user-agent": userAgent }, signal });
      if (response.status !== 429) return response;
      await response.body?.cancel();
      const retryAfter = Number(response.headers.get("retry-after")) * 1000;
      const wait = Math.max(Number.isFinite(retryAfter) ? retryAfter : 0, BACKOFF_MS * 2 ** attempt);
      limiter.pauseUntil(clock.now() + wait);
      if (attempt >= MAX_RETRIES || wait > MAX_RETRY_WAIT_MS) {
        throw new WikisourceUnavailableError(`too many requests (try again in ${Math.ceil(wait / 1000)} s)`);
      }
    }
  };

  /** An API answer, kept for a while; failures are not kept. */
  const apiJson = (url: string, signal?: AbortSignal): Promise<unknown> => {
    const now = clock.now();
    const kept = answers.get(url);
    if (kept && now - kept.at < CACHE_MS) return kept.value;
    const value = (async () => {
      const response = await request(url, signal);
      if (!response.ok) {
        await response.body?.cancel();
        throw new WikisourceUnavailableError(`the API answered ${response.status}`);
      }
      const json = (await response.json()) as { error?: { code?: string; info?: string } };
      if (json.error) throw new WikisourceUnavailableError(`the API said ${json.error.code}: ${json.error.info}`);
      return json;
    })();
    answers.set(url, { at: now, value });
    value.catch(() => answers.delete(url));
    if (answers.size > MAX_CACHED_ANSWERS) answers.delete(answers.keys().next().value!);
    return value;
  };

  /** The works query's answer for these titles: their pages, and the names it answered under. */
  const worksAnswer = async (edition: Edition, titles: string[], signal?: AbortSignal): Promise<WorksAnswer> => {
    const answer = (await apiJson(wikisourceUrls.works(edition.lang, titles), signal)) as {
      query?: { pages?: WikiPage[]; redirects?: Renamed[]; normalized?: Renamed[] };
    };
    return {
      pages: answer.query?.pages ?? [],
      renames: new Map(titles.map((title) => [title, renamed(renamed(title, answer.query?.normalized), answer.query?.redirects)])),
    };
  };

  /**
   * The complete works among these pages of one edition, in the order of `titles`.
   * `renames` gives the page title the answer used for an asked title, when it differs.
   */
  const completeWorks = async (
    edition: Edition,
    titles: string[],
    answer: WorksAnswer,
    signal?: AbortSignal,
  ): Promise<Work[]> => {
    const pages = answer.pages.filter((p) => !p.missing && !p.invalid);
    const indexesOf = new Map(pages.map((page) => [page.title, indexNames(content(page))]));
    const indexTitles = [...new Set([...indexesOf.values()].flat())].map((name) => `Index:${name}`);
    const indexCategories = new Map<string, string[]>();
    if (indexTitles.length > 0) {
      const indexes = (await apiJson(wikisourceUrls.indexes(edition.lang, indexTitles.slice(0, 50)), signal)) as {
        query?: { pages?: WikiPage[]; normalized?: { from: string; to: string }[] };
      };
      const categoriesOf = new Map((indexes.query?.pages ?? []).map((page) => [page.title, categoryNames(page)]));
      for (const title of indexTitles) {
        const normalized = indexes.query?.normalized?.find((n) => n.from === title)?.to ?? title;
        const categories = categoriesOf.get(normalized);
        if (categories) indexCategories.set(title, categories);
      }
    }
    const byTitle = new Map(pages.map((p) => [p.title, p]));
    const works: Work[] = [];
    for (const asked of titles) {
      const page = byTitle.get(answer.renames.get(asked) ?? asked);
      if (!page || works.some((w) => w.details.id === listingId(edition, page.title))) continue;
      const indexes = indexesOf.get(page.title)!.map((name) => indexCategories.get(`Index:${name}`));
      if (!isComplete(edition, page, indexes)) continue;
      works.push(toWork(edition, page));
    }
    return works;
  };

  /**
   * One search of an edition: a generator search answers with the hits' wikitext, categories and
   * badges, so only their Index pages are asked for after it. A work whose wikitext the search
   * answer left out (the API cuts long answers short) is asked for with a works query, so the
   * completeness rule always sees its scans.
   */
  const searchEdition = async (edition: Edition, query: string, signal?: AbortSignal): Promise<Work[]> => {
    const answer = (await apiJson(wikisourceUrls.search(edition.lang, query), signal)) as {
      query?: { pages?: (WikiPage & { index?: number })[] };
    };
    // Subpages are chapters of a work, not works.
    const roots = (answer.query?.pages ?? []).filter((page) => !isSubpage(page.title));
    // The pages come in no particular order; each hit's `index` is its rank in the search.
    const ranked = roots.toSorted((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity));
    const withContent = roots.filter((page) => page.revisions?.[0]?.slots?.main?.content !== undefined);
    const withoutContent = ranked.filter((page) => !withContent.includes(page)).map((page) => page.title);
    const asked = withoutContent.length > 0 ? await worksAnswer(edition, withoutContent, signal) : undefined;
    const found = { pages: [...withContent, ...(asked?.pages ?? [])], renames: asked?.renames ?? new Map<string, string>() };
    return completeWorks(edition, ranked.map((page) => page.title), found, signal);
  };

  const findWork = async (id: string, signal?: AbortSignal): Promise<Work | undefined> => {
    const parsed = parseId(id);
    const edition = parsed && editions.find((e) => e.lang === parsed.lang);
    if (!parsed || !edition || isSubpage(parsed.title)) return undefined;
    return (await completeWorks(edition, [parsed.title], await worksAnswer(edition, [parsed.title], signal), signal))[0];
  };

  /** ws-export's EPUB of a work, kept for a while; undefined when ws-export has no such page. */
  const epub = async (url: string, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer> | undefined> => {
    const kept = epubs.get(url);
    if (kept && clock.now() - kept.at < CACHE_MS) return kept.bytes;
    const response = await request(url, signal);
    // A page ws-export can't find comes back as its form page, an HTML 404.
    const type = response.headers.get("content-type") ?? "";
    if (response.status === 404 || (response.ok && type.startsWith("text/html"))) {
      await response.body?.cancel();
      return undefined;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new WikisourceUnavailableError(`ws-export answered ${response.status}`);
    }
    if (Number(response.headers.get("content-length")) > MAX_EPUB_BYTES) {
      await response.body?.cancel();
      throw new Error(`ws-export's EPUB is larger than ${MAX_EPUB_BYTES} bytes`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    epubs.set(url, { at: clock.now(), bytes });
    if (epubs.size > MAX_CACHED_EPUBS) epubs.delete(epubs.keys().next().value!);
    return bytes;
  };

  return {
    source: SOURCE,
    mediaTypes: ["Book"],

    async search({ text, mediaTypes, contentRatings }: SearchQuery, signal) {
      if (mediaTypes && !mediaTypes.includes("Book")) return [];
      if (contentRatings && !contentRatings.includes("Safe")) return [];
      const query = text.trim();
      if (!query) return [];
      const listings: Listing[] = [];
      for (const edition of editions) {
        const works = await searchEdition(edition, query, signal);
        listings.push(...works.map((work) => searchListing(work.details)));
      }
      return listings;
    },

    async getListingDetails(id, signal) {
      const work = await findWork(id, signal);
      if (!work) throw new ListingNotFoundError(SOURCE.id, id);
      return work.details;
    },

    async getReleases(id, { languages } = {}, signal) {
      const work = await findWork(id, signal);
      if (!work) throw new ListingNotFoundError(SOURCE.id, id);
      if (languages && !languages.some((l) => l.toLowerCase().split("-")[0] === work.lang)) return [];
      const publishedAt = work.year !== undefined
        ? new Date(Date.UTC(work.year, 0, 1)).toISOString()
        : new Date(work.revised ?? 0).toISOString();
      const release: Release = {
        id: work.details.id,
        sourceId: SOURCE.id,
        listingId: work.details.id,
        // A whole book is Chapter 1, as on every Source, so the Chapter List shows one row for it.
        chapter: { number: 1, title: work.details.title },
        language: work.lang,
        publishedAt,
      };
      return [release];
    },

    async getReleaseContent(id, signal): Promise<ReleaseContent> {
      const parsed = parseId(id);
      if (!parsed || !editions.some((e) => e.lang === parsed.lang) || isSubpage(parsed.title)) {
        throw new ReleaseNotFoundError(SOURCE.id, id);
      }
      // Asks ws-export now, so a work it can't export is "no such Release", and keeps the file for fetchFile.
      const url = wikisourceUrls.epub(parsed.lang, parsed.title);
      if (!(await epub(url, signal))) throw new ReleaseNotFoundError(SOURCE.id, id);
      return { kind: "text", format: "epub", url };
    },

    async fetchFile(url, signal) {
      const bytes = await epub(url, signal);
      if (!bytes) return new Response("Not Found", { status: 404 });
      return new Response(bytes, { headers: { "content-type": "application/epub+zip" } });
    },
  };
}

/** A Listing id is the edition's language and the work's page title: "en:The Yellow Wall Paper". */
function listingId(edition: Edition, title: string): string {
  return `${edition.lang}:${title}`;
}

function parseId(id: string): { lang: string; title: string } | undefined {
  const match = /^([a-z][a-z-]*):(.+)$/.exec(id);
  return match ? { lang: match[1]!, title: match[2]! } : undefined;
}

/** The title the API answered under for one asked for, after its normalizations or redirects. */
function renamed(title: string, renames: Renamed[] = []): string {
  return renames.find((r) => r.from === title)?.to ?? title;
}

function isSubpage(title: string): boolean {
  return title.includes("/");
}

function content(page: WikiPage): string {
  return page.revisions?.[0]?.slots?.main?.content ?? "";
}

function categoryNames(page: WikiPage): string[] {
  return (page.categories ?? []).map((c) => c.title.replace(/^[^:]+:/, ""));
}

/** The Index pages (scans) a work's text is transcluded from: <pages index="Dracula.djvu" .../>. */
function indexNames(wikitext: string): string[] {
  const names = [...wikitext.matchAll(/<pages\b[^>]*\bindex\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s/>]+))/gi)].map(
    (m) => (m[1] ?? m[2] ?? m[3]!).replace(/_/g, " ").trim(),
  );
  return [...new Set(names)];
}

/**
 * A work is complete when it is a root page (not a chapter), not marked incomplete or a
 * disambiguation/versions page, and either
 *   - it is transcluded from scans and every Index is fully transcluded and proofread or validated, or
 *   - it has no scans and its badge or category says it is proofread or validated.
 * `indexes` holds each Index's categories, undefined for one the API didn't answer for.
 */
function isComplete(edition: Edition, page: WikiPage, indexes: (string[] | undefined)[]): boolean {
  if (isSubpage(page.title)) return false;
  const categories = categoryNames(page);
  if (categories.some((c) => edition.excludedCategories.includes(c))) return false;
  if (indexes.length > 0) {
    return indexes.every(
      (cats) =>
        !!cats &&
        cats.includes(edition.fullyTranscludedCategory) &&
        cats.some((c) => edition.proofreadIndexCategories.includes(c)),
    );
  }
  const props = page.pageprops ?? {};
  return (
    VALIDATED_BADGE in props ||
    PROOFREAD_BADGE in props ||
    categories.some((c) => edition.proofreadCategories.includes(c))
  );
}

function toWork(edition: Edition, page: WikiPage): Work {
  const wikitext = content(page);
  const header = edition.readHeader(wikitext);
  const categories = categoryNames(page);
  const yearFromCategory = categories.map((c) => edition.yearCategory.exec(c)?.[1]).find(Boolean);
  const year = Number(header.year?.match(/\d{3,4}/)?.[0] ?? yearFromCategory);
  const id = listingId(edition, page.title);
  const title = header.title || page.title;
  const details: ListingDetails = {
    id,
    sourceId: SOURCE.id,
    title,
    alternateTitles: title !== page.title ? [page.title] : [],
    mediaType: "Book",
    authors: header.authors,
    contentRating: "Safe",
    status: "Completed",
    genres: genresOf(edition, [...categories, ...header.categories]),
  };
  return { details, lang: edition.lang, year: Number.isFinite(year) && year > 0 ? year : undefined, revised: page.revisions?.[0]?.timestamp };
}

function genresOf(edition: Edition, labels: string[]): Genre[] {
  const genres = new Set<Genre>();
  for (const label of labels) {
    const lower = label.toLowerCase();
    for (const [pattern, genre] of edition.genres) if (pattern.test(lower)) genres.add(genre);
  }
  return [...genres];
}
