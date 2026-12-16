import { describe, expect, it } from "vitest";
import {
  createWikisourceConnector,
  DEFAULT_FILE_LIMITS,
  ListingNotFoundError,
  ReleaseNotFoundError,
  WikisourceUnavailableError,
} from "../../src/index";
import { checkFile } from "../../src/file-safety";
import { fakeClock, timedFetch } from "../support/fake-clock";
import { describeConnectorContract } from "./contract";
import { replayFetch, tooManyRequests } from "./wikisource/replay";

// Saved real responses: a search for "yellow wallpaper" on English Wikisource, the works and Index pages it
// found, and ws-export's EPUB of "The Yellow Wall Paper" (Charlotte Perkins Gilman, 1901). The generator
// search answer was composed from the saved list search and works answers of the same day (en.wikisource.org
// rate limited this recorder), in the API's generator=search shape; see docs/sources/wikisource.md.
describeConnectorContract("Wikisource", {
  connector: () => createWikisourceConnector({ fetch: replayFetch(), clock: fakeClock() }),
  query: "yellow wallpaper",
  expectedListingId: "en:The Yellow Wall Paper",
  mediaType: "Book",
  releases: { listingId: "en:The Yellow Wall Paper", language: "en" },
});

describe("Wikisource Connector", () => {
  const connector = () => createWikisourceConnector({ fetch: replayFetch(), clock: fakeClock() });

  it("lists only complete works: no chapters (subpages), nothing unproofread, nothing transcluded from its scan only in part", async () => {
    // The saved search found chapters such as "The Yellow Dove/Chapter 12" and six root pages. Of those,
    // "The Yellow Wall Paper" is validated with its scan fully transcluded; the court decision's scan is
    // proofread and fully transcluded; "The Last of the Masters"' scan is "not transcluded"; the other three
    // have no scan and no proofread badge or category.
    const ids = (await connector().search({ text: "yellow wallpaper" })).map((l) => l.id);
    expect(ids).toEqual(["en:The Yellow Wall Paper", "en:Quality Inns Intl., Inc. v. McDonald's Corp."]);
    await expect(connector().getListingDetails("en:The Yellow Wall Paper/Part 1")).rejects.toBeInstanceOf(ListingNotFoundError);
  });

  it("gives a work's title, author and Genres from its header and categories, with no cover", async () => {
    const details = await connector().getListingDetails("en:The Yellow Wall Paper");
    expect(details).toMatchObject({
      title: "The Yellow Wall Paper",
      authors: ["Charlotte Perkins Gilman"],
      mediaType: "Book",
      contentRating: "Safe",
      status: "Completed",
    });
    // "Short stories in periodicals" and "Mental health"; "Modern fiction" and maintenance categories map to nothing.
    expect(details.genres.sort()).toEqual(["Psychological", "Short Stories"]);
    // The e-book Title page shows its typeset placeholder.
    expect(details.coverUrl).toBeUndefined();
    const [found] = await connector().search({ text: "yellow wallpaper" });
    expect(found).toMatchObject({ authors: ["Charlotte Perkins Gilman"], status: "Completed" });
    expect(found!.coverUrl).toBeUndefined();
  });

  it("offers a work as one whole-book Text Chapter in its edition's language, dated by its year", async () => {
    const c = connector();
    const releases = await c.getReleases("en:The Yellow Wall Paper");
    expect(releases).toEqual([
      {
        id: "en:The Yellow Wall Paper",
        sourceId: "wikisource",
        listingId: "en:The Yellow Wall Paper",
        chapter: { number: 1, title: "The Yellow Wall Paper" },
        language: "en",
        publishedAt: "1901-01-01T00:00:00.000Z",
      },
    ]);
    expect(await c.getReleases("en:The Yellow Wall Paper", { languages: ["fr"] })).toEqual([]);
  });

  it("gives ws-export's EPUB 3 of the whole work, which passes the file safety gate, asking ws-export once", async () => {
    const fetch = replayFetch();
    const c = createWikisourceConnector({ fetch, clock: fakeClock() });
    const content = await c.getReleaseContent("en:The Yellow Wall Paper");
    expect(content).toEqual({
      kind: "text",
      format: "epub",
      url: "https://ws-export.wmcloud.org/?lang=en&page=The+Yellow+Wall+Paper&format=epub-3",
    });
    if (content.kind !== "text") return;
    const file = await c.fetchFile!(content.url);
    const checked = checkFile(new Uint8Array(await file.arrayBuffer()), "epub", DEFAULT_FILE_LIMITS);
    expect(checked.ok).toBe(true);
    expect(fetch.requests.filter((r) => r.url.startsWith("https://ws-export."))).toHaveLength(1);
  });

  it("takes ws-export's 404 page for a work it can't export as no such Release", async () => {
    await expect(connector().getReleaseContent("en:No Such Work 000")).rejects.toBeInstanceOf(ReleaseNotFoundError);
    await expect(connector().getReleaseContent("en:The Yellow Wall Paper/Part 1")).rejects.toBeInstanceOf(ReleaseNotFoundError);
  });

  it("searches with two requests: the hits with their content and categories, then their Index pages", async () => {
    const fetch = replayFetch();
    const listings = await createWikisourceConnector({ fetch, clock: fakeClock() }).search({ text: "yellow wallpaper" });
    expect(listings.map((l) => l.id)).toContain("en:The Yellow Wall Paper");
    expect(fetch.requests).toHaveLength(2);
  });

  it("asks for the works a search answer left without their wikitext, so it still lists only complete works", async () => {
    // The API cuts a long answer short, leaving pages without their revisions; here none of the hits has its wikitext.
    const replay = replayFetch();
    const fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const response = await replay(input, init);
      if (!String(input).includes("generator=search")) return response;
      const answer = (await response.json()) as { query: { pages: { revisions?: unknown }[] } };
      for (const page of answer.query.pages) delete page.revisions;
      return Response.json(answer);
    };
    const ids = (await createWikisourceConnector({ fetch, clock: fakeClock() }).search({ text: "yellow wallpaper" })).map(
      (l) => l.id,
    );
    expect(ids).toEqual(["en:The Yellow Wall Paper", "en:Quality Inns Intl., Inc. v. McDonald's Corp."]);
    expect(replay.requests.map((r) => new URL(r.url).searchParams.get("generator") ?? new URL(r.url).searchParams.get("prop"))).toEqual([
      "search",
      "revisions|categories|pageprops|info",
      "categories",
    ]);
  });

  it("starts at most one request a second, and answers again from what it kept", async () => {
    const clock = fakeClock();
    const fetch = timedFetch(clock, replayFetch());
    const c = createWikisourceConnector({ fetch, clock });
    await Promise.all([c.search({ text: "yellow wallpaper" }), c.getReleaseContent("en:The Yellow Wall Paper")]);
    expect(fetch.started).toHaveLength(3);
    for (let i = 1; i < fetch.started.length; i++) expect(fetch.started[i]! - fetch.started[i - 1]!).toBeGreaterThanOrEqual(1000);
    await c.search({ text: "yellow wallpaper" });
    await c.getReleaseContent("en:The Yellow Wall Paper");
    expect(fetch.started).toHaveLength(3);
  });

  it("waits out a short Retry-After and asks again", async () => {
    const clock = fakeClock();
    const replay = replayFetch();
    let refused = false;
    const fetch = timedFetch(clock, async (input, init) => {
      if (refused) return replay(input, init);
      refused = true;
      return tooManyRequests(3);
    });
    const listings = await createWikisourceConnector({ fetch, clock }).search({ text: "yellow wallpaper" });
    expect(listings.map((l) => l.id)).toContain("en:The Yellow Wall Paper");
    expect(fetch.started[1]! - fetch.started[0]!).toBeGreaterThanOrEqual(3000);
  });

  it("reports itself unavailable when rate limited for longer than is worth waiting, and keeps to the Retry-After", async () => {
    const clock = fakeClock();
    const replay = replayFetch();
    let refused = false;
    const fetch = timedFetch(clock, async (input, init) => {
      if (refused) return replay(input, init);
      refused = true;
      return tooManyRequests(32);
    });
    const c = createWikisourceConnector({ fetch, clock });
    const error = await c.search({ text: "yellow wallpaper" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WikisourceUnavailableError);
    expect(error).toMatchObject({ statusCode: 503 });
    expect(fetch.started).toHaveLength(1);
    // Its next request waits until Wikisource said it may ask again.
    await c.search({ text: "yellow wallpaper" });
    expect(fetch.started[1]! - fetch.started[0]!).toBeGreaterThanOrEqual(32_000);
  });

  it("sends a generic User-Agent, with a contact only when one is set", async () => {
    const plain = replayFetch();
    await createWikisourceConnector({ fetch: plain, clock: fakeClock() }).search({ text: "yellow wallpaper" });
    expect(new Set(plain.requests.map((r) => r.userAgent))).toEqual(new Set(["GlobalReader/0.1 (personal reading app)"]));
    const withContact = replayFetch();
    await createWikisourceConnector({ fetch: withContact, clock: fakeClock(), contact: "https://example.org/me" }).search({
      text: "yellow wallpaper",
    });
    expect(withContact.requests[0]!.userAgent).toBe("GlobalReader/0.1 (personal reading app; https://example.org/me)");
  });
});
