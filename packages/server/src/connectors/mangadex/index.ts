// MangaDex through its official public API (https://api.mangadex.org/docs/).
// The usage rules this follows are written down in docs/sources/mangadex.md.
import {
  isGenre,
  type ContentRating,
  type ExternalLink,
  type Genre,
  type Listing,
  type ListingDetails,
  type MediaType,
  type PublicationStatus,
  type Release,
  type ReleaseContent,
  type ScanlationGroup,
} from "@global-reader/domain";
import {
  ExternalReleaseError,
  ImageNotAllowedError,
  ListingNotFoundError,
  ReleaseNotFoundError,
  searchListing,
  type Connector,
  type SearchQuery,
  type SourceImage,
} from "../connector";
import { RateLimiter, systemClock, type Clock } from "../rate-limiter";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface MangaDexOptions {
  /** How to reach MangaDex; tests pass saved-response replay here. */
  fetch?: FetchLike;
  clock?: Clock;
  /**
   * Scanlation Groups (MangaDex group ids) whose Releases are never shown,
   * for honouring a group's content removal request.
   */
  excludedGroups?: string[];
}

export const API = "https://api.mangadex.org";
const UPLOADS_HOST = "uploads.mangadex.org";
const REPORT_URL = "https://api.mangadex.network/report";
/** Our own, honest User-Agent; MangaDex requires one and forbids spoofing. */
export const USER_AGENT = "GlobalReader/0.1 (personal reading app)";
/** MangaDex guarantees about 5 requests per second per IP across its API. */
const API_LIMIT = { requests: 5, perMs: 1000 };
/** GET /at-home/server/{id} has its own limit of 40 per minute. */
const AT_HOME_LIMIT = { requests: 40, perMs: 60_000 };
/** @Home base URLs stay valid for at least 15 minutes; reuse them for less. */
const AT_HOME_TTL_MS = 5 * 60_000;
const FEED_PAGE = 500;
/** offset + limit may not exceed 10,000 on any MangaDex collection. */
const COLLECTION_WINDOW = 10_000;

