// Test point 1: External Releases (read only on an official platform) through the server API.
import type { ChapterListRow, Gap, Release } from "@global-reader/domain";
import { afterEach, describe, expect, it } from "vitest";
import { createStandInConnector, type StandInCatalogue } from "../src/index";
import { startTestServer, type TestServer } from "./support/test-server";
import { titlePathOf } from "./support/titles";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

type RawRelease = StandInCatalogue["releases"][number];

const MANGA_PLUS = { platform: "MANGA Plus", url: "https://mangaplus.shueisha.co.jp/viewer/1001249" };

function release(id: string, number: number, group: string, day: number, extra: Partial<RawRelease> = {}): RawRelease {
  return {
    id,
    listingId: "sl",
    chapter: { number },
    language: "en",
    scanlationGroup: { id: group, name: group },
    publishedAt: new Date(Date.UTC(2025, 0, day)).toISOString(),
    ...extra,
  };
}

async function start(releases: RawRelease[]) {
  server = await startTestServer({
    connectors: [
      createStandInConnector({
        catalogue: {
          source: { id: "a", name: "Source A" },
          mediaTypes: ["Manga"],
          listings: [
            {
              id: "sl",
              title: "Saw Lantern",
              alternateTitles: [],
              mediaType: "Manga",
              authors: ["Ken Oda"],
              contentRating: "Safe",
              genres: [],
              status: "Ongoing",
            },
          ],
          releases,
          contents: Object.fromEntries(
            releases.filter((r) => !r.external).map((r) => [r.id, { kind: "image", pages: [{ url: `https://example.org/${r.id}/1.png` }] }]),
          ),
        },
      }),
    ],
  });
  const token = await server.logIn();
  return { token, path: await titlePathOf(server, token, "Saw Lantern") };
}

async function rows(path: string, token: string, query = ""): Promise<ChapterListRow[]> {
  const res = await server!.fetch(`${path}/chapters?${query}`, { token });
  expect(res.status).toBe(200);
  const { chapters } = (await res.json()) as { chapters: (ChapterListRow | Gap)[] };
  return chapters.filter((c): c is ChapterListRow => c.kind === "chapter");
}

async function showOfficialLinks(token: string, on: boolean) {
  const res = await server!.fetch("/api/preferences", { method: "PATCH", token, json: { showOfficialLinks: on } });
  expect(res.status).toBe(200);
}

