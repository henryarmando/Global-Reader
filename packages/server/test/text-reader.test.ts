// Test point 1: what the text reader needs from the server API: its settings,
// synced across devices, and Reading Positions in a Text Chapter.
import { afterEach, describe, expect, it } from "vitest";
import { createStandInConnector } from "../src/index";
import { titlePathOf } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const DEFAULTS = {
  mode: "paged",
  font: "Literata",
  textSize: 18,
  lineSpacing: 1.5,
  margins: 2,
  theme: "light",
};

describe("Text reader settings", () => {
  it("start as Literata, paged and light, and sync to every device once changed", async () => {
    server = await startTestServer();
    const phone = await server.logIn();
    const pc = await server.logIn();
    expect(await (await server.fetch("/api/preferences", { token: pc })).json()).toMatchObject({
      textReader: DEFAULTS,
    });

    const changed = { mode: "scroll", font: "Atkinson Hyperlegible", textSize: 24, lineSpacing: 1.8, margins: 3.5, theme: "sepia" };
    const set = await server.fetch("/api/preferences", { method: "PATCH", token: phone, json: { textReader: changed } });
    expect(set.status).toBe(200);

    server = await server.restart();
    expect(await (await server.fetch("/api/preferences", { token: pc })).json()).toMatchObject({ textReader: changed });
  });

  it("refuses settings out of range or of the wrong kind", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    for (const bad of [
      { ...DEFAULTS, theme: "neon" },
      { ...DEFAULTS, mode: "spiral" },
      { ...DEFAULTS, font: "Comic Sans" },
      { ...DEFAULTS, textSize: 4 },
      { ...DEFAULTS, textSize: "big" },
      { ...DEFAULTS, lineSpacing: 9 },
      { ...DEFAULTS, margins: -1 },
      { theme: "dark" },
    ]) {
      const res = await server.fetch("/api/preferences", { method: "PATCH", token, json: { textReader: bad } });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(await (await server.fetch("/api/preferences", { token })).json()).toMatchObject({ textReader: DEFAULTS });
  });
});

/** One Source "a" with the Book "Salt Roads" (Listing "sr"), two EPUB Text Chapters. */
function saltRoads() {
  const chapter = (n: number) => ({
    id: `sr-${n}`,
    listingId: "sr",
    chapter: { number: n },
    language: "en",
    publishedAt: new Date(Date.UTC(2024, 0, n)).toISOString(),
  });
  return createStandInConnector({
    catalogue: {
      source: { id: "a", name: "Source a" },
      mediaTypes: ["Book"],
      listings: [
        { id: "sr", title: "Salt Roads", alternateTitles: [], mediaType: "Book", authors: ["Ana Ruiz"], contentRating: "Safe", genres: [], status: "Completed" },
      ],
      releases: [chapter(1), chapter(2)],
      contents: {},
    },
  });
}

/** The API path of "Salt Roads", as search gives it. */
const titlePath = async () => titlePathOf(server!, await server!.logIn(), "Salt Roads");

describe("Reading Position in a Text Chapter", () => {
  const save = async (token: string, releaseId: string, location: unknown, minute: number) =>
    server!.fetch(`${await titlePath()}/reading-position`, {
      method: "PUT",
      token,
      json: { sourceId: "a", releaseId, location, updatedAt: new Date(Date.UTC(2024, 5, 1, 12, minute)).toISOString() },
    });

  const readChapters = async (token: string) => {
    const res = await server!.fetch(`${await titlePath()}/chapters?sort=oldest`, { token });
    const { chapters } = (await res.json()) as { chapters: { chapter: { number: number }; read: boolean }[] };
    return chapters.filter((e) => e.read).map((e) => e.chapter.number);
  };

  it("is kept as a spot in the text, and marks the Chapter read once I reach its end", async () => {
    server = await startTestServer({ connectors: [saltRoads()] });
    const token = await server.logIn();

    expect((await save(token, "sr-1", { kind: "text", locator: "3:1250" }, 0)).status).toBe(200);
    const res = await server.fetch(`${await titlePath()}/reading-position`, { token });
    expect(await res.json()).toMatchObject({
      position: { chapter: { number: 1 }, releaseId: "sr-1", location: { kind: "text", locator: "3:1250" } },
    });
    expect(await readChapters(token)).toEqual([]);

    expect((await save(token, "sr-1", { kind: "text", locator: "7:80", atEnd: true }, 1)).status).toBe(200);
    expect(await readChapters(token)).toEqual([1]);
  });

  it("keeps how far through the Chapter's text the spot is, for the Title page to show", async () => {
    server = await startTestServer({ connectors: [saltRoads()] });
    const token = await server.logIn();

    expect((await save(token, "sr-1", { kind: "text", locator: "3:1250", progress: 0.42 }, 0)).status).toBe(200);
    const res = await server.fetch(`${await titlePath()}/reading-position`, { token });
    expect(await res.json()).toMatchObject({ position: { location: { kind: "text", locator: "3:1250", progress: 0.42 } } });
  });

  it("refuses a text location that isn't a section and offset", async () => {
    server = await startTestServer({ connectors: [saltRoads()] });
    const token = await server.logIn();
    for (const location of [
      { kind: "text", locator: "page 4" },
      { kind: "text", locator: "-1:0" },
      { kind: "text", locator: "2:1.5" },
      { kind: "text", locator: "2:10", atEnd: "yes" },
      { kind: "text", locator: "2:10", progress: 1.5 },
      { kind: "text", locator: "2:10", progress: "half" },
    ]) {
      expect((await save(token, "sr-1", location, 0)).status, JSON.stringify(location)).toBe(400);
    }
  });
});
