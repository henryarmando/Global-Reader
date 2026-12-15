import { describe, expect, it } from "vitest";
import {
  createStandardEbooksConnector as create,
  ListingNotFoundError,
  ReleaseNotFoundError,
  type StandardEbooksOptions,
} from "../../src/index";
import { fakeClock } from "../support/fake-clock";
import { describeConnectorContract } from "./contract";
import { replayFetch } from "./standard-ebooks/replay";

/** The Connector on a clock that costs no time to wait on. */
const createStandardEbooksConnector = (options: StandardEbooksOptions) => create({ clock: fakeClock(), ...options });

describeConnectorContract("standard-ebooks", {
  connector: () => createStandardEbooksConnector({ fetch: replayFetch() }),
  query: "dracula",
  expectedListingId: "bram-stoker/dracula",
  mediaType: "Book",
  releases: { listingId: "bram-stoker/dracula", language: "en" },
});

describe("Standard Ebooks", () => {
  it("starts at most 2 requests a second, to be gentle with a volunteer-run site", async () => {
    const clock = fakeClock();
    const replay = replayFetch();
    const started: number[] = [];
    const connector = create({
      clock,
      fetch: (url, init) => {
        started.push(clock.now());
        return replay(url, init);
      },
    });
    await Promise.all(Array.from({ length: 6 }, () => connector.search({ text: "dracula" })));
    expect(started).toHaveLength(6);
    for (let i = 2; i < started.length; i++) expect(started[i]! - started[i - 2]!).toBeGreaterThanOrEqual(1000);
  });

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

  it("leaves out placeholders for books Standard Ebooks hasn't produced, such as ones not yet public domain", async () => {
    const connector = createStandardEbooksConnector({ fetch: replayFetch() });
    const listings = await connector.search({ text: "to kill a mockingbird" });
    expect(listings.map((l) => l.id)).toEqual(["ambrose-bierce/in-the-midst-of-life"]);
  });

  it("has no Listing, Release or content for a placeholder's page", async () => {
    const connector = createStandardEbooksConnector({ fetch: replayFetch() });
    const id = "harper-lee/to-kill-a-mockingbird";
    await expect(connector.getListingDetails(id)).rejects.toBeInstanceOf(ListingNotFoundError);
    await expect(connector.getReleases(id)).rejects.toBeInstanceOf(ListingNotFoundError);
    await expect(connector.getReleaseContent(id)).rejects.toBeInstanceOf(ReleaseNotFoundError);
  });

  it("offers no Release rather than make up a date when the book's page gives none", async () => {
    const replay = replayFetch();
    const connector = createStandardEbooksConnector({
      fetch: async (url, init) => {
        const response = await replay(url, init);
        const page = (await response.text()).replace(/<meta property="schema:datePublished"[^>]*>/, "");
        return new Response(page, { status: response.status, headers: response.headers });
      },
    });
    expect(await connector.getReleases("bram-stoker/dracula")).toEqual([]);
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
