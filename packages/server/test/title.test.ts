// Test point 1: the Title page and its merged Chapter List, through the server API.
import { afterEach, describe, expect, it } from "vitest";
import type { Release } from "@global-reader/domain";
import { createStandInConnector, type StandInCatalogue } from "../src/index";
import { titlePathOf } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

type Listing = StandInCatalogue["listings"][number];
type RawRelease = StandInCatalogue["releases"][number];

function source(id: string, listings: Listing[], releases: RawRelease[] = []) {
  return createStandInConnector({
    catalogue: { source: { id, name: `Source ${id}` }, mediaTypes: ["Manga"], listings, releases, contents: {} },
  });
}

function manga(id: string, overrides: Partial<Listing> = {}): Listing {
  return {
    id,
    title: "Hollow Lantern",
    alternateTitles: [],
    mediaType: "Manga",
    authors: ["Mira Oka"],
    contentRating: "Safe",
    genres: [],
    status: "Ongoing",
    ...overrides,
  };
}

/** The API path of "Hollow Lantern", the Title every test here reads, as search gives it. */
async function titlePath(): Promise<string> {
  return titlePathOf(server!, await server!.logIn(), "Hollow Lantern");
}

let releaseCount = 0;
/** A Release of listing "hl" with sensible defaults. */
function rel(
  number: number | undefined,
  group: string | undefined,
  day: number,
  extra: Partial<RawRelease> & { volume?: number; title?: string } = {},
): RawRelease {
  const { volume, title, ...rest } = extra;
  return {
    id: `r${++releaseCount}`,
    listingId: "hl",
    chapter: { number, volume, title },
    language: "en",
    scanlationGroup: group ? { id: group, name: `Group ${group}` } : undefined,
    publishedAt: new Date(Date.UTC(2024, 0, day)).toISOString(),
    ...rest,
  };
}

interface Row {
  kind: "chapter";
  chapter: { number?: number; volume?: number; title?: string };
  chosen: Release;
  alternatives: Release[];
  groupChanged: boolean;
}
interface Gap {
  kind: "gap";
  number: number;
  volume?: number;
}
interface OtherLanguage {
  kind: "other-language";
  chapter: { number?: number; volume?: number; title?: string };
  languages: string[];
}
interface ChapterListResponse {
  chapters: (Row | OtherLanguage | Gap)[];
  languages: string[];
  scanlationGroups: { id: string; name: string }[];
  sources: { id: string; name: string }[];
  unavailableSources: { id: string; name: string }[];
}

async function chapterList(query: string): Promise<ChapterListResponse> {
  const token = await server!.logIn();
  const res = await server!.fetch(`${await titlePath()}/chapters?${query}`, { token });
  expect(res.status).toBe(200);
  return (await res.json()) as ChapterListResponse;
}

/** Compact view: chapter number (or "gap n") and the chosen Release's group. */
function summary(list: ChapterListResponse): string[] {
  return list.chapters.map((e) =>
    e.kind === "gap"
      ? `gap ${e.number}`
      : e.kind === "other-language"
        ? `${e.chapter.number ?? e.chapter.title} only in ${e.languages.join("+")}`
        : `${e.chapter.number ?? e.chapter.title} ${e.chosen.scanlationGroup?.id ?? "-"}`,
  );
}