const RATINGS: Record<string, ContentRating> = {
  safe: "Safe",
  suggestive: "Suggestive",
  erotica: "Erotica",
  pornographic: "Pornographic",
};
const STATUSES: Record<string, PublicationStatus> = {
  ongoing: "Ongoing",
  completed: "Completed",
  hiatus: "Hiatus",
  cancelled: "Cancelled",
};
/** MangaDex has no Media Type field; the original language decides it. */
const LANGUAGES_OF: Partial<Record<MediaType, string[]>> = { Manhwa: ["ko"], Manhua: ["zh", "zh-hk"] };
/** MangaDex genre tag names that differ from the app's Genre names; tags not on the Genre list are dropped. */
const GENRE_NAMES: Record<string, Genre> = { "Sci-Fi": "Science Fiction" };
const MEDIA_TYPES: MediaType[] = ["Manga", "Manhwa", "Manhua"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class MangaDexError extends Error {
  constructor(
    readonly status: number,
    url: string,
    readonly requestId: string | null,
  ) {
    super(`MangaDex answered ${status} for ${url}${requestId ? ` (X-Request-ID ${requestId})` : ""}`);
    this.name = "MangaDexError";
  }
}

export function createMangaDexConnector(options: MangaDexOptions = {}): Connector {
  return new MangaDexConnector(options);
}

interface AtHome {
  baseUrl: string;
  chapter: { hash: string; data: string[]; dataSaver: string[] };
}

class MangaDexConnector implements Connector {
  readonly source = { id: "mangadex", name: "MangaDex", homepage: "https://mangadex.org" };
  readonly mediaTypes = MEDIA_TYPES;

  readonly #fetch: FetchLike;
  readonly #clock: Clock;
  readonly #excludedGroups: string[];
  readonly #api: RateLimiter;
  readonly #atHomeLimit: RateLimiter;
  readonly #atHome = new Map<string, { fetchedAt: number; value: AtHome }>();
  readonly #askingAtHome = new Map<string, Promise<AtHome>>();
  /** Which chapter an @Home image hash belongs to, to refresh a failed node. */
  readonly #chapterOfHash = new Map<string, string>();

  constructor(options: MangaDexOptions) {
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#clock = options.clock ?? systemClock;
    this.#excludedGroups = options.excludedGroups ?? [];
    this.#api = new RateLimiter(API_LIMIT, this.#clock);
    this.#atHomeLimit = new RateLimiter(AT_HOME_LIMIT, this.#clock);
  }

  async search({ text, mediaTypes, contentRatings }: SearchQuery, signal?: AbortSignal): Promise<Listing[]> {
    const wanted = mediaTypes ? MEDIA_TYPES.filter((t) => mediaTypes.includes(t)) : MEDIA_TYPES;
    const ratings = ratingParams(contentRatings);
    if (!text.trim() || wanted.length === 0 || ratings.length === 0) return [];

    const params = new URLSearchParams({ title: text.trim(), limit: "20" });
    for (const r of ratings) params.append("contentRating[]", r);
    if (wanted.length < MEDIA_TYPES.length) {
      // Manga is "everything not Korean or Chinese", so exclude what isn't wanted.
      if (wanted.includes("Manga")) {
        for (const type of MEDIA_TYPES.filter((t) => !wanted.includes(t)))
          for (const lang of LANGUAGES_OF[type] ?? []) params.append("excludedOriginalLanguage[]", lang);
      } else {
        for (const type of wanted)
          for (const lang of LANGUAGES_OF[type] ?? []) params.append("originalLanguage[]", lang);
      }
    }
    for (const include of ["author", "artist", "cover_art"]) params.append("includes[]", include);
    params.append("order[relevance]", "desc");

    const body = (await this.#getJson(`${API}/manga?${params}`, signal)) as { data: MangaEntity[] };
    return body.data
      .map((manga) => searchListingOf(manga))
      .filter((l) => wanted.includes(l.mediaType))
      .filter((l) => !contentRatings || contentRatings.includes(l.contentRating));
  }

  async getListingDetails(listingId: string, signal?: AbortSignal): Promise<ListingDetails> {
    if (!UUID.test(listingId)) throw new ListingNotFoundError(this.source.id, listingId);
    const params = new URLSearchParams();
    for (const include of ["author", "artist", "cover_art"]) params.append("includes[]", include);
    try {
      const body = (await this.#getJson(`${API}/manga/${listingId}?${params}`, signal)) as { data: MangaEntity };
      return toDetails(body.data);
    } catch (error) {
      if (error instanceof MangaDexError && error.status === 404)
        throw new ListingNotFoundError(this.source.id, listingId);
      throw error;
    }
  }

  async getReleases(
    listingId: string,
    { languages }: { languages?: string[] } = {},
    signal?: AbortSignal,
  ): Promise<Release[]> {
    if (!UUID.test(listingId)) throw new ListingNotFoundError(this.source.id, listingId);
    // The first page gives the total; the rest are asked for together, each
    // still waiting its turn under the 5-a-second limit.
    const first = await this.#feedPage(listingId, languages, 0, signal);
    const offsets: number[] = [];
    for (let offset = FEED_PAGE; offset < first.total && offset + FEED_PAGE <= COLLECTION_WINDOW; offset += FEED_PAGE)
      offsets.push(offset);
    const rest = await Promise.all(offsets.map((offset) => this.#feedPage(listingId, languages, offset, signal)));

    const releases: Release[] = [];
    for (const page of [first, ...rest]) {
      for (const chapter of page.data) {
        const release = toRelease(chapter, listingId, this.source.id);
        if (release && (!languages || languages.includes(release.language))) releases.push(release);
      }
    }
    return releases;
  }

  /** One page of a Listing's chapter feed, oldest Volume and Chapter first. */
  async #feedPage(
    listingId: string,
    languages: string[] | undefined,
    offset: number,
    signal?: AbortSignal,
  ): Promise<{ data: ChapterEntity[]; total: number }> {
    const params = new URLSearchParams();
    for (const lang of languages ?? []) params.append("translatedLanguage[]", lang);
    for (const group of this.#excludedGroups) params.append("excludedGroups[]", group);
    params.append("includes[]", "scanlation_group");
    params.append("order[volume]", "asc");
    params.append("order[chapter]", "asc");
    params.append("limit", String(FEED_PAGE));
    params.append("offset", String(offset));
    // The feed hides pornographic chapters unless asked; the Listing was already rating-filtered.
    for (const rating of Object.keys(RATINGS)) params.append("contentRating[]", rating);
    // No includeExternalUrl or includeEmptyPages filter: chapters read on an official platform
    // (MANGA Plus, VIZ…) have no pages here and become External Releases; other empty ones are dropped.
    params.append("includeUnavailable", "0");
    try {
      return (await this.#getJson(`${API}/manga/${listingId}/feed?${params}`, signal)) as {
        data: ChapterEntity[];
        total: number;
      };
    } catch (error) {
      if (error instanceof MangaDexError && error.status === 404)
        throw new ListingNotFoundError(this.source.id, listingId);
      throw error;
    }
  }

  async getReleaseContent(releaseId: string, signal?: AbortSignal): Promise<ReleaseContent> {
    if (!UUID.test(releaseId)) throw new ReleaseNotFoundError(this.source.id, releaseId);
    let atHome: AtHome;
    try {
      atHome = await this.#getAtHome(releaseId, signal);
    } catch (error) {
      if (error instanceof MangaDexError && error.status === 404)
        throw new ReleaseNotFoundError(this.source.id, releaseId);
      throw error;
    }
    // An external chapter has no pages on MangaDex: say where it is read instead.
    if (atHome.chapter.data.length === 0) {
      const { data } = (await this.#getJson(`${API}/chapter/${releaseId}`, signal)) as { data: ChapterEntity };
      const external = externalLink(data.attributes.externalUrl);
      if (external) throw new ExternalReleaseError(this.source.id, releaseId, external);
    }
    return {
      kind: "image",
      pages: atHome.chapter.data.map((file) => ({ url: pageUrl(atHome, "data", file) })),
    };
  }

  async fetchImage(url: string, signal?: AbortSignal): Promise<SourceImage> {
    const parsed = parseImageUrl(url);
    if (!parsed) throw new ImageNotAllowedError(this.source.id, url);
    if (parsed.host === UPLOADS_HOST) {
      await this.#api.acquire();
      const res = await this.#request(url, {}, signal);
      return readImage(res, url);
    }
    // A MangaDex@Home node: report every fetch, and on failure ask for a fresh node once.
    const chapterId = parsed.hash ? this.#chapterOfHash.get(parsed.hash) : undefined;
    // The node this page was fetched from, so pages failing together share one fresh node.
    const node = chapterId ? this.#atHome.get(chapterId)?.value : undefined;
    try {
      return await this.#fetchFromNode(url, signal);
    } catch (error) {
      if (!chapterId || !parsed.quality || !parsed.file || signal?.aborted) throw error;
      const atHome = await this.#refreshAtHome(chapterId, node, signal);
      const retryUrl = pageUrl(atHome, parsed.quality, parsed.file);
      if (parseImageUrl(retryUrl)?.host === UPLOADS_HOST) return this.fetchImage(retryUrl, signal);
      return this.#fetchFromNode(retryUrl, signal);
    }
  }

  async #fetchFromNode(url: string, signal?: AbortSignal): Promise<SourceImage> {
    const started = this.#clock.now();
    let res: Response;
    let image: SourceImage;
    try {
      res = await this.#request(url, {}, signal);
      image = await readImage(res, url);
    } catch (error) {
      this.#report({ url, success: false, cached: false, bytes: 0, duration: this.#clock.now() - started });
      throw error;
    }
    this.#report({
      url,
      success: true,
      cached: (res.headers.get("x-cache") ?? "").startsWith("HIT"),
      bytes: image.body.byteLength,
      duration: this.#clock.now() - started,
    });
    return image;
  }

  /** Tells MangaDex how an @Home node did; required by its rules, never fatal for us. */
  #report(report: { url: string; success: boolean; cached: boolean; bytes: number; duration: number }): void {
    this.#request(REPORT_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
    }).catch(() => {});
  }

  /** The chapter's @Home node: kept for a while, and asked for once however many pages wait on it. */
  async #getAtHome(chapterId: string, signal?: AbortSignal): Promise<AtHome> {
    const cached = this.#atHome.get(chapterId);
    if (cached && this.#clock.now() - cached.fetchedAt < AT_HOME_TTL_MS) return cached.value;
    const asking = this.#askingAtHome.get(chapterId);
    if (asking) return asking;
    signal?.throwIfAborted();
    // Shared by every waiting page, so no one page's leaving cancels it.
    const ask = (async () => {
      await this.#atHomeLimit.acquire();
      const value = (await this.#getJson(`${API}/at-home/server/${chapterId}`)) as AtHome;
      this.#atHome.set(chapterId, { fetchedAt: this.#clock.now(), value });
      this.#chapterOfHash.set(value.chapter.hash, chapterId);
      return value;
    })().finally(() => this.#askingAtHome.delete(chapterId));
    this.#askingAtHome.set(chapterId, ask);
    return ask;
  }

  /**
   * A fresh @Home node after one failed: if another page already got one since
   * `failed` was in use, that one; else asked for (once, see #getAtHome).
   */
  #refreshAtHome(chapterId: string, failed: AtHome | undefined, signal?: AbortSignal): Promise<AtHome> {
    if (this.#atHome.get(chapterId)?.value === failed) this.#atHome.delete(chapterId);
    return this.#getAtHome(chapterId, signal);
  }

  async #getJson(url: string, signal?: AbortSignal): Promise<unknown> {
    await this.#api.acquire();
    const res = await this.#request(url, {}, signal);
    return res.json();
  }

  /** One HTTP request with MangaDex's required headers; throws on any error status. */
  async #request(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const res = await this.#fetch(url, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), "user-agent": USER_AGENT },
      signal,
    });
    if (res.status === 429) this.#api.pauseUntil(this.#retryAt(res));
    if (!res.ok) {
      await res.body?.cancel();
      throw new MangaDexError(res.status, url, res.headers.get("x-request-id"));
    }
    return res;
  }

  /** When MangaDex lets us call again after a 429. */
  #retryAt(res: Response): number {
    const at = Number(res.headers.get("x-ratelimit-retry-after"));
    if (Number.isFinite(at) && at > 0) return at * 1000;
    const after = Number(res.headers.get("retry-after"));
    return this.#clock.now() + (Number.isFinite(after) && after > 0 ? after * 1000 : 60_000);
  }
}

