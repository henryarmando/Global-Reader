// A stand-in Source with made-up Titles. It answers from a catalogue in the
// same way a real Connector answers from its Source's responses, so tests and
// local development can run without the network.
import type {
  ContentRating,
  Listing,
  ListingDetails,
  MediaType,
  PublicationStatus,
  Release,
  ReleaseContent,
  Source,
} from "@global-reader/domain";
import {
  ListingNotFoundError,
  ReleaseNotFoundError,
  type Connector,
  type RateLimit,
  type SearchQuery,
} from "../connector";
import defaultCatalogue from "./catalogue.json" with { type: "json" };

/** The stand-in's raw catalogue format: what its "Source" would answer with. */
export interface StandInCatalogue {
  source: Source;
  mediaTypes: MediaType[];
  listings: {
    id: string;
    title: string;
    alternateTitles: string[];
    mediaType: MediaType;
    authors: string[];
    /** The stand-in draws a plain cover in this colour. */
    coverColour?: string;
    contentRating: ContentRating;
    description?: string;
    genres: string[];
    status: PublicationStatus;
  }[];
  releases: Omit<Release, "sourceId">[];
  contents: Record<string, ReleaseContent>;
}

export interface StandInOptions {
  catalogue?: StandInCatalogue;
  rateLimit?: RateLimit;
}

export function createStandInConnector(options: StandInOptions = {}): Connector {
  const catalogue = options.catalogue ?? (defaultCatalogue as StandInCatalogue);
  const { source } = catalogue;

  const details = (raw: StandInCatalogue["listings"][number]): ListingDetails => ({
    id: raw.id,
    sourceId: source.id,
    title: raw.title,
    mediaType: raw.mediaType,
    authors: raw.authors,
    coverUrl: raw.coverColour ? coverDataUrl(raw.title, raw.coverColour) : undefined,
    contentRating: raw.contentRating,
    alternateTitles: raw.alternateTitles,
    description: raw.description,
    genres: raw.genres,
    status: raw.status,
  });

  // Like a real Source's search answer: alternate titles and the latest Chapter, no description.
  const toListing = ({ description, genres, status, ...listing }: ListingDetails): Listing => {
    const latest = catalogue.releases
      .filter((r) => r.listingId === listing.id)
      .sort((a, b) => (a.chapter.number ?? -1) - (b.chapter.number ?? -1) || a.publishedAt.localeCompare(b.publishedAt))
      .at(-1);
    return latest
      ? { ...listing, latestChapter: { number: latest.chapter.number, publishedAt: latest.publishedAt } }
      : listing;
  };

  const findListing = (listingId: string) => {
    const raw = catalogue.listings.find((l) => l.id === listingId);
    if (!raw) throw new ListingNotFoundError(source.id, listingId);
    return raw;
  };

  return {
    source,
    mediaTypes: catalogue.mediaTypes,
    rateLimit: options.rateLimit ?? { requests: 5, perMs: 1000 },

    async search({ text, mediaTypes, contentRatings }: SearchQuery) {
      const words = normalize(text).split(" ").filter(Boolean);
      return catalogue.listings
        .filter((l) => !mediaTypes || mediaTypes.includes(l.mediaType))
        .filter((l) => !contentRatings || contentRatings.includes(l.contentRating))
        .filter((l) => {
          const haystack = normalize([l.title, ...l.alternateTitles, ...l.authors].join(" "));
          return words.every((w) => haystack.includes(w));
        })
        .map((l) => toListing(details(l)));
    },

    async getListingDetails(listingId) {
      return details(findListing(listingId));
    },

    async getReleases(listingId, { languages } = {}) {
      findListing(listingId);
      return catalogue.releases
        .filter((r) => r.listingId === listingId)
        .filter((r) => !languages || languages.includes(r.language))
        .map((r) => ({ ...r, sourceId: source.id }));
    },

    async getReleaseContent(releaseId) {
      const content = catalogue.contents[releaseId];
      if (!content) throw new ReleaseNotFoundError(source.id, releaseId);
      return content;
    },
  };
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function coverDataUrl(title: string, colour: string): string {
  const initial = title.trim().charAt(0).toUpperCase();
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300">` +
    `<rect width="200" height="300" fill="${colour}"/>` +
    `<text x="100" y="175" font-family="serif" font-size="96" fill="#fbf7ef" text-anchor="middle">${initial}</text>` +
    `</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
