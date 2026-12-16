// Test point 1: a Title keeps its id however many of its Sources answer a search,
// so the Library, Reading Position and Chapter List always agree on it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createStandInConnector, type Connector, type StandInCatalogue } from "../src/index";
import { searchTitles } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

type RawListing = StandInCatalogue["listings"][number];
type RawRelease = StandInCatalogue["releases"][number];

const lantern = (id: string): RawListing => ({
  id,
  title: "Hollow Lantern",
  alternateTitles: [],
  mediaType: "Manga",
  authors: ["Mira Oka"],
  contentRating: "Safe",
  genres: [],
  status: "Ongoing",
});

const release = (id: string, listingId: string, number: number): RawRelease => ({
  id,
  listingId,
  chapter: { number },
  language: "en",
  scanlationGroup: { id: `g-${listingId}`, name: `Group ${listingId}` },
  publishedAt: new Date(Date.UTC(2024, 0, number)).toISOString(),
});

function source(id: string, listing: RawListing, releases: RawRelease[]): Connector {
  return createStandInConnector({
    catalogue: { source: { id, name: `Source ${id}` }, mediaTypes: ["Manga"], listings: [listing], releases, contents: {} },
  });
}

/** A Source whose search can be switched off, as when it is down or slow. */
function flaky(connector: Connector) {
  const state = { up: true };
  const wrapped: Connector = {
    ...connector,
    search: (query, signal) => (state.up ? connector.search(query, signal) : Promise.reject(new Error("down"))),
  };
  return { connector: wrapped, state };
}

const lanternIds = async (token: string) =>
  (await searchTitles(server!, token, "Hollow Lantern")).filter((t) => t.title === "Hollow Lantern").map((t) => t.id);

