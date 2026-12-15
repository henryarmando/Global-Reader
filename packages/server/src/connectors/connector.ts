import type {
  ContentRating,
  Listing,
  ListingDetails,
  MediaType,
  Release,
  ReleaseContent,
  Source,
} from "@global-reader/domain";

export interface SearchQuery {
  text: string;
  /** Only Listings of these Media Types. Omitted means any. */
  mediaTypes?: MediaType[];
  /** Only Listings with these Content Ratings. Omitted means any. */
  contentRatings?: ContentRating[];
}

/** How often the server may call a Source: at most `requests` calls per `perMs` milliseconds. */
export interface RateLimit {
  requests: number;
  perMs: number;
}

/**
 * The part of the app that knows how to search and fetch from one Source.
 * Adding a Source means writing one Connector and registering it.
 * Every Connector must pass the shared contract suite in test/connectors/contract.ts.
 */
export interface Connector {
  readonly source: Source;
  /** The Media Types this Source offers. */
  readonly mediaTypes: readonly MediaType[];
  readonly rateLimit: RateLimit;

  search(query: SearchQuery, signal?: AbortSignal): Promise<Listing[]>;
  /** Throws ListingNotFoundError for an id the Source does not know. */
  getListingDetails(listingId: string, signal?: AbortSignal): Promise<ListingDetails>;
  /** Releases of a Listing, only in the given languages (BCP 47); omitted means all. */
  getReleases(
    listingId: string,
    options?: { languages?: string[] },
    signal?: AbortSignal,
  ): Promise<Release[]>;
  getReleaseContent(releaseId: string, signal?: AbortSignal): Promise<ReleaseContent>;
  /**
   * Fetches an image (a cover or a page) this Connector handed out as a URL.
   * Optional: Connectors whose images need special handling (MangaDex@Home's
   * node reporting) provide it; without it the server uses `fetchFile` or plain
   * fetch. Throws ImageNotAllowedError for a URL the Connector would not hand out.
   * The server never trusts what comes back; every image passes the file safety gate.
   */
  fetchImage?(url: string, signal?: AbortSignal): Promise<SourceImage>;
  /**
   * Fetches one file named in a Release's content or a Listing's cover.
   * Optional: without it the server fetches the URL itself. The server never
   * trusts what comes back; every file passes the file safety gate.
   */
  fetchFile?(url: string, signal?: AbortSignal): Promise<Response>;
}

/** What a search answer gives of a Listing whose full details a Connector already has. */
export function searchListing({ description, genres, ...listing }: ListingDetails): Listing {
  return listing;
}

export interface SourceImage {
  /** What the Source declared; ignored by the file safety gate, which goes by the bytes. */
  contentType: string;
  body: Uint8Array;
}

export class ImageNotAllowedError extends Error {
  constructor(sourceId: string, url: string) {
    super(`${sourceId} does not serve images from ${url}`);
    this.name = "ImageNotAllowedError";
  }
}

export class ListingNotFoundError extends Error {
  constructor(sourceId: string, listingId: string) {
    super(`${sourceId} has no Listing ${listingId}`);
    this.name = "ListingNotFoundError";
  }
}

export class ReleaseNotFoundError extends Error {
  constructor(sourceId: string, releaseId: string) {
    super(`${sourceId} has no Release ${releaseId}`);
    this.name = "ReleaseNotFoundError";
  }
}
