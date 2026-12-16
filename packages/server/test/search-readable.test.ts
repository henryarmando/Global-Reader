// Test point 1: search marks Titles with nothing readable in my languages, through the server API.
// The mark comes from what search already has (the languages a Source's search answer names) or
// from Releases the server already keeps for the Chapter List; search never asks a Source for more.
import type { Title } from "@global-reader/domain";
import { afterEach, describe, expect, it } from "vitest";
import { createStandInConnector, type Connector, type StandInCatalogue } from "../src/index";
import { startTestServer, type TestServer } from "./support/test-server";
import { readSearch } from "./support/search-stream";
import { searchTitles, titlePathOf } from "./support/titles";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

type RawListing = StandInCatalogue["listings"][number];
type RawRelease = StandInCatalogue["releases"][number];

function manga(id: string, title: string): RawListing {
  return { id, title, alternateTitles: [], mediaType: "Manga", authors: [`${title} Author`], contentRating: "Safe", genres: [], status: "Ongoing" };
}

function rel(listingId: string, number: number, language: string, external?: RawRelease["external"]): RawRelease {
  return {
    id: `${listingId}-${number}-${language}${external ? "-official" : ""}`,
    listingId,
    chapter: { number },
    language,
    scanlationGroup: external ? { id: "official", name: external.platform } : { id: `g-${language}`, name: `Group ${language}` },
    publishedAt: new Date(Date.UTC(2025, 0, number)).toISOString(),
    ...(external ? { external } : {}),
  };
}

const MANGA_PLUS = { platform: "MANGA Plus", url: "https://example.org/manga-plus/1" };

/** A stand-in Source that counts how often it is asked for Releases, and can answer searches late. */
function source(id: string, listings: RawListing[], releases: RawRelease[], options: { answerAfter?: Promise<void> } = {}) {
  const inner = createStandInConnector({
    catalogue: {
      source: { id, name: `Source ${id}` },
      mediaTypes: ["Manga"],
      listings,
      releases,
      contents: Object.fromEntries(releases.filter((r) => !r.external).map((r) => [r.id, { kind: "image", pages: [{ url: `https://example.org/${r.id}/1.png` }] }])),
    },
  });
  const counted = {
    asked: 0,
    connector: {
      ...inner,
      async search(query, signal) {
        await options.answerAfter;
        return inner.search(query, signal);
      },
      async getReleases(listingId, opts) {
        counted.asked++;
        return inner.getReleases(listingId, opts);
      },
    } satisfies Connector as Connector,
  };
  return counted;
}

const marks = (titles: Title[]) => Object.fromEntries(titles.map((t) => [t.title, t.readableInMyLanguages]));
const names = (titles: Title[]) => titles.map((t) => t.title);

async function setPreferences(token: string, json: object) {
  const res = await server!.fetch("/api/preferences", { method: "PATCH", token, json });
  expect(res.status).toBe(200);
}