describe("Title page", () => {
  it("shows cover, description, authors, Genres, status, Content Rating and Sources merged across Listings", async () => {
    server = await startTestServer({
      connectors: [
        source("a", [
          manga("hl", {
            coverColour: "#123456",
            description: "A lantern that remembers.",
            genres: ["Fantasy"],
            status: "Unknown",
          }),
        ]),
        source("b", [
          manga("hl-b", { authors: ["Mira Oka", "Jun Sato"], genres: ["Fantasy", "Mystery"], status: "Ongoing" }),
        ]),
      ],
    });
    const token = await server.logIn();

    const res = await server.fetch(await titlePath(), { token });

    expect(res.status).toBe(200);
    const title = (await res.json()) as { coverUrl?: string };
    expect(title).toMatchObject({
      title: "Hollow Lantern",
      mediaType: "Manga",
      description: "A lantern that remembers.",
      authors: ["Mira Oka", "Jun Sato"],
      genres: ["Fantasy", "Mystery"],
      status: "Ongoing",
      contentRating: "Safe",
      sources: [
        { source: { id: "a", name: "Source a" }, listingId: "hl" },
        { source: { id: "b", name: "Source b" }, listingId: "hl-b" },
      ],
    });
    expect(title.coverUrl).toMatch(/^data:image\/svg\+xml,/);
  });

  it("serves a Source's remote cover as a signed cover URL, never the Source's own URL", async () => {
    const base = source("a", [manga("hl")]);
    server = await startTestServer({
      connectors: [
        {
          ...base,
          getListingDetails: async (id) => ({
            ...(await base.getListingDetails(id)),
            coverUrl: "https://source.example/cover.jpg",
          }),
        },
      ],
    });
    const token = await server.logIn();

    const title = (await (await server.fetch(await titlePath(), { token })).json()) as { coverUrl?: string };

    expect(title.coverUrl).toMatch(/^\/api\/sources\/a\/covers\?url=.*&sig=/);
  });

  it("answers 404 for a Title search never gave out", async () => {
    server = await startTestServer({ connectors: [source("a", [manga("hl")])] });
    const token = await server.logIn();
    expect((await server.fetch("/api/titles/not-a-title-id", { token })).status).toBe(404);
    expect((await server.fetch("/api/titles/not-a-title-id/chapters", { token })).status).toBe(404);
  });
});

describe("when a Source of the Title fails", () => {
  it("still shows the Title page, Chapter List and Library from the Sources that answer, naming the one that didn't", async () => {
    const b = source("b", [manga("hl-b")], [rel(2, "y", 2, { listingId: "hl-b" })]);
    const broken = { up: true };
    const fails = <T>(work: () => Promise<T>) => (broken.up ? work() : Promise.reject(new Error("b is down")));
    server = await startTestServer({
      connectors: [
        source("a", [manga("hl")], [rel(1, "x", 1)]),
        {
          ...b,
          getListingDetails: (id, signal) => fails(() => b.getListingDetails(id, signal)),
          getReleases: (id, options, signal) => fails(() => b.getReleases(id, options, signal)),
        },
      ],
    });
    const token = await server.logIn();
    const path = await titlePath();
    broken.up = false;

    const page = await server.fetch(path, { token });
    expect(page.status).toBe(200);
    expect(await page.json()).toMatchObject({
      title: "Hollow Lantern",
      sources: [{ source: { id: "a" } }],
      unavailableSources: [{ id: "b", name: "Source b" }],
    });

    const list = await chapterList("");
    expect(summary(list)).toEqual(["1 x"]);
    expect(list).toMatchObject({ unavailableSources: [{ id: "b" }] });

    const added = await server.fetch(path.replace("/api/titles/", "/api/library/"), { method: "PUT", token, json: {} });
    expect(added.status).toBe(200);
  });

  it("answers 502 when none of its Sources answer", async () => {
    const a = source("a", [manga("hl")]);
    const down = { up: true };
    server = await startTestServer({
      connectors: [{ ...a, getListingDetails: (id, signal) => (down.up ? a.getListingDetails(id, signal) : Promise.reject(new Error("down"))) }],
    });
    const token = await server.logIn();
    const path = await titlePath();
    down.up = false;
    const res = await server.fetch(path, { token });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "No Source of this Title answered; try again later" });
  });
});

