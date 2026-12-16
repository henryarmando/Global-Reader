import type {
  ContentRating,
  ExternalLink,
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

/**
 * The part of the app that knows how to search and fetch from one Source.
 * Adding a Source means writing one Connector and registering it.
 * Every Connector must pass the shared contract suite in test/connectors/contract.ts,
 * and keeps to its Source's rate limit itself (see rate-limiter.ts).
 */
export interface Connector {
  readonly source: Source;
  /** The Media Types this Source offers. */
  readonly mediaTypes: readonly MediaType[];

  search(query: SearchQuery, signal?: AbortSignal): Promise<Listing[]>;
  /** Throws ListingNotFoundError for an id the Source does not know. */
  getListingDetails(listingId: string, signal?: AbortSignal): Promise<ListingDetails>;
  /**
   * Releases of a Listing, only in the given languages (BCP 47); omitted means all.
   * A Book offered whole, as one Release, is Chapter 1 (the contract suite checks this).
   * A Chapter readable only on an official platform is an External Release: set
   * `external` ({ platform, url }) and give no content for it.
   */
  getReleases(
    listingId: string,
    options?: { languages?: string[] },
    signal?: AbortSignal,
  ): Promise<Release[]>;
  /**
   * An Image Chapter comes as its pages, or as one comic book archive (see
   * ArchiveChapterContent) that the server unpacks into pages for the app.
   * Throws ReleaseNotFoundError for an id the Source does not know, and
   * ExternalReleaseError for an External Release (one whose `external` is set).
   */
  getReleaseContent(releaseId: string, signal?: AbortSignal): Promise<SourceReleaseContent>;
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

/**
 * An Image Chapter delivered as one comic book archive file. The app never
 * sees this: the server fetches the archive once, checks it through the file
 * safety gate, unpacks its pages and hands them out as ordinary
 * ImageChapterContent. Only CBZ is accepted; CBR (RAR) and CB7 are refused.
 */
export interface ArchiveChapterContent {
  kind: "archive";
  format: "cbz";
  url: string;
}

/** Release content as a Connector gives it. */
export type SourceReleaseContent = ReleaseContent | ArchiveChapterContent;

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

/**
 * Thrown by `getReleaseContent` for a Release its Source offers but has no file for
 * that may be read here (such as an Open Library scan whose files are all private or
 * encrypted): another edition, under Other Releases, may have one.
 */
export class NoOpenFileError extends ReleaseNotFoundError {
  constructor(sourceId: string, releaseId: string) {
    super(sourceId, releaseId);
    this.message = `${sourceId} Release ${releaseId} has no open file to read`;
    this.name = "NoOpenFileError";
  }
}

/**
 * Thrown by `getReleaseContent` for an External Release: its content lives
 * only on an official platform, so there is nothing to fetch here.
 */
export class ExternalReleaseError extends Error {
  constructor(
    sourceId: string,
    releaseId: string,
    readonly external: ExternalLink,
  ) {
    super(`${sourceId} Release ${releaseId} is read on ${external.platform}`);
    this.name = "ExternalReleaseError";
  }
}
