import type { ReleaseContent } from "@global-reader/domain";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { defaultConnectors, ListingNotFoundError, ReleaseNotFoundError } from "../../src/index";
import { createInternetArchiveComicsConnector } from "../../src/connectors/internet-archive/comics";
import { fakeClock, timedFetch } from "../support/fake-clock";
import { startTestServer, type TestServer } from "../support/test-server";
import { describeConnectorContract } from "./contract";
import { CBZ_SAMPLE, replayFetch, type ReplayFetch } from "./internet-archive/replay";

// Saved real responses: allowlisted searches and every allowlisted item's /metadata record.
describeConnectorContract("Internet Archive comics", {
  connector: () => createInternetArchiveComicsConnector({ fetch: replayFetch(), clock: fakeClock() }),
  query: "barney google",
  expectedListingId: "barneygooglehisf0000debe_d8b9",
  mediaType: "Comic",
  releases: { listingId: "barneygooglehisf0000debe_d8b9", language: "en" },
});

const connector = (fetch: ReplayFetch = replayFetch()) =>
  createInternetArchiveComicsConnector({ fetch, clock: fakeClock() });

describe("Internet Archive comics Connector", () => {
  it("searches the allowlist itself, without asking archive.org", async () => {
    const fetch = replayFetch();
    const ids = async (text: string) => (await connector(fetch).search({ text })).map((l) => l.id).sort();
    expect(await ids("buster brown")).toEqual(["BusterBrownhisd00Outc", "myresolutionsbus00outc"]);
    expect(await ids("Barney Google")).toEqual(["barneygooglehisf0000debe_d8b9", "barneygooglespar0000debe"]);
    expect(await ids("outcault")).toEqual(["BusterBrownhisd00Outc", "myresolutionsbus00outc"]); // the cartoonist
    expect(await ids("cupples bringing")).toEqual(["McGillLibrary-132334-5275"]); // publisher and title words together
    expect(await ids("superman")).toEqual([]);
    expect(await ids("brow")).toEqual([]); // whole words, as archive.org matched them
    expect(fetch.requests).toEqual([]);
  });

  it("treats any id not on the allowlist as unknown without asking archive.org", async () => {
    const fetch = replayFetch();
    const c = connector(fetch);
    await expect(c.getListingDetails(CBZ_SAMPLE)).rejects.toBeInstanceOf(ListingNotFoundError);
    expect(await c.getReleases(CBZ_SAMPLE)).toEqual([]);
    await expect(c.getReleaseContent(CBZ_SAMPLE)).rejects.toBeInstanceOf(ReleaseNotFoundError);
    expect(fetch.requests).toEqual([]);
  });

  it("lists a book of strips as a Safe, completed Comic with its cartoonist and archive.org thumbnail", async () => {
    const byId = async (text: string) => new Map((await connector().search({ text })).map((l) => [l.id, l]));
    expect((await byId("buster brown")).get("BusterBrownhisd00Outc")).toEqual({
      id: "BusterBrownhisd00Outc",
      sourceId: "internet-archive-comics",
      title: "Buster Brown, his dog Tige and their troubles",
      alternateTitles: [],
      mediaType: "Comic",
      authors: ["Richard Felton Outcault"],
      coverUrl: "https://archive.org/services/img/BusterBrownhisd00Outc",
      contentRating: "Safe",
      status: "Completed",
    });
    expect((await byId("barney google")).get("barneygooglespar0000debe")!.authors).toEqual(["Billy De Beck"]);
  });

  it("gives a Listing's publisher, year and Genres from the library's catalogue record", async () => {
    const details = await connector().getListingDetails("barneygooglehisf0000debe_d8b9");
    expect(details.description).toContain("Published by Cupples and Leon Co., New York, 1923.");
    expect(details.genres).toEqual(["Comedy"]);
    expect((await connector().getListingDetails("highlightsofhist01mans")).genres).toEqual(["Historical", "Children's"]);
  });

  it("offers each book as one Chapter, dated by its publication year", async () => {
    const releases = await connector().getReleases("McGillLibrary-132334-5275");
    expect(releases).toEqual([
      {
        id: "McGillLibrary-132334-5275",
        sourceId: "internet-archive-comics",
        listingId: "McGillLibrary-132334-5275",
        chapter: { number: 1, title: "Bringing up father" },
        language: "en",
        publishedAt: "1930-01-01T00:00:00.000Z",
      },
    ]);
    expect(await connector().getReleases("McGillLibrary-132334-5275", { languages: ["fr"] })).toEqual([]);
  });

  it("reads a library scan from the PDF archive.org makes of it", async () => {
    expect(await connector().getReleaseContent("barneygooglehisf0000debe_d8b9")).toEqual({
      kind: "text",
      format: "pdf",
      url: "https://archive.org/download/barneygooglehisf0000debe_d8b9/barneygooglehisf0000debe_d8b9.pdf",
    });
  });

  it("reads an item from its uploaded CBZ when it has one", async () => {
    const c = createInternetArchiveComicsConnector({ fetch: replayFetch(), clock: fakeClock(), allowlist: cbzAllowlist });
    expect(await c.getReleaseContent(CBZ_SAMPLE)).toEqual({
      kind: "archive",
      format: "cbz",
      url: `https://archive.org/download/${CBZ_SAMPLE}/Super-Mystery-Comics_v02n04.cbz`,
    });
  });

  it("makes at most one request a second", async () => {
    const clock = fakeClock();
    const fetch = timedFetch(clock, replayFetch());
    const c = createInternetArchiveComicsConnector({ fetch, clock });
    await Promise.all([c.getListingDetails("skippyfromlife00cros"), c.getReleaseContent("barneygooglehisf0000debe_d8b9"), c.getReleases("BusterBrownhisd00Outc")]);
    expect(fetch.started).toHaveLength(3);
    for (let i = 1; i < fetch.started.length; i++) expect(fetch.started[i]! - fetch.started[i - 1]!).toBeGreaterThanOrEqual(1000);
  });

  it("asks archive.org about an item once when its details, Chapters and content are wanted together", async () => {
    // The Title page asks for details and the Chapter List at once, then the reader for content
    // and the file: one item's metadata answers them all, so none waits a second for the next slot.
    const fetch = replayFetch();
    const c = connector(fetch);
    await Promise.all([c.getListingDetails("BusterBrownhisd00Outc"), c.getReleases("BusterBrownhisd00Outc")]);
    await c.getReleaseContent("BusterBrownhisd00Outc");
    expect(fetch.requests).toEqual(["https://archive.org/metadata/BusterBrownhisd00Outc"]);
  });

  it("asks archive.org about an item again once what it said is 10 minutes old", async () => {
    const clock = fakeClock();
    const fetch = replayFetch();
    const c = createInternetArchiveComicsConnector({ fetch, clock });
    await c.getListingDetails("BusterBrownhisd00Outc");
    await clock.sleep(9 * 60_000);
    await c.getReleases("BusterBrownhisd00Outc");
    expect(fetch.requests).toHaveLength(1);
    await clock.sleep(60_000);
    await c.getReleases("BusterBrownhisd00Outc");
    expect(fetch.requests).toHaveLength(2);
  });

  it("is registered by default and can be switched off", () => {
    const ids = (env: NodeJS.ProcessEnv) => defaultConnectors(env).map((c) => c.source.id);
    expect(ids({})).toContain("internet-archive-comics");
    expect(ids({ GLOBAL_READER_INTERNET_ARCHIVE_COMICS: "0" })).not.toContain("internet-archive-comics");
  });
});