// ---- Mapping MangaDex's answers onto the domain ----

interface Relationship {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
}

interface MangaEntity {
  id: string;
  attributes: {
    title: Record<string, string>;
    altTitles: Record<string, string>[];
    description: Record<string, string>;
    originalLanguage: string;
    status: string | null;
    contentRating: string;
    tags: { attributes: { name: Record<string, string>; group: string } }[];
    /** Every language the manga has a chapter in, chapters on official platforms included. */
    availableTranslatedLanguages?: (string | null)[];
  };
  relationships: Relationship[];
}

interface ChapterEntity {
  id: string;
  attributes: {
    volume: string | null;
    chapter: string | null;
    title: string | null;
    translatedLanguage: string;
    externalUrl: string | null;
    isUnavailable?: boolean;
    pages: number;
    publishAt: string;
    readableAt?: string | null;
  };
  relationships: Relationship[];
}

/**
 * A search answer's Listing. Its languages are MangaDex's list of every language with a
 * chapter, official-platform ones too: enough to tell a Title has nothing in my languages.
 */
function searchListingOf(manga: MangaEntity): Listing {
  const listing = searchListing(toDetails(manga));
  const languages = manga.attributes.availableTranslatedLanguages;
  if (!Array.isArray(languages)) return listing;
  return { ...listing, languages: languages.filter((l): l is string => typeof l === "string" && l !== "") };
}

