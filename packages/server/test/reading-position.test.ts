// Test point 1: the Reading Position, saved and synced through the server API.
import { afterEach, describe, expect, it } from "vitest";
import { createStandInConnector, type StandInCatalogue } from "../src/index";
import { titlePathOf } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

type RawRelease = StandInCatalogue["releases"][number];

function release(id: string, number: number, group: string, language = "en", day = number): RawRelease {
  return {
    id,
    listingId: "hl",
    chapter: { number },
    language,
    scanlationGroup: { id: group, name: `Group ${group}` },
    publishedAt: new Date(Date.UTC(2024, 0, day)).toISOString(),
  };
}

/** One Source "a" with the Title "Hollow Lantern" (Listing "hl"). */
function hollowLantern(releases: RawRelease[]) {
  return createStandInConnector({
    catalogue: {
      source: { id: "a", name: "Source a" },
      mediaTypes: ["Manga"],
      listings: [
        {
          id: "hl",
          title: "Hollow Lantern",
          alternateTitles: [],
          mediaType: "Manga",
          authors: ["Mira Oka"],
          contentRating: "Safe",
          genres: [],
          status: "Ongoing",
        },
      ],
      releases,
      contents: {},
    },
  });
}

/** The API path of "Hollow Lantern", as search gives it. */
const titlePath = async () => titlePathOf(server!, await server!.logIn(), "Hollow Lantern");

const at = (minute: number) => new Date(Date.UTC(2024, 5, 1, 12, minute)).toISOString();

function position(releaseId: string, index: number, pageCount: number, updatedAt: string) {
  return { sourceId: "a", releaseId, location: { kind: "page", index, pageCount }, updatedAt };
}

async function save(token: string, body: unknown) {
  return server!.fetch(`${await titlePath()}/reading-position`, { method: "PUT", token, json: body });
}

async function load(token: string) {
  const res = await server!.fetch(`${await titlePath()}/reading-position`, { token });
  expect(res.status).toBe(200);
  return ((await res.json()) as { position: unknown }).position;
}

describe("Reading Position", () => {
  it("comes with the Title's Media Type, known without asking any Source, so a reader opened cold reads in the right order", async () => {
    const connector = hollowLantern([release("r1", 1, "g1")]);
    let asked = 0;
    server = await startTestServer({
      connectors: [
        {
          ...connector,
          getListingDetails: (id, signal) => {
            asked++;
            return connector.getListingDetails(id, signal);
          },
        },
      ],
    });
    const token = await server.logIn();
    const res = await server.fetch(`${await titlePath()}/reading-position`, { token });
    expect(await res.json()).toEqual({ position: null, mediaType: "Manga" });
    expect(asked).toBe(0);
  });

  it("has none until I read, then remembers the Chapter, Release and page, even after a restart", async () => {
    server = await startTestServer({ connectors: [hollowLantern([release("r1", 1, "g1"), release("r2", 2, "g1")])] });
    const token = await server.logIn();
    expect(await load(token)).toBeNull();

    const res = await save(token, position("r2", 3, 10, at(0)));
    expect(res.status).toBe(200);

    const expected = {
      sourceId: "a",
      releaseId: "r2",
      chapter: { number: 2 },
      location: { kind: "page", index: 3, pageCount: 10 },
      updatedAt: at(0),
    };
    expect(await load(token)).toMatchObject(expected);
    server = await server.restart();
    expect(await load(await server.logIn())).toMatchObject(expected);
  });

  it("keeps the most recent update when two devices disagree, whatever order they arrive in", async () => {
    server = await startTestServer({
      connectors: [hollowLantern([release("r1", 1, "g1"), release("r2", 2, "g1"), release("r3", 3, "g1")])],
    });
    const phone = await server.logIn();
    const pc = await server.logIn();

    await save(pc, position("r3", 5, 10, at(30)));
    // The phone was offline and sends an older reading late: it doesn't move me backwards.
    const late = await save(phone, position("r1", 9, 10, at(10)));
    expect(late.status).toBe(200);
    expect(await late.json()).toMatchObject({ position: { releaseId: "r3", location: { index: 5 }, updatedAt: at(30) } });
    expect(await load(pc)).toMatchObject({ releaseId: "r3", location: { index: 5 } });

    // A newer reading wins, even one further back in the Title.
    await save(phone, position("r2", 0, 10, at(45)));
    expect(await load(pc)).toMatchObject({ releaseId: "r2", chapter: { number: 2 }, location: { index: 0 }, updatedAt: at(45) });
  });

  it("makes the Scanlation Group of the last Release I read the Title's preferred group", async () => {
    server = await startTestServer({
      connectors: [
        hollowLantern([
          release("old-1", 1, "old", "en", 1),
          release("new-1", 1, "new", "en", 5),
          release("old-2", 2, "old", "en", 2),
          release("new-2", 2, "new", "en", 6),
        ]),
      ],
    });
    const token = await server.logIn();
    const chosenGroups = async () => {
      const res = await server!.fetch(`${await titlePath()}/chapters`, { token });
      const { chapters } = (await res.json()) as { chapters: { chosen: { scanlationGroup: { id: string } } }[] };
      return chapters.map((e) => e.chosen.scanlationGroup.id);
    };
    expect(await chosenGroups()).toEqual(["new", "new"]);

    await save(token, position("old-1", 0, 10, at(0)));

    expect(await chosenGroups()).toEqual(["old", "old"]);

    // Once I pick a group myself, reading another group's Release no longer changes it.
    await server.fetch(`${await titlePath()}/preferred-group`, { method: "PUT", token, json: { scanlationGroupId: "new" } });
    await save(token, position("old-2", 0, 10, at(5)));
    expect(await chosenGroups()).toEqual(["new", "new"]);
  });

  it("refuses a Reading Position that is malformed or names a Release the Title doesn't have", async () => {
    server = await startTestServer({ connectors: [hollowLantern([release("r1", 1, "g1")])] });
    const token = await server.logIn();

    expect((await save(token, { releaseId: "r1" })).status).toBe(400);
    expect((await save(token, position("r1", 4, 4, at(0)))).status).toBe(400);
    expect((await save(token, { ...position("r1", 0, 4, at(0)), updatedAt: "yesterday" })).status).toBe(400);
    expect((await save(token, position("nope", 0, 4, at(0)))).status).toBe(404);
    expect((await server.fetch(`${await titlePath()}/reading-position`)).status).toBe(401);
    expect(await load(token)).toBeNull();
  });

  it("marks a Chapter read in the Chapter List once I reach its last page, on any device", async () => {
    server = await startTestServer({
      connectors: [
        hollowLantern([release("r1", 1, "g1"), release("r2", 2, "g1"), release("r3", 3, "g1"), release("r4", 4, "g1")]),
      ],
    });
    const phone = await server.logIn();
    const pc = await server.logIn();
    const readChapters = async () => {
      const res = await server!.fetch(`${await titlePath()}/chapters?sort=newest`, { token: pc });
      const { chapters } = (await res.json()) as { chapters: { chapter: { number: number }; read: boolean }[] };
      return chapters.filter((e) => e.read).map((e) => e.chapter.number);
    };
    expect(await readChapters()).toEqual([]);

    await save(pc, position("r1", 9, 10, at(0)));
    await save(pc, position("r2", 3, 10, at(5)));
    await save(pc, position("r4", 0, 10, at(20)));
    // The phone finished Chapter 3 earlier but reports late: it still counts as read.
    await save(phone, position("r3", 7, 8, at(10)));

    expect(await readChapters()).toEqual([3, 1]);
    expect(await load(pc)).toMatchObject({ releaseId: "r4" });
  });
});