describe("Chapter List", () => {
  it("has one row per Chapter in numeric order, including decimal Chapters", async () => {
    server = await startTestServer({
      connectors: [source("a", [manga("hl")], [rel(10, "x", 10), rel(2, "x", 2), rel(9.5, "x", 9), rel(1, "x", 1), rel(9, "x", 8)])],
    });
    const list = await chapterList("");
    expect(list.chapters.map((e) => (e.kind === "gap" ? `gap ${e.number}` : e.chapter.number))).toEqual([
      1, 2, "gap 3", "gap 4", "gap 5", "gap 6", "gap 7", "gap 8", 9, 9.5, 10,
    ]);
  });

  it("chooses the preferred Scanlation Group's Release, else the newest Release in my languages, and marks group changes", async () => {
    server = await startTestServer({
      connectors: [
        source(
          "a",
          [manga("hl")],
          [
            rel(1, "old", 1),
            rel(1, "fast", 5),
            rel(2, "old", 2),
            rel(2, "fast", 6),
            rel(3, "fast", 7),
            rel(3, "spanish", 30, { language: "es" }),
            rel(4, "old", 9),
          ],
        ),
      ],
    });
    const token = await server.logIn();
    const set = await server.fetch(`${await titlePath()}/preferred-group`, {
      method: "PUT",
      token,
      json: { scanlationGroupId: "old" },
    });
    expect(set.status).toBe(204);

    const list = await chapterList("");

    expect(summary(list)).toEqual(["1 old", "2 old", "3 fast", "4 old"]);
    expect(list.chapters.map((e) => e.kind === "chapter" && e.groupChanged)).toEqual([false, false, true, true]);
  });

  it("chooses the newest Release in my languages when no group is preferred", async () => {
    server = await startTestServer({
      connectors: [source("a", [manga("hl")], [rel(1, "old", 1), rel(1, "fast", 5), rel(1, "spanish", 9, { language: "es" })])],
    });
    const list = await chapterList("");
    expect(summary(list)).toEqual(["1 fast"]);
    const row = list.chapters[0] as Row;
    expect(row.alternatives.map((r) => r.scanlationGroup?.id)).toEqual(["old"]);
  });

  it("follows my languages, a preference synced across devices, and offers every language and group to filter by", async () => {
    server = await startTestServer({
      connectors: [
        source("a", [manga("hl")], [rel(1, "fast", 1), rel(1, "lumbre", 2, { language: "es" }), rel(2, "lumbre", 3, { language: "es" })]),
      ],
    });
    const phone = await server.logIn();
    const set = await server.fetch("/api/preferences", { method: "PATCH", token: phone, json: { languages: ["es"] } });
    expect(set.status).toBe(200);

    const pc = await server.logIn();
    const prefs = await (await server.fetch("/api/preferences", { token: pc })).json();
    expect(prefs).toMatchObject({ languages: ["es"] });

    const list = await chapterList("");
    expect(summary(list)).toEqual(["1 lumbre", "2 lumbre"]);
    expect(list.languages).toEqual(["en", "es"]);
    expect(list.scanlationGroups).toEqual([
      { id: "fast", name: "Group fast" },
      { id: "lumbre", name: "Group lumbre" },
    ]);
  });

  it("refuses an invalid preference", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const res = await server.fetch("/api/preferences", { method: "PATCH", token, json: { languages: "en" } });
    expect(res.status).toBe(400);
  });

  it("can be filtered by translated language and by Scanlation Group", async () => {
    server = await startTestServer({
      connectors: [
        source(
          "a",
          [manga("hl")],
          [rel(1, "fast", 5), rel(1, "old", 1), rel(2, "old", 2), rel(3, "fast", 6), rel(3, "lumbre", 9, { language: "es" })],
        ),
      ],
    });
    expect(summary(await chapterList("language=es"))).toEqual(["1 only in en", "2 only in en", "3 lumbre"]);
    expect(summary(await chapterList("language=en&language=es"))).toEqual(["1 fast", "2 old", "3 lumbre"]);

    const old = await chapterList("scanlationGroup=old");
    expect(summary(old)).toEqual(["1 old", "2 old"]);
    expect((old.chapters[0] as Row).alternatives.map((r) => r.scanlationGroup?.id)).toEqual(["fast"]);
  });

  it("sorts newest-first or oldest-first", async () => {
    server = await startTestServer({
      connectors: [source("a", [manga("hl")], [rel(1, "x", 1), rel(3, "y", 3), rel(2, "x", 2)])],
    });
    expect(summary(await chapterList("sort=newest"))).toEqual(["3 y", "2 x", "1 x"]);
    expect(summary(await chapterList("sort=oldest"))).toEqual(["1 x", "2 x", "3 y"]);
    // The group-change marker still belongs to the row where the new group takes over.
    const newest = await chapterList("sort=newest");
    expect(newest.chapters.map((e) => e.kind === "chapter" && e.groupChanged)).toEqual([true, false, false]);
  });

  it("shows missing whole-number Chapters as Gaps but not missing decimal Chapters", async () => {
    server = await startTestServer({
      connectors: [source("a", [manga("hl")], [rel(1, "x", 1), rel(1.5, "x", 2), rel(4, "x", 4), rel(4.5, "x", 5)])],
    });
    expect(summary(await chapterList(""))).toEqual(["1 x", "1.5 x", "gap 2", "gap 3", "4 x", "4.5 x"]);
  });

  it("shows a Chapter that some Source has only in another language as its own row, not a Gap", async () => {
    server = await startTestServer({
      connectors: [source("a", [manga("hl")], [rel(1, "x", 1), rel(2, "lumbre", 2, { language: "es" }), rel(3, "x", 3), rel(5, "x", 5)])],
    });
    expect(summary(await chapterList(""))).toEqual(["1 x", "2 only in es", "3 x", "gap 4", "5 x"]);
  });

  it("groups Chapters under their Volume when known", async () => {
    server = await startTestServer({
      connectors: [
        source(
          "a",
          [manga("hl")],
          [rel(1, "x", 1, { volume: 1 }), rel(3, "x", 3, { volume: 1 }), rel(4, "x", 4, { volume: 2 }), rel(6, "x", 6)],
        ),
      ],
    });
    const list = await chapterList("");
    expect(list.chapters.map((e) => [e.kind === "gap" ? `gap ${e.number}` : e.chapter.number, e.kind === "gap" ? e.volume : e.chapter.volume])).toEqual([
      [1, 1],
      ["gap 2", 1],
      [3, 1],
      [4, 2],
      ["gap 5", undefined],
      [6, undefined],
    ]);
  });

  it("merges Releases of the same Chapter from every Source, crediting Source and Scanlation Group", async () => {
    server = await startTestServer({
      connectors: [
        source("a", [manga("hl")], [rel(1, "x", 1)]),
        source("b", [manga("hl-b")], [rel(1, "y", 2, { listingId: "hl-b" })]),
      ],
    });
    const list = await chapterList("");
    expect(list.chapters).toHaveLength(1);
    const row = list.chapters[0] as Row;
    expect(row.chosen).toMatchObject({ sourceId: "b", scanlationGroup: { id: "y", name: "Group y" }, language: "en" });
    expect(row.alternatives).toMatchObject([{ sourceId: "a", scanlationGroup: { id: "x", name: "Group x" } }]);
    expect(list.sources).toEqual([
      { id: "a", name: "Source a" },
      { id: "b", name: "Source b" },
    ]);
  });

  it("shows a Book offered whole on two Sources as one numbered row, the other Source's Release an alternative", async () => {
    const book = (sourceId: string, listingId: string, author: string, day: number) =>
      createStandInConnector({
        catalogue: {
          source: { id: sourceId, name: `Source ${sourceId}` },
          mediaTypes: ["Book"],
          listings: [manga(listingId, { mediaType: "Book", authors: [author], status: "Completed" })],
          releases: [rel(1, undefined, day, { listingId, title: "Hollow Lantern" })],
          contents: {},
        },
      });
    server = await startTestServer({
      connectors: [book("a", "hl", "Mira Oka", 1), book("b", "hl-book", "Oka, Mira", 2)],
    });
    const list = await chapterList("");
    expect(list.chapters).toHaveLength(1);
    const row = list.chapters[0] as Row;
    expect(row).toMatchObject({ kind: "chapter", chapter: { number: 1 } });
    expect([row.chosen.sourceId, ...row.alternatives.map((r) => r.sourceId)].sort()).toEqual(["a", "b"]);
    expect(row.alternatives).toHaveLength(1);
  });

  it("shows both rows when two Sources number the same Chapter differently", async () => {
    server = await startTestServer({
      connectors: [
        source("a", [manga("hl")], [rel(11, "x", 1), rel(12, "x", 10, { title: "The Storm" })]),
        source("b", [manga("hl-b")], [rel(11, "y", 2, { listingId: "hl-b" }), rel(13, "y", 11, { listingId: "hl-b", title: "The Storm" })]),
      ],
    });
    const list = await chapterList("");
    expect(summary(list)).toEqual(["11 y", "12 x", "13 y"]);
  });

  it("places a Chapter without a number by release date after the numbered Chapter it follows", async () => {
    server = await startTestServer({
      connectors: [source("a", [manga("hl")], [rel(1, "x", 1), rel(2, "x", 10), rel(undefined, "x", 5, { title: "Extra" })])],
    });
    expect(summary(await chapterList(""))).toEqual(["1 x", "Extra x", "2 x"]);
  });

  it("makes a picked Release's Scanlation Group the Title's preferred group", async () => {
    server = await startTestServer({
      connectors: [source("a", [manga("hl")], [rel(1, "x", 1), rel(1, "y", 2), rel(2, "x", 3), rel(2, "y", 4)])],
    });
    expect(summary(await chapterList(""))).toEqual(["1 y", "2 y"]);
    const token = await server.logIn();
    await server.fetch(`${await titlePath()}/preferred-group`, { method: "PUT", token, json: { scanlationGroupId: "x" } });
    expect(summary(await chapterList(""))).toEqual(["1 x", "2 x"]);
  });
});

