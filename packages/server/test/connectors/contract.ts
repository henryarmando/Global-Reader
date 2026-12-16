// Test point 2: the shared Connector contract.
//
// Every Connector must pass this suite. Run it from a `<source>.test.ts` file
// with a Connector that answers from saved copies of its Source's real
// responses (never the live site), plus facts taken from those saved
// responses: a query that finds something, and a Listing and language that
// have Releases.
import {
  CONTENT_RATINGS,
  GENRES,
  isExternal,
  MEDIA_TYPES,
  type ContentRating,
  type MediaType,
} from "@global-reader/domain";
import { describe, expect, it } from "vitest";
import { ExternalReleaseError, ListingNotFoundError, type Connector } from "../../src/index";

export interface ContractFixtures {
  /** A Connector that answers only from saved responses. */
  connector: () => Connector;
  /** A search the saved responses answer with at least one Listing... */
  query: string;
  /** ...including this one. */
  expectedListingId: string;
  /** A Media Type the saved responses have Listings of for `query`. */
  mediaType: MediaType;
  /** A Listing and a language the saved responses have Releases for. */
  releases: { listingId: string; language: string };
}

const PUBLICATION_STATUSES = ["Ongoing", "Completed", "Hiatus", "Cancelled", "Unknown"];

export function describeConnectorContract(name: string, fixtures: ContractFixtures): void {
  describe(`Connector contract: ${name}`, () => {
    it("names its Source and declares its Media Types", () => {
      const c = fixtures.connector();
      expect(c.source.id).toMatch(/^[a-z0-9-]+$/);
      expect(c.source.name).not.toBe("");
      expect(c.mediaTypes.length).toBeGreaterThan(0);
      for (const type of c.mediaTypes) expect(MEDIA_TYPES).toContain(type);
    });

    it("finds Listings of its own Source in its declared Media Types", async () => {
      const c = fixtures.connector();
      const listings = await c.search({ text: fixtures.query });
      expect(listings.map((l) => l.id)).toContain(fixtures.expectedListingId);
      for (const listing of listings) {
        expect(listing.sourceId).toBe(c.source.id);
        expect(c.mediaTypes).toContain(listing.mediaType);
        expect(CONTENT_RATINGS).toContain(listing.contentRating);
        expect(listing.title).not.toBe("");
        expect(Array.isArray(listing.authors)).toBe(true);
      }
    });

    it("returns only the requested Media Types", async () => {
      const c = fixtures.connector();
      const listings = await c.search({ text: fixtures.query, mediaTypes: [fixtures.mediaType] });
      expect(listings.length).toBeGreaterThan(0);
      for (const listing of listings) expect(listing.mediaType).toBe(fixtures.mediaType);
    });

    it("returns only the requested Content Ratings", async () => {
      const c = fixtures.connector();
      const allowed: ContentRating[] = ["Safe"];
      const listings = await c.search({ text: fixtures.query, contentRatings: allowed });
      for (const listing of listings) expect(allowed).toContain(listing.contentRating);
    });

    it("gives the details of a Listing it found", async () => {
      const c = fixtures.connector();
      const [found] = (await c.search({ text: fixtures.query })).filter(
        (l) => l.id === fixtures.expectedListingId,
      );
      const details = await c.getListingDetails(fixtures.expectedListingId);
      expect(details).toMatchObject({
        id: found!.id,
        sourceId: c.source.id,
        title: found!.title,
        mediaType: found!.mediaType,
        contentRating: found!.contentRating,
      });
      expect(Array.isArray(details.alternateTitles)).toBe(true);
      expect(Array.isArray(details.genres)).toBe(true);
      // Each Source's own tags are mapped onto the app's one Genre list.
      for (const genre of details.genres) expect(GENRES).toContain(genre);
      expect(PUBLICATION_STATUSES).toContain(details.status);
    });

    it("reports a Listing it does not know", async () => {
      const c = fixtures.connector();
      await expect(c.getListingDetails("no-such-listing-000")).rejects.toBeInstanceOf(
        ListingNotFoundError,
      );
    });

    it("lists Releases of a Listing in the requested language", async () => {
      const c = fixtures.connector();
      const { listingId, language } = fixtures.releases;
      const releases = await c.getReleases(listingId, { languages: [language] });
      expect(releases.length).toBeGreaterThan(0);
      for (const release of releases) {
        expect(release).toMatchObject({ sourceId: c.source.id, listingId, language });
        if (release.chapter.number !== undefined) expect(Number.isFinite(release.chapter.number)).toBe(true);
        expect(Number.isNaN(Date.parse(release.publishedAt))).toBe(false);
      }
    });

    it("numbers a Book offered as one whole-book Release as Chapter 1, so Sources of the same book share a Chapter List row", async () => {
      const c = fixtures.connector();
      const { listingId, language } = fixtures.releases;
      const details = await c.getListingDetails(listingId);
      const releases = await c.getReleases(listingId, { languages: [language] });
      if (details.mediaType !== "Book" || releases.length !== 1) return;
      expect(releases[0]!.chapter.number).toBe(1);
    });

    it("gives the content of a Release as image pages, one comic book archive or a text document", async () => {
      const c = fixtures.connector();
      const { listingId, language } = fixtures.releases;
      // A Source that only links out to an official platform has no content to give.
      const release = (await c.getReleases(listingId, { languages: [language] })).find((r) => !isExternal(r));
      if (!release) return;
      const content = await c.getReleaseContent(release.id);
      if (content.kind === "image") {
        expect(content.pages.length).toBeGreaterThan(0);
        for (const page of content.pages) expect(page.url).not.toBe("");
      } else if (content.kind === "archive") {
        // An Image Chapter as one archive file; only CBZ is accepted.
        expect(content.format).toBe("cbz");
        expect(content.url).not.toBe("");
      } else {
        expect(content.kind).toBe("text");
        expect(["epub", "pdf", "text"]).toContain(content.format);
        expect(content.url).not.toBe("");
      }
    });

    it("credits an External Release's official platform, links to it over https, and gives no content for it", async () => {
      const c = fixtures.connector();
      const { listingId, language } = fixtures.releases;
      const external = (await c.getReleases(listingId, { languages: [language] })).filter(isExternal);
      for (const release of external) {
        expect(release.external.platform).not.toBe("");
        expect(new URL(release.external.url).protocol).toBe("https:");
      }
      const [first] = external;
      if (!first) return;
      const error = await c.getReleaseContent(first.id).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ExternalReleaseError);
      expect((error as ExternalReleaseError).external).toEqual(first.external);
    });
  });
}