function toDetails(manga: MangaEntity): ListingDetails {
  const a = manga.attributes;
  const titles = [...Object.values(a.title), ...a.altTitles.flatMap((t) => Object.values(t))]
    .map((t) => t.trim())
    .filter(Boolean);
  const english = a.title.en ?? a.altTitles.find((t) => t.en)?.en;
  const title = (english ?? Object.values(a.title)[0] ?? "").trim() || titles[0] || "";
  const cover = manga.relationships.find((r) => r.type === "cover_art")?.attributes?.fileName;
  return {
    id: manga.id,
    sourceId: "mangadex",
    title,
    mediaType: mediaTypeOf(a.originalLanguage),
    authors: unique(
      manga.relationships
        .filter((r) => r.type === "author" || r.type === "artist")
        .map((r) => r.attributes?.name)
        .filter((name): name is string => typeof name === "string" && name !== ""),
    ),
    coverUrl:
      typeof cover === "string" ? `https://${UPLOADS_HOST}/covers/${manga.id}/${cover}.512.jpg` : undefined,
    contentRating: RATINGS[a.contentRating] ?? "Pornographic",
    alternateTitles: unique(titles).filter((t) => t !== title),
    description: a.description.en ?? Object.values(a.description)[0],
    genres: a.tags
      .filter((t) => t.attributes.group === "genre")
      .map((t) => t.attributes.name.en ?? "")
      .map((name) => GENRE_NAMES[name] ?? name)
      .filter(isGenre),
    status: (a.status && STATUSES[a.status]) || "Unknown",
  };
}