describe("asking Sources for a Title's Releases", () => {
  /** Source "a" with listing "hl", counting its Release requests; `fail` makes the next ones throw. */
  function counted(releases: RawRelease[]) {
    const a = source("a", [manga("hl")], releases);
    const calls = {
      count: 0,
      fail: false,
      /** While set, the Source answers only once it resolves. */
      held: undefined as Promise<void> | undefined,
      /** Settles once the latest request has been answered and the server has taken the answer. */
      answered: Promise.resolve(),
    };
    const connector = {
      ...a,
      getReleases: (id: string, options?: { languages?: string[] }, signal?: AbortSignal) => {
        calls.count++;
        const answer = calls.held ?? Promise.resolve();
        const releases = answer.then(() =>
          calls.fail ? Promise.reject(new Error("MangaDex took too long")) : a.getReleases(id, options, signal),
        );
        calls.answered = releases.then(
          () => new Promise((resolve) => setImmediate(resolve)),
          () => new Promise((resolve) => setImmediate(resolve)),
        );
        return releases;
      },
    };
    return { connector, calls };
  }

  it("asks once while I change languages, Scanlation Group and sort", async () => {
    const { connector, calls } = counted([rel(1, "x", 1), rel(2, "y", 2), rel(2, "x", 3, { language: "es" })]);
    server = await startTestServer({ connectors: [connector] });

    expect(summary(await chapterList("language=en"))).toEqual(["1 x", "2 y"]);
    expect(summary(await chapterList("language=en&scanlationGroup=x"))).toEqual(["1 x"]);
    expect(summary(await chapterList("language=es&sort=newest"))).toEqual(["2 x", "1 only in en"]);
    expect(calls.count).toBe(1);
  });

  /** A clock the test moves by hand. */
  function handClock() {
    let now = Date.UTC(2025, 0, 1);
    return { now: () => now, sleep: async () => {}, pass: (ms: number) => (now += ms) };
  }

  it("shows the Chapter List it has at once after a few minutes, and new Chapters once the Source has answered again", async () => {
    const releases = [rel(1, "x", 1)];
    const { connector, calls } = counted(releases);
    const clock = handClock();
    server = await startTestServer({ connectors: [connector], clock });
    expect(summary(await chapterList("language=en"))).toEqual(["1 x"]);

    releases.push(rel(2, "x", 2));
    clock.pass(60_000);
    expect(summary(await chapterList("language=en"))).toEqual(["1 x"]);
    expect(calls.count).toBe(1);

    clock.pass(10 * 60_000);
    let answer!: () => void;
    calls.held = new Promise((resolve) => (answer = resolve));
    // The Source hasn't answered yet, and the old Chapter List comes anyway.
    expect(summary(await chapterList("language=en"))).toEqual(["1 x"]);
    expect(calls.count).toBe(2);

    answer();
    await calls.answered;
    expect(summary(await chapterList("language=en"))).toEqual(["1 x", "2 x"]);
    expect(calls.count).toBe(2);
  });

  it("waits for the Source when the Chapter List it has is a day old", async () => {
    const releases = [rel(1, "x", 1)];
    const { connector, calls } = counted(releases);
    const clock = handClock();
    server = await startTestServer({ connectors: [connector], clock });
    await chapterList("language=en");

    releases.push(rel(2, "x", 2));
    clock.pass(25 * 60 * 60_000);
    expect(summary(await chapterList("language=en"))).toEqual(["1 x", "2 x"]);
    expect(calls.count).toBe(2);
  });

  it("keeps the Chapter List it has, filters and all, when asking again fails", async () => {
    const { connector, calls } = counted([rel(1, "x", 1), rel(2, "y", 2), rel(3, "x", 3, { language: "es" })]);
    const clock = handClock();
    server = await startTestServer({ connectors: [connector], clock });
    await chapterList("language=en");

    calls.fail = true;
    clock.pass(10 * 60_000);
    const list = await chapterList("language=en&scanlationGroup=x");
    expect(summary(list)).toEqual(["1 x"]);
    expect(list).toMatchObject({
      unavailableSources: [],
      languages: ["en", "es"],
      scanlationGroups: [{ id: "x" }, { id: "y" }],
    });
    expect(calls.count).toBe(2);
  });

  it("asks a Source once for requests that arrive together", async () => {
    const { connector, calls } = counted([rel(1, "x", 1)]);
    server = await startTestServer({ connectors: [connector] });
    const path = await titlePath();
    const token = await server.logIn();
    let answer!: () => void;
    calls.held = new Promise((resolve) => (answer = resolve));
    const arrived = server.arrivals(3);
    const answers = Promise.all(
      ["language=en", "language=en&sort=newest", "language=en&scanlationGroup=x"].map((q) => server!.fetch(`${path}/chapters?${q}`, { token })),
    );
    await arrived;
    expect(calls.count).toBe(1);
    answer();
    expect((await answers).map((a) => a.status)).toEqual([200, 200, 200]);
    expect(calls.count).toBe(1);
  });
});

