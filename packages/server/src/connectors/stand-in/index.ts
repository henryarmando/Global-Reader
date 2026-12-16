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
  Source,
} from "@global-reader/domain";
import { isGenre } from "@global-reader/domain";
import {
  ExternalReleaseError,
  ListingNotFoundError,
  ReleaseNotFoundError,
  searchListing,
  type Connector,
  type SearchQuery,
  type SourceReleaseContent,
} from "../connector";
import { strToU8, zipSync } from "fflate";
import { crc32, deflateSync } from "node:zlib";
import { drawEpub } from "./epub";
import { drawDuskCrossingChapter } from "./dusk-crossing";
import { drawScannedPdf, drawTextPdf } from "./pdf";
import defaultCatalogue from "./catalogue.json" with { type: "json" };
import { normalizeName, searchWords } from "../../text/normalize";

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
    /** Labels from the shared Genre list; any other is dropped, as a real Source's tags would be. */
    genres: string[];
    status: PublicationStatus;
  }[];
  releases: Omit<Release, "sourceId">[];
  contents: Record<string, SourceReleaseContent>;
  /** Files named in `contents`, by URL: UTF-8 text, or base64 for binary files. */
  files?: Record<string, { text: string } | { base64: string }>;
}

export interface StandInOptions {
  catalogue?: StandInCatalogue;
  /** Extra files by URL, added to (and overriding) the catalogue's. */
  files?: Record<string, Uint8Array | string>;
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
    genres: raw.genres.filter(isGenre),
    status: raw.status,
  });

  // Like a real Source's search answer: alternate titles, the latest Chapter and the
  // languages it has Releases in (as MangaDex names them), no description.
  const toListing = (details: ListingDetails): Listing => {
    const releases = catalogue.releases.filter((r) => r.listingId === details.id);
    const listing = { ...searchListing(details), languages: [...new Set(releases.map((r) => r.language))] };
    const latest = [...releases]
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

  /** Files the catalogue names but does not hold are made up: plain pages, short texts, EPUBs and PDFs
   * (scanned pages when the URL ends in ".scanned.pdf", else selectable text, with a Japanese heading
   * that needs pdf.js's data files when it ends in ".japanese.pdf"). */
  const drawnFile = (url: string): Uint8Array | string | undefined => {
    for (const [releaseId, content] of Object.entries(catalogue.contents)) {
      if (content.kind === "image") {
        const index = content.pages.findIndex((page) => page.url === url);
        if (index >= 0) return pagePng(index);
      } else if (content.kind === "archive") {
        if (content.url === url) return drawComicArchive();
      } else if (content.url === url) {
        const release = catalogue.releases.find((r) => r.id === releaseId);
        const listing = catalogue.listings.find((l) => l.id === release?.listingId);
        if (content.format === "epub") {
          return drawEpub({
            title: listing?.title ?? "Untitled",
            author: listing?.authors[0] ?? "Anonymous",
            chapter: release?.chapter.number ?? 1,
            picture: pagePng(0),
          });
        }
        if (content.format === "pdf") {
          return url.endsWith(".scanned.pdf")
            ? drawScannedPdf({ pages: 2 })
            : drawTextPdf({
                title: listing?.title ?? "Untitled",
                chapter: release?.chapter.number ?? 1,
                pages: 3,
                japanese: url.endsWith(".japanese.pdf"),
              });
        }
        if (listing?.id === "dusk-crossing") return drawDuskCrossingChapter(release?.chapter.number ?? 1);
        const heading = `${listing?.title ?? "Untitled"}, Chapter ${release?.chapter.number ?? ""}`.trim();
        return `${heading}\n\n${listing?.description ?? ""}\n`;
      }
    }
    return undefined;
  };

  return {
    source,
    mediaTypes: catalogue.mediaTypes,

    async search({ text, mediaTypes, contentRatings }: SearchQuery) {
      const words = searchWords(text);
      return catalogue.listings
        .filter((l) => !mediaTypes || mediaTypes.includes(l.mediaType))
        .filter((l) => !contentRatings || contentRatings.includes(l.contentRating))
        .filter((l) => {
          const haystack = normalizeName([l.title, ...l.alternateTitles, ...l.authors].join(" "));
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
      const external = catalogue.releases.find((r) => r.id === releaseId)?.external;
      if (external) throw new ExternalReleaseError(source.id, releaseId, external);
      const content = catalogue.contents[releaseId];
      if (!content) throw new ReleaseNotFoundError(source.id, releaseId);
      return content;
    },

    async fetchFile(url) {
      const extra = options.files?.[url];
      const saved = catalogue.files?.[url];
      const body =
        extra ?? (saved ? ("text" in saved ? saved.text : Buffer.from(saved.base64, "base64")) : undefined);
      if (body === undefined) {
        const drawn = drawnFile(url);
        if (drawn) return new Response(typeof drawn === "string" ? drawn : new Uint8Array(drawn));
        return new Response("Not found", { status: 404 });
      }
      return new Response(typeof body === "string" ? body : new Uint8Array(body));
    },
  };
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

/**
 * A comic book archive (CBZ) as comic archivers lay one out: three pages in a
 * folder, named so only natural order reads them right (page2 before page10),
 * with the leftovers real archives carry (ComicInfo.xml, a macOS resource fork).
 */
function drawComicArchive(): Uint8Array {
  return zipSync({
    "Lamplight Gazette 001/page10.png": pagePng(2),
    "Lamplight Gazette 001/page1.png": pagePng(0),
    "Lamplight Gazette 001/page2.png": pagePng(1),
    "ComicInfo.xml": strToU8(
      `<?xml version="1.0"?><ComicInfo><Series>Lamplight Gazette</Series><Number>1</Number><PageCount>3</PageCount></ComicInfo>`,
    ),
    "__MACOSX/Lamplight Gazette 001/._page1.png": new Uint8Array([0, 5, 22, 7, 0, 2, 0, 0]),
  });
}

/** A plain page as a real PNG, 300×450, a little darker for each later page. */
function pagePng(index: number): Uint8Array {
  const width = 300;
  const height = 450;
  const shade = Math.max(160, 240 - index * 20);
  const row = Buffer.alloc(1 + width * 3, shade);
  row[0] = 0; // no filter
  const pixels = deflateSync(Buffer.concat(new Array(height).fill(row)));
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.byteLength, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(2, 9); // truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", pixels),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