const cbzAllowlist = {
  items: [{ id: CBZ_SAMPLE, title: "Super Mystery Comics v2 #4", year: 1941, publisher: "Ace Magazines", library: "test", reason: "test only" }],
};

// archive.org's file downloads redirect to storage nodes this environment can't reach, so the
// files here are small generated ones served at the URLs the recorded metadata names.
describe("Internet Archive comics through the server", () => {
  let server: TestServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  async function contentOf(c: ReturnType<typeof createInternetArchiveComicsConnector>, releaseId: string) {
    server = await startTestServer({ connectors: [c] });
    const token = await server.logIn();
    const res = await server.fetch(`/api/sources/internet-archive-comics/releases/${releaseId}/content`, { token });
    expect(res.status).toBe(200);
    return (await res.json()) as ReleaseContent;
  }

  it("serves a library scan's PDF through the file safety gate", async () => {
    const pdf = strToU8("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
    const fetch = replayFetch({
      "https://archive.org/download/barneygooglehisf0000debe_d8b9/barneygooglehisf0000debe_d8b9.pdf": { body: pdf, contentType: "application/pdf" },
    });
    const content = await contentOf(connector(fetch), "barneygooglehisf0000debe_d8b9");
    expect(content).toMatchObject({ kind: "text", format: "pdf" });
    const file = await server!.fetch(content.kind === "text" ? content.url : "");
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/pdf");
  });

  it("serves an item's CBZ as ordinary pages", async () => {
    const png = (label: string) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...strToU8(`\0\0\0\rIHDR${label}`), ...new Array(32).fill(0)]);
    const cbz = zipSync({ "p1.png": png("one"), "p2.png": png("two") });
    const fetch = replayFetch({
      [`https://archive.org/download/${CBZ_SAMPLE}/Super-Mystery-Comics_v02n04.cbz`]: { body: cbz, contentType: "application/x-cbz" },
    });
    const c = createInternetArchiveComicsConnector({ fetch, clock: fakeClock(), allowlist: cbzAllowlist });
    const content = await contentOf(c, CBZ_SAMPLE);
    expect(content.kind).toBe("image");
    const pages = content.kind === "image" ? content.pages : [];
    expect(pages).toHaveLength(2);
    const page = await server!.fetch(pages[0]!.url);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("image/png");
  });
});