describe("External Releases", () => {
  it("are hidden by default on every device: showing official links is a synced preference, off until turned on", async () => {
    const { token } = await start([]);
    const pc = await server!.logIn();
    expect(await (await server!.fetch("/api/preferences", { token })).json()).toMatchObject({ showOfficialLinks: false });
    await showOfficialLinks(token, true);
    expect(await (await server!.fetch("/api/preferences", { token: pc })).json()).toMatchObject({ showOfficialLinks: true });
    const refused = await server!.fetch("/api/preferences", { method: "PATCH", token: pc, json: { showOfficialLinks: "yes" } });
    expect(refused.status).toBe(400);
  });

  it("are hidden by default: a Chapter only on an official platform is a Gap marked official only, and the platform's group isn't offered", async () => {
    const { token, path } = await start([
      release("f1", 1, "Fans", 1),
      release("x1", 1, "MangaPlus", 5, { external: MANGA_PLUS }),
      release("x2", 2, "MangaPlus", 6, { external: MANGA_PLUS }),
      release("f3", 3, "Fans", 7),
    ]);
    const res = await server!.fetch(`${path}/chapters`, { token });
    const answer = (await res.json()) as { chapters: (ChapterListRow | Gap)[]; scanlationGroups: { id: string }[] };
    expect(answer.chapters.map((c) => (c.kind === "gap" ? `gap ${c.number}` : c.chosen.id))).toEqual(["f1", "gap 2", "f3"]);
    expect((answer.chapters[0] as ChapterListRow).alternatives).toEqual([]);
    // Not missing everywhere: the Gap says it is only on an official platform, naming none.
    expect(answer.chapters[1]).toEqual({ kind: "gap", number: 2, officialOnly: true });
    expect(answer.scanlationGroups.map((g) => g.id)).toEqual(["Fans"]);
  });

  it("list in the Chapter List with the official platform and its link, crediting the group, once official links are shown", async () => {
    const { token, path } = await start([release("x1", 1, "MangaPlus", 1, { external: MANGA_PLUS })]);
    expect(await rows(path, token)).toEqual([]);
    await showOfficialLinks(token, true);
    const [row] = await rows(path, token);
    expect(row!.chosen).toMatchObject({
      id: "x1",
      sourceId: "a",
      scanlationGroup: { name: "MangaPlus" },
      external: MANGA_PLUS,
    });
  });

  it("give way to a Release readable here, even when the preferred group's Release is the external one", async () => {
    const { token, path } = await start([
      release("x1", 1, "MangaPlus", 5, { external: MANGA_PLUS }),
      release("f1", 1, "Fans", 1),
    ]);
    await showOfficialLinks(token, true);
    let [row] = await rows(path, token);
    expect(row!.chosen.id).toBe("f1");
    expect(row!.alternatives.map((r: Release) => r.id)).toEqual(["x1"]);

    const res = await server!.fetch(`${path}/preferred-group`, {
      method: "PUT",
      token,
      json: { scanlationGroupId: "MangaPlus" },
    });
    expect(res.status).toBeLessThan(300);
    [row] = await rows(path, token);
    expect(row!.chosen.id).toBe("f1");
  });

  it("have no content here: the content route says where to read them instead", async () => {
    const { token } = await start([release("x1", 1, "MangaPlus", 1, { external: MANGA_PLUS })]);
    const res = await server!.fetch("/api/sources/a/releases/x1/content", { token });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "This Release is read on MANGA Plus, not in Global Reader.",
      external: MANGA_PLUS,
    });
  });
});

describe("Chapters readable in each language", () => {
  // Modelled on Ruri Dragon: English only on official platforms, other languages readable here.
  const VIZ = { platform: "VIZ", url: "https://www.viz.com/shonenjump/chapters/ruri-dragon" };
  const ruri = () => [
    release("x1", 1, "MangaPlus", 1, { external: MANGA_PLUS }),
    release("x2", 2, "MangaPlus", 2, { external: MANGA_PLUS }),
    release("v1", 1, "Viz", 3, { external: VIZ }),
    release("vi1", 1, "Fans", 4, { language: "vi" }),
    release("vi2", 2, "Fans", 5, { language: "vi" }),
    release("fr1", 1, "Fans", 6, { language: "fr" }),
  ];

  async function byLanguage(path: string, token: string, query = "") {
    const res = await server!.fetch(`${path}/chapters?${query}`, { token });
    expect(res.status).toBe(200);
    return ((await res.json()) as { chaptersByLanguage: unknown }).chaptersByLanguage;
  }

  it("come with the Chapter List, with the Official Platforms of each language even while official links are hidden", async () => {
    const { token, path } = await start(ruri());
    expect(await rows(path, token)).toEqual([]);
    expect(await byLanguage(path, token)).toEqual([
      { language: "vi", chapters: 2, officialPlatforms: [] },
      { language: "fr", chapters: 1, officialPlatforms: [] },
      { language: "en", chapters: 0, officialPlatforms: ["MANGA Plus", "VIZ"] },
    ]);
  });

  it("don't depend on the languages or Scanlation Group the list is filtered by", async () => {
    const { token, path } = await start(ruri());
    const all = await byLanguage(path, token);
    expect(await byLanguage(path, token, "language=fr&scanlationGroup=Viz")).toEqual(all);
  });

  it("count Chapters only on an official platform once official links are shown", async () => {
    const { token, path } = await start(ruri());
    await showOfficialLinks(token, true);
    expect(await byLanguage(path, token)).toContainEqual({ language: "en", chapters: 2, officialPlatforms: ["MANGA Plus", "VIZ"] });
  });
});
