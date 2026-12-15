// Test point 1: the Library, kept and synced through the server API.
import { afterEach, describe, expect, it } from "vitest";
import { createStandInConnector, type StandInCatalogue } from "../src/connectors/stand-in";
import { findTitle } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

type RawListing = StandInCatalogue["listings"][number];

function listing(id: string, title: string, mediaType: RawListing["mediaType"]): RawListing {
  return { id, title, alternateTitles: [], mediaType, authors: ["Ana Ito"], contentRating: "Safe", genres: [], status: "Ongoing" };
}

/** One Source "a" with a Manga, a Manhwa and a Book. */
function shelf() {
  return createStandInConnector({
    catalogue: {
      source: { id: "a", name: "Source a" },
      mediaTypes: ["Manga", "Manhwa", "Book"],
      listings: [listing("m", "Moth Harbour", "Manga"), listing("w", "Willow Line", "Manhwa"), listing("b", "Bramble Book", "Book")],
      releases: [
        { id: "m1", listingId: "m", chapter: { number: 1 }, language: "en", scanlationGroup: { id: "g", name: "G" }, publishedAt: "2024-01-01T00:00:00.000Z" },
        { id: "m2", listingId: "m", chapter: { number: 2 }, language: "en", scanlationGroup: { id: "g", name: "G" }, publishedAt: "2024-01-02T00:00:00.000Z" },
      ],
      contents: {},
    },
  });
}

const NAMES: Record<string, string> = { m: "Moth Harbour", w: "Willow Line", b: "Bramble Book" };
/** The id search gives the Title of one of the shelf's Listings; an unknown Listing gets an id never given out. */
const id = async (listingId: string) =>
  NAMES[listingId] ? (await findTitle(server!, await server!.logIn(), NAMES[listingId])).id : `never-given-out-${listingId}`;
const entryPath = async (listingId: string) => `/api/library/${encodeURIComponent(await id(listingId))}`;

interface Entry {
  titleId: string;
  status: string;
  title: { title: string; mediaType: string };
  position: { releaseId: string; location: unknown } | null;
}

async function library(token: string, query = ""): Promise<Entry[]> {
  const res = await server!.fetch(`/api/library${query}`, { token });
  expect(res.status).toBe(200);
  return ((await res.json()) as { entries: Entry[] }).entries;
}

const add = async (token: string, listingId: string, status?: string) =>
  server!.fetch(await entryPath(listingId), { method: "PUT", token, json: status === undefined ? {} : { status } });

describe("Library", () => {
  it("adds and removes Titles, and keeps them after a restart", async () => {
    server = await startTestServer({ connectors: [shelf()] });
    const token = await server.logIn();
    expect(await library(token)).toEqual([]);

    expect((await add(token, "m")).status).toBe(200);
    expect((await add(token, "w")).status).toBe(200);
    expect((await library(token)).map((e) => e.title.title).sort()).toEqual(["Moth Harbour", "Willow Line"]);
    expect(await library(token)).toContainEqual(
      expect.objectContaining({ titleId: await id("m"), status: "Plan to Read", title: expect.objectContaining({ mediaType: "Manga" }) }),
    );

    expect((await server.fetch(await entryPath("m"), { method: "DELETE", token })).status).toBe(204);
    server = await server.restart();
    expect((await library(await server.logIn())).map((e) => e.title.title)).toEqual(["Willow Line"]);
  });

  it("sets a Reading Status, from any device", async () => {
    server = await startTestServer({ connectors: [shelf()] });
    const phone = await server.logIn();
    const pc = await server.logIn();
    await add(phone, "m", "Reading");
    expect(await library(pc)).toMatchObject([{ titleId: await id("m"), status: "Reading" }]);

    for (const status of ["Completed", "On Hold", "Dropped", "Plan to Read"]) {
      expect((await add(pc, "m", status)).status).toBe(200);
      expect(await library(phone)).toMatchObject([{ status }]);
    }
  });

  it("filters by Media Type and Reading Status", async () => {
    server = await startTestServer({ connectors: [shelf()] });
    const token = await server.logIn();
    await add(token, "m", "Reading");
    await add(token, "w", "Completed");
    await add(token, "b", "Reading");
    const titles = async (query: string) => (await library(token, query)).map((e) => e.title.title).sort();

    expect(await titles("?mediaType=Manga")).toEqual(["Moth Harbour"]);
    expect(await titles("?mediaType=Manga&mediaType=Book")).toEqual(["Bramble Book", "Moth Harbour"]);
    expect(await titles("?status=Reading")).toEqual(["Bramble Book", "Moth Harbour"]);
    expect(await titles("?status=Reading&mediaType=Manhwa")).toEqual([]);
    expect(await titles("?status=Completed&mediaType=Manhwa")).toEqual(["Willow Line"]);
  });

  it("gives each Title its Reading Position, to continue reading where I stopped", async () => {
    server = await startTestServer({ connectors: [shelf()] });
    const token = await server.logIn();
    await add(token, "m", "Reading");
    expect(await library(token, "?status=Reading")).toMatchObject([{ position: null }]);

    const position = { sourceId: "a", releaseId: "m2", location: { kind: "page", index: 1, pageCount: 4 }, updatedAt: "2024-06-01T00:00:00.000Z" };
    await server.fetch(`/api/titles/${encodeURIComponent(await id("m"))}/reading-position`, { method: "PUT", token, json: position });

    expect(await library(token, "?status=Reading")).toMatchObject([
      { titleId: await id("m"), position: { sourceId: "a", releaseId: "m2", chapter: { number: 2 }, location: { index: 1 } } },
    ]);
    const one = await server.fetch(await entryPath("m"), { token });
    expect(await one.json()).toMatchObject({ entry: { status: "Reading", position: { releaseId: "m2" } } });
    expect(await (await server.fetch(await entryPath("w"), { token })).json()).toEqual({ entry: null });
  });

  it("refuses unknown Titles, unknown statuses and filters, and devices without a token", async () => {
    server = await startTestServer({ connectors: [shelf()] });
    const token = await server.logIn();

    expect((await add(token, "nope")).status).toBe(404);
    expect((await server.fetch("/api/library/not-a-title-id", { method: "PUT", token, json: {} })).status).toBe(404);
    expect((await add(token, "m", "Abandoned")).status).toBe(400);
    expect((await server.fetch("/api/library?status=Abandoned", { token })).status).toBe(400);
    expect((await server.fetch("/api/library?mediaType=Comic", { token })).status).toBe(400);
    expect((await server.fetch("/api/library")).status).toBe(401);
    expect((await server.fetch(await entryPath("m"), { method: "PUT", json: {} })).status).toBe(401);
    expect(await library(token)).toEqual([]);
  });
});