describe("asking Sources for a Title's details", () => {
  /** Source "a" with listing "hl", counting its details requests; `fail` makes the next ones throw. */
  function counted(listing: Listing = manga("hl")) {
    const a = source("a", [listing]);
    const calls = {
      count: 0,
      fail: false,
      /** While set, the Source answers only once it resolves. */
      held: undefined as Promise<void> | undefined,
    };
    const connector = {
      ...a,
      getListingDetails: (id: string, signal?: AbortSignal) => {
        calls.count++;
        const answer = calls.held ?? Promise.resolve();
        return answer.then(() => (calls.fail ? Promise.reject(new Error("MangaDex took too long")) : a.getListingDetails(id, signal)));
      },
    };
    return { connector, calls };
  }

  /** A clock the test moves by hand. */
  function handClock() {
    let now = Date.UTC(2025, 0, 1);
    return { now: () => now, sleep: async () => {}, pass: (ms: number) => (now += ms) };
  }

  async function titlePage(): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await server!.fetch(await titlePath(), { token: await server!.logIn() });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("asks a Source once when I open a Title page again and add the Title to my Library", async () => {
    const { connector, calls } = counted();
    server = await startTestServer({ connectors: [connector] });

    expect((await titlePage()).body).toMatchObject({ title: "Hollow Lantern" });
    expect((await titlePage()).body).toMatchObject({ title: "Hollow Lantern" });
    const token = await server.logIn();
    const added = await server.fetch((await titlePath()).replace("/api/titles/", "/api/library/"), { method: "PUT", token, json: {} });
    expect(added.status).toBe(200);
    expect(calls.count).toBe(1);
  });

  it("asks a Source once for requests that arrive together", async () => {
    const { connector, calls } = counted();
    server = await startTestServer({ connectors: [connector] });
    const path = await titlePath();
    const token = await server.logIn();
    let answer!: () => void;
    calls.held = new Promise((resolve) => (answer = resolve));
    const arrived = server.arrivals(3);
    const answers = Promise.all([1, 2, 3].map(() => server!.fetch(path, { token })));
    await arrived;
    expect(calls.count).toBe(1);
    answer();
    expect((await answers).map((a) => a.status)).toEqual([200, 200, 200]);
    expect(calls.count).toBe(1);
  });

  it("asks again after a while, and my Library shows the Title as its page does then", async () => {
    const listing = manga("hl");
    const { connector, calls } = counted(listing);
    const clock = handClock();
    server = await startTestServer({ connectors: [connector], clock });
    const token = await server.logIn();
    const libraryPath = (await titlePath()).replace("/api/titles/", "/api/library/");
    await server.fetch(libraryPath, { method: "PUT", token, json: {} });

    listing.authors = ["Mira Oka", "Jun Sato"];
    clock.pass(60_000);
    expect((await titlePage()).body).toMatchObject({ authors: ["Mira Oka"] });
    clock.pass(60 * 60_000);
    expect((await titlePage()).body).toMatchObject({ authors: ["Mira Oka", "Jun Sato"] });
    expect(calls.count).toBe(2);

    const item = (await (await server.fetch(libraryPath, { token })).json()) as { item: { title: { authors: string[] } } };
    expect(item.item.title.authors).toEqual(["Mira Oka", "Jun Sato"]);
  });

  it("keeps the details it has when asking again fails", async () => {
    const { connector, calls } = counted(manga("hl", { description: "A lantern that remembers." }));
    const clock = handClock();
    server = await startTestServer({ connectors: [connector], clock });
    await titlePage();

    calls.fail = true;
    clock.pass(60 * 60_000);
    const page = await titlePage();
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ title: "Hollow Lantern", description: "A lantern that remembers.", unavailableSources: [] });
    expect(calls.count).toBe(2);
  });
});
