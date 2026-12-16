import { describe, expect, it } from "vitest";
import { createGutenbergConnector } from "../../src/index";
import { fakeClock, timedFetch } from "../support/fake-clock";
import { describeConnectorContract } from "./contract";
import { replayFetch } from "./gutenberg/replay";

// Saved real responses: a trimmed copy of the catalogue and the RDF of book #84 (Frankenstein).
describeConnectorContract("Project Gutenberg", {
  connector: () => createGutenbergConnector({ fetch: replayFetch(), clock: fakeClock() }),
  query: "frankenstein",
  expectedListingId: "84",
  mediaType: "Book",
  releases: { listingId: "84", language: "en" },
});

describe("Project Gutenberg Connector", () => {
  const connector = () => createGutenbergConnector({ fetch: replayFetch(), clock: fakeClock() });

  it("waits 2 seconds between requests, as Project Gutenberg asks of automated tools", async () => {
    const clock = fakeClock();
    const fetch = timedFetch(clock, replayFetch());
    const gutenberg = createGutenbergConnector({ fetch, clock });
    await Promise.all([gutenberg.getListingDetails("84"), gutenberg.getListingDetails("1342")]);
    expect(fetch.started).toHaveLength(3);
    for (let i = 1; i < fetch.started.length; i++) expect(fetch.started[i]! - fetch.started[i - 1]!).toBeGreaterThanOrEqual(2000);
  });

  it("names authors first name first, without dates, and leaves out illustrators and translators", async () => {
    const byId = new Map((await connector().search({ text: "frankenstein" })).map((l) => [l.id, l]));
    expect(byId.get("84")!.authors).toEqual(["Mary Wollstonecraft Shelley"]);
    expect(byId.get("62404")!.authors).toEqual(["Mary Wollstonecraft Shelley"]);
    const [quijote] = await connector().search({ text: "quijote" });
    expect(quijote!.authors).toEqual(["Miguel de Cervantes Saavedra"]);
    const [eyre] = await connector().search({ text: "jane eyre" });
    expect(eyre!.authors).toEqual(["Charlotte Brontë"]);
  });

  it("names each book's language in search, as its one Release will be in it", async () => {
    const [quijote] = await connector().search({ text: "quijote" });
    expect(quijote!.languages).toEqual(["es"]);
    const [eyre] = await connector().search({ text: "jane eyre" });
    expect(eyre!.languages).toEqual(["en"]);
  });

  it("maps the catalogue's subjects and categories onto Genres", async () => {
    expect((await connector().getListingDetails("84")).genres).toEqual(["Science Fiction", "Horror"]);
    expect((await connector().getListingDetails("1342")).genres).toEqual(["Romance"]);
    expect((await connector().getListingDetails("1661")).genres).toEqual(["Mystery"]);
  });

  it("gives a book's summary and cover from its catalogue record", async () => {
    const details = await connector().getListingDetails("84");
    expect(details.description).toMatch(/^"Frankenstein; Or, The Modern Prometheus" by Mary Wollstonecraft Shelley is a Gothic novel/);
    expect(details.coverUrl).toBe("https://www.gutenberg.org/cache/epub/84/pg84.cover.medium.jpg");
    expect(details.status).toBe("Completed");
    expect(details.contentRating).toBe("Safe");
  });

  it("offers the short title as an alternate title and keeps titles on one line", async () => {
    expect((await connector().getListingDetails("84")).alternateTitles).toEqual(["Frankenstein"]);
    expect((await connector().getListingDetails("1260")).alternateTitles).toEqual(["Jane Eyre"]);
    // Search Listings carry it too, since search combines Listings into Titles by them.
    const found = new Map((await connector().search({ text: "frankenstein" })).map((l) => [l.id, l]));
    expect(found.get("84")!.alternateTitles).toEqual(["Frankenstein"]);
    const [bill] = await connector().search({ text: "bill of rights" });
    expect(bill!.title).toBe(
      "The United States Bill of Rights: The Ten Original Amendments to the Constitution of the United States",
    );
  });

  it("offers a book as one Text Chapter whose content is its EPUB", async () => {
    const c = connector();
    const releases = await c.getReleases("84");
    expect(releases).toHaveLength(1);
    expect(releases[0]).toMatchObject({ language: "en", publishedAt: "1993-10-01T00:00:00.000Z" });
    expect(await c.getReleaseContent(releases[0]!.id)).toEqual({
      kind: "text",
      format: "epub",
      url: "https://www.gutenberg.org/cache/epub/84/pg84-images-3.epub",
    });
  });

  it("finds only books, not audio books, and finds them by author", async () => {
    const ids = (await connector().search({ text: "shelley frankenstein" })).map((l) => l.id);
    expect(ids.sort()).toEqual(["41445", "62404", "84"]);
  });

  it("gives a book in several languages in whichever of them is asked for", async () => {
    const c = connector();
    expect((await c.getReleases("1981", { languages: ["fr"] }))[0]!.language).toBe("fr");
    expect((await c.getReleases("1981", { languages: ["en"] }))[0]!.language).toBe("en");
    expect(await c.getReleases("1981", { languages: ["de"] })).toEqual([]);
  });

  it("downloads the catalogue once, not once per search", async () => {
    const fetch = replayFetch();
    const c = createGutenbergConnector({ fetch });
    await c.search({ text: "frankenstein" });
    await c.search({ text: "pride" });
    await c.getListingDetails("1342");
    expect(fetch.requests.filter((url) => url.endsWith("pg_catalog.csv.gz"))).toHaveLength(1);
    expect(fetch.requests.some((url) => url.includes("/ebooks/search"))).toBe(false);
  });
});