// The search answer carries every title, so Listings keep their alternate titles
// for combining with other Sources. It names the latest uploaded chapter only by
// id, with no number or date, so search Listings have no latestChapter.

function toRelease(chapter: ChapterEntity, listingId: string, sourceId: string): Release | undefined {
  const a = chapter.attributes;
  const external = externalLink(a.externalUrl);
  if (a.isUnavailable || (a.externalUrl ? !external : a.pages === 0)) return undefined;
  const groups = chapter.relationships
    .filter((r) => r.type === "scanlation_group")
    .map((r) => ({ id: r.id, name: typeof r.attributes?.name === "string" ? r.attributes.name : "Unknown group" }));
  const scanlationGroup: ScanlationGroup | undefined = groups.length
    ? { id: groups.map((g) => g.id).join("+"), name: groups.map((g) => g.name).join(" & ") }
    : undefined;
  const number = decimal(a.chapter);
  const volume = decimal(a.volume);
  return {
    id: chapter.id,
    sourceId,
    listingId,
    chapter: {
      ...(number !== undefined && { number }),
      ...(volume !== undefined && { volume }),
      ...(a.title?.trim() && { title: a.title.trim() }),
    },
    language: a.translatedLanguage,
    ...(scanlationGroup && { scanlationGroup }),
    publishedAt: a.readableAt ?? a.publishAt,
    ...(external && { external }),
  };
}

/** Official platforms MangaDex chapters link out to, by host, with the name to credit. */
const PLATFORMS: Record<string, string> = {
  "mangaplus.shueisha.co.jp": "MANGA Plus",
  "viz.com": "VIZ",
  "webtoons.com": "WEBTOON",
  "comikey.com": "Comikey",
  "azuki.co": "Azuki",
  "inkr.com": "INKR",
};

/** A chapter's external URL as an External Release's link; undefined when it isn't a plain https URL. */
function externalLink(url: string | null): ExternalLink | undefined {
  if (!url) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return undefined;
  const host = parsed.hostname.replace(/^(www|m)\./, "");
  return { platform: PLATFORMS[host] ?? host, url: parsed.href };
}

function mediaTypeOf(originalLanguage: string): MediaType {
  if (LANGUAGES_OF.Manhwa!.includes(originalLanguage)) return "Manhwa";
  if (LANGUAGES_OF.Manhua!.includes(originalLanguage)) return "Manhua";
  return "Manga";
}

function ratingParams(contentRatings: ContentRating[] | undefined): string[] {
  return Object.entries(RATINGS)
    .filter(([, rating]) => !contentRatings || contentRatings.includes(rating))
    .map(([param]) => param);
}

function decimal(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function pageUrl(atHome: AtHome, quality: "data" | "data-saver", file: string): string {
  return `${atHome.baseUrl.replace(/\/+$/, "")}/${quality}/${atHome.chapter.hash}/${file}`;
}

/** Only https images on MangaDex's own upload host or its @Home nodes. */
function parseImageUrl(
  url: string,
): { host: string; quality?: "data" | "data-saver"; hash?: string; file?: string } | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const host = parsed.hostname;
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return undefined;
  if (host !== UPLOADS_HOST && !host.endsWith(".mangadex.network")) return undefined;
  if (host === "api.mangadex.network") return undefined;
  const match = /\/(data|data-saver)\/([0-9a-f]+)\/([^/]+)$/.exec(parsed.pathname);
  return match
    ? { host, quality: match[1] as "data" | "data-saver", hash: match[2], file: match[3] }
    : { host };
}

async function readImage(res: Response, url: string): Promise<SourceImage> {
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.startsWith("image/")) {
    await res.body?.cancel();
    throw new Error(`expected an image from ${url}, got ${contentType || "no content type"}`);
  }
  return { contentType, body: new Uint8Array(await res.arrayBuffer()) };
}
