import { describe, expect, it } from "vitest";
import { ListingNotFoundError } from "../../src/index";
import { createStandardEbooksConnector } from "../../src/connectors/standard-ebooks";
import { describeConnectorContract } from "./contract";
import { replayFetch } from "./standard-ebooks/replay";

describeConnectorContract("standard-ebooks", {
  connector: () => createStandardEbooksConnector({ fetch: replayFetch() }),
  query: "dracula",
  expectedListingId: "bram-stoker/dracula",
  mediaType: "Book",
  releases: { listingId: "bram-stoker/dracula", language: "en" },
});

describe("Standard Ebooks", () => {
  it("finds Book Listings with title, authors and cover from its search page", async () => {
    const connector = createStandardEbooksConnector({ fetch: replayFetch() });
    const listings = await connector.search({ text: "jane austen" });
    expect(listings).toHaveLength(7);
    expect(listings).toContainEqual({
      id: "jane-austen/pride-and-prejudice",
      sourceId: "standard-ebooks",
      title: "Pride and Prejudice",
      mediaType: "Book",
      authors: ["Jane Austen"],
      coverUrl: expect.stringMatching(
        /^https:\/\/standardebooks\.org\/images\/covers\/jane-austen_pride-and-prejudice\/[0-9a-f]+\/cover@2x\.jpg$/,
      ),
      contentRating: "Safe",
      status: "Completed",
    });
  });

  it("finds nothing when the search page has no books", async () => {
    const connector = createStandardEbooksConnector({ fetch: replayFetch() });
    expect(await connector.search({ text: "zzqxnomatch" })).toEqual([]);
  });

  it("does not ask the site for Media Types or Content Ratings it never has", async () => {
    const fetch = replayFetch();
    const connector = createStandardEbooksConnector({ fetch });
    expect(await connector.search({ text: "dracula", mediaTypes: ["Manga"] })).toEqual([]);
    expect(await connector.search({ text: "dracula", contentRatings: ["Erotica"] })).toEqual([]);
    expect(fetch.requests).toEqual([]);
  });

  it("maps the book's subjects to Genres and reads its description", async () => {
    const connector = createStandardEbooksConnector({ fetch: replayFetch() });
    const details = await connector.getListingDetails("bram-stoker/dracula");
    expect(details).toMatchObject({
      title: "Dracula",
      authors: ["Bram Stoker"],
      genres: ["Horror"],
      description: "An ancient undead monster terrorizes Victorian London.",
      coverUrl: "https://standardebooks.org/ebooks/bram-stoker/dracula/downloads/cover.jpg",
      status: "Completed",
    });
  });

  it("reports a book the site answers 404 for", async () => {
    const connector = createStandardEbooksConnector({ fetch: replayFetch() });
    await expect(connector.getListingDetails("no-such-author/no-such-book")).rejects.toBeInstanceOf(
      ListingNotFoundError,
    );
  });

  it("offers a book as one Text Chapter in the book's language", async () => {
    const connector = createStandardEbooksConnector({ fetch: replayFetch() });
    expect(await connector.getReleases("bram-stoker/dracula")).toEqual([
      {
        id: "bram-stoker/dracula",
        sourceId: "standard-ebooks",
        listingId: "bram-stoker/dracula",
        chapter: { number: 1, title: "Dracula" },
        language: "en",
        publishedAt: "2014-05-25T00:00:00.000Z",
      },
    ]);
    expect(await connector.getReleases("bram-stoker/dracula", { languages: ["fr"] })).toEqual([]);
  });

  it("gives the EPUB behind the download page's token link as the content", async () => {
    const connector = createStandardEbooksConnector({ fetch: replayFetch() });
    expect(await connector.getReleaseContent("bram-stoker/dracula")).toEqual({
      kind: "text",
      format: "epub",
      url: expect.stringMatching(
        /^https:\/\/standardebooks\.org\/ebooks\/bram-stoker\/dracula\/downloads\/bram-stoker_dracula\.epub\?download-token=\d+\.[0-9a-f]+$/,
      ),
    });
  });

  it("identifies itself with a generic User-Agent", async () => {
    const fetch = replayFetch();
    await createStandardEbooksConnector({ fetch }).search({ text: "dracula" });
    expect(fetch.requests).toEqual([
      {
        url: "https://standardebooks.org/ebooks?query=dracula&per-page=48",
        userAgent: "GlobalReader/0.1 (personal reading app)",
      },
    ]);
  });
});