describe("Search results readable in my languages", () => {
  it("marks a Title with no Release in my languages from the search answer alone, without asking for any Releases", async () => {
    const a = source("a", [manga("song", "Tide Song"), manga("bell", "Tide Bell")], [rel("song", 1, "vi"), rel("bell", 1, "en")]);
    server = await startTestServer({ connectors: [a.connector] });
    const token = await server.logIn();

    const titles = await searchTitles(server, token, "tide");
    expect(marks(titles)).toEqual({ "Tide Bell": undefined, "Tide Song": false });
    expect(a.asked).toBe(0);
  });

  it("follows my languages", async () => {
    const a = source("a", [manga("song", "Tide Song")], [rel("song", 1, "vi")]);
    server = await startTestServer({ connectors: [a.connector] });
    const token = await server.logIn();
    await setPreferences(token, { languages: ["en", "vi"] });

    expect(marks(await searchTitles(server, token, "tide"))).toEqual({ "Tide Song": undefined });
  });

  it("uses the Releases kept from a Chapter List already seen, so a Title readable in my languages only on an official platform is marked, and asks nothing more", async () => {
    const a = source(
      "a",
      [manga("coral", "Reef Dragon"), manga("bell", "Reef Bell")],
      [rel("coral", 1, "en", MANGA_PLUS), rel("coral", 1, "vi"), rel("bell", 1, "en")],
    );
    server = await startTestServer({ connectors: [a.connector] });
    const token = await server.logIn();
    // The search answer names English for the official Release, so search alone can't tell.
    expect(marks(await searchTitles(server, token, "reef"))).toEqual({ "Reef Dragon": undefined, "Reef Bell": undefined });

    for (const name of ["Reef Dragon", "Reef Bell"]) {
      expect((await server.fetch(`${await titlePathOf(server, token, name)}/chapters`, { token })).status).toBe(200);
    }
    const asked = a.asked;
    expect(marks(await searchTitles(server, token, "reef"))).toEqual({ "Reef Dragon": false, "Reef Bell": true });

    // With official links shown, the official Release is something to read, as in the Chapter List.
    await setPreferences(token, { showOfficialLinks: true });
    expect(marks(await searchTitles(server, token, "reef"))).toEqual({ "Reef Dragon": true, "Reef Bell": true });
    expect(a.asked).toBe(asked);
  });

  it("puts Titles readable in my languages first only among equally good matches from the same Source", async () => {
    let answerB!: () => void;
    const a = source(
      "a",
      [manga("song", "Tide Song"), manga("echo", "Tide Song Echo"), manga("bell", "Tide Song Bell")],
      [rel("song", 1, "vi"), rel("echo", 1, "vi"), rel("bell", 1, "en")],
    );
    const b = source("b", [manga("drum", "Tide Song Drum")], [rel("drum", 1, "en")], {
      answerAfter: new Promise<void>((resolve) => (answerB = resolve)),
    });
    server = await startTestServer({ connectors: [a.connector, b.connector] });
    const token = await server.logIn();

    try {
      const res = await server.fetch(`/api/search?q=${encodeURIComponent("tide song")}`, { token });
      const stream = readSearch(res);
      const first = await stream.until((p) => p.sources.find((s) => s.source.id === "a")?.state === "answered");
      // The exact name stays first; the other names match alike, and the readable one comes before the unreadable one.
      expect(names(first.titles)).toEqual(["Tide Song", "Tide Song Bell", "Tide Song Echo"]);
      answerB();
      // Source B answered later: its Title follows Source A's, readable or not.
      expect(names((await stream.final()).titles)).toEqual(["Tide Song", "Tide Song Bell", "Tide Song Echo", "Tide Song Drum"]);
    } finally {
      answerB();
    }
  });

  it("never puts a readable Title before a better match by name that has nothing readable", async () => {
    const a = source(
      "a",
      // In the order Source A ranks them.
      [manga("bell", "Tide Song Bell"), manga("call", "Tide Song Call"), manga("echo", "Echo of the Tide Song"), manga("drift", "Song of the Drifting Tide")],
      [rel("bell", 1, "vi"), rel("call", 1, "en"), rel("echo", 1, "en"), rel("drift", 1, "en")],
    );
    server = await startTestServer({ connectors: [a.connector] });
    const token = await server.logIn();
    const titles = await (async () => {
      const res = await server!.fetch(`/api/search?q=${encodeURIComponent("tide song")}`, { token });
      return (await readSearch(res).final()).titles;
    })();
    expect(marks(titles)).toMatchObject({ "Tide Song Bell": false, "Echo of the Tide Song": undefined });
    // "Tide Song Bell" and "Tide Song Call" begin with the words asked for, "Echo of the Tide Song" only
    // has them inside, and "Song of the Drifting Tide" not even together: only "Tide Song Call", as good
    // a match, goes before the unreadable "Tide Song Bell"; the worse matches stay behind it.
    expect(names(titles)).toEqual(["Tide Song Call", "Tide Song Bell", "Echo of the Tide Song", "Song of the Drifting Tide"]);
  });
});