describe("Title identity", () => {
  it("keeps a Title's id when another Source starts answering, so the Library and Reading Position follow it", async () => {
    const b = flaky(source("b", lantern("hl-b"), [release("b2", "hl-b", 2)]));
    server = await startTestServer({ connectors: [source("a", lantern("hl"), [release("a1", "hl", 1)]), b.connector] });
    const token = await server.logIn();

    b.state.up = false;
    const [alone] = await lanternIds(token);
    expect((await server.fetch(`/api/library/${encodeURIComponent(alone!)}`, { method: "PUT", token, json: { status: "Reading" } })).status).toBe(200);

    b.state.up = true;
    const [together, ...others] = await lanternIds(token);
    expect(others).toEqual([]);
    expect(together).toBe(alone);

    // Reading Source b's Chapter is remembered for the Title the Library holds.
    const position = { sourceId: "b", releaseId: "b2", location: { kind: "page", index: 0, pageCount: 3 }, updatedAt: "2024-06-01T00:00:00.000Z" };
    const put = await server.fetch(`/api/titles/${encodeURIComponent(together!)}/reading-position`, { method: "PUT", token, json: position });
    expect(put.status).toBe(200);
    const item = await (await server.fetch(`/api/library/${encodeURIComponent(alone!)}`, { token })).json();
    expect(item).toMatchObject({ item: { status: "Reading", position: { sourceId: "b", releaseId: "b2" } } });

    // A search where Source b is down again still finds the same Title, with b's Chapters.
    b.state.up = false;
    expect(await lanternIds(token)).toEqual([alone]);
    const list = await (await server.fetch(`/api/titles/${encodeURIComponent(alone!)}/chapters`, { token })).json();
    expect((list as { chapters: { chosen: { id: string } }[] }).chapters.map((e) => e.chosen.id)).toEqual(["a1", "b2"]);
  });

  it("joins two Titles first found apart, keeping the older id working", async () => {
    const a = flaky(source("a", lantern("hl"), [release("a1", "hl", 1)]));
    const b = flaky(source("b", lantern("hl-b"), [release("b2", "hl-b", 2)]));
    server = await startTestServer({ connectors: [a.connector, b.connector] });
    const token = await server.logIn();

    b.state.up = false;
    const [fromA] = await lanternIds(token);
    await server.fetch(`/api/library/${encodeURIComponent(fromA!)}`, { method: "PUT", token, json: { status: "On Hold" } });
    b.state.up = true;
    a.state.up = false;
    const [fromB] = await lanternIds(token);
    expect(fromB).not.toBe(fromA);

    a.state.up = true;
    const joined = await lanternIds(token);
    expect(joined).toHaveLength(1);
    for (const id of [fromA!, fromB!]) {
      const title = await (await server.fetch(`/api/titles/${encodeURIComponent(id)}`, { token })).json();
      expect((title as { sources: { listingId: string }[] }).sources.map((s) => s.listingId).sort()).toEqual(["hl", "hl-b"]);
      const item = await (await server.fetch(`/api/library/${encodeURIComponent(id)}`, { token })).json();
      expect(item).toMatchObject({ item: { titleId: joined[0], status: "On Hold" } });
    }
    const library = (await (await server.fetch("/api/library", { token })).json()) as { items: unknown[] };
    expect(library.items).toHaveLength(1);

    // What a device keeps under either id (its downloads) can learn the id the Title has now.
    const query = [fromA!, fromB!, "never-given-out"].map((id) => `id=${encodeURIComponent(id)}`).join("&");
    const ids = await server.fetch(`/api/title-ids?${query}`, { token });
    expect(ids.status).toBe(200);
    expect(await ids.json()).toEqual({
      titleIds: { [fromA!]: joined[0], [fromB!]: joined[0], "never-given-out": null },
    });
    expect((await server.fetch(`/api/title-ids?${query}`)).status).toBe(401);
  });

  it("keeps Title ids across a restart and answers 404 for ids it never gave out", async () => {
    server = await startTestServer({ connectors: [source("a", lantern("hl"), [release("a1", "hl", 1)])] });
    const [before] = await lanternIds(await server.logIn());
    server = await server.restart();
    const token = await server.logIn();
    expect((await server.fetch(`/api/titles/${encodeURIComponent(before!)}`, { token })).status).toBe(200);
    expect(await lanternIds(token)).toEqual([before]);
    expect((await server.fetch("/api/titles/never-given-out", { token })).status).toBe(404);
    expect((await server.fetch(`/api/titles/${encodeURIComponent("a:hl")}`, { token })).status).toBe(404);
  });

  it("keeps a series and its separate one-shot apart, so the Library shows the series search showed", async () => {
    server = await startTestServer({ connectors: [ruriSource()] });
    const token = await server.logIn();

    const titles = (await searchTitles(server, token, "Ruri Dragon")).map((t) => t.title).sort();
    expect(titles).toEqual(["Ruri Dragon (Oneshot)", "RuriDragon"]);

    const { id } = (await searchTitles(server, token, "Ruri Dragon")).find((t) => t.title === "RuriDragon")!;
    const added = await server.fetch(`/api/library/${encodeURIComponent(id)}`, { method: "PUT", token, json: {} });
    expect(added.status).toBe(200);
    const library = (await (await server.fetch("/api/library", { token })).json()) as { items: { title: { title: string } }[] };
    expect(library.items.map((i) => i.title.title)).toEqual(["RuriDragon"]);
  });

  it("splits a series and one-shot an older version joined, leaving the Library item on the series", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "global-reader-test-"));
    try {
      // What an older version left behind: both Listings in one Title, its Library item showing the one-shot.
      server = await startTestServer({ dataDir, connectors: [ruriSource()] });
      const token = await server.logIn();
      const [oneshotTitle, seriesTitle] = ["Ruri Dragon (Oneshot)", "RuriDragon"].map(
        async (name) => (await searchTitles(server!, token, "Ruri Dragon")).find((t) => t.title === name)!.id,
      );
      const [oneshotId, seriesId] = [await oneshotTitle!, await seriesTitle!];
      await server.fetch(`/api/library/${encodeURIComponent(oneshotId)}`, { method: "PUT", token, json: { status: "Reading" } });
      await server.close();
      const db = new DatabaseSync(join(dataDir, "global-reader.sqlite"));
      db.prepare("UPDATE title_listings SET title_id = ? WHERE title_id = ?").run(oneshotId, seriesId);
      db.prepare("DELETE FROM titles WHERE id = ?").run(seriesId);
      const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
      db.exec(`PRAGMA user_version = ${version - 1}`);
      db.close();

      server = await startTestServer({ dataDir, connectors: [ruriSource()] });
      const again = await server.logIn();
      const titles = await searchTitles(server, again, "Ruri Dragon");
      expect(titles.map((t) => t.title).sort()).toEqual(["Ruri Dragon (Oneshot)", "RuriDragon"]);
      // The Library item stays with the Title id it had, which is now the series alone.
      expect(titles.find((t) => t.title === "RuriDragon")!.id).toBe(oneshotId);
      const library = (await (await server.fetch("/api/library", { token: again })).json()) as {
        items: { titleId: string; status: string; title: { title: string; coverUrl?: string } }[];
      };
      expect(library.items).toMatchObject([{ titleId: oneshotId, status: "Reading", title: { title: "RuriDragon" } }]);
      expect(library.items[0]!.title.coverUrl).toBeUndefined();

      // Opening the Title page brings the Library item up to date with what the page shows.
      const page = (await (await server.fetch(`/api/titles/${encodeURIComponent(oneshotId)}`, { token: again })).json()) as {
        title: string;
        coverUrl?: string;
      };
      const after = (await (await server.fetch("/api/library", { token: again })).json()) as typeof library;
      expect(after.items[0]!.title).toMatchObject({ title: page.title, coverUrl: page.coverUrl });
    } finally {
      await server?.close();
      server = undefined;
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

/** A series and its separate one-shot on one Source, sharing an alternate title, author and Media Type. */
function ruriSource(): Connector {
  const series: RawListing = {
    ...lantern("ruri"),
    title: "RuriDragon",
    alternateTitles: ["Ruri Dragon"],
    authors: ["Shindou Masaoki"],
    coverColour: "#3366cc",
  };
  const oneshot: RawListing = {
    ...lantern("ruri-oneshot"),
    title: "Ruri Dragon (Oneshot)",
    alternateTitles: ["Ruri Dragon"],
    authors: ["Shindou Masaoki"],
    status: "Completed",
    coverColour: "#cc3333",
  };
  // The one-shot comes first, as the Source may answer it first.
  return createStandInConnector({
    catalogue: {
      source: { id: "md", name: "Source md" },
      mediaTypes: ["Manga"],
      listings: [oneshot, series],
      releases: [release("o1", "ruri-oneshot", 1), release("s1", "ruri", 1), release("s2", "ruri", 2)],
      contents: {},
    },
  });
}
