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

describe("External Releases", () => {
  it("list in the Chapter List with the official platform and its link, crediting the group", async () => {
    const { token, path } = await start([release("x1", 1, "MangaPlus", 1, { external: MANGA_PLUS })]);
    const [row] = await rows(path, token);
    expect(row!.chosen).toMatchObject({
      id: "x1",
      sourceId: "a",
      scanlationGroup: { name: "MangaPlus" },
      external: MANGA_PLUS,
    });
  });

  it("give way to a Release readable here unless the preferred group's Release is the external one", async () => {
    const { token, path } = await start([
      release("x1", 1, "MangaPlus", 5, { external: MANGA_PLUS }),
      release("f1", 1, "Fans", 1),
    ]);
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
    expect(row!.chosen.id).toBe("x1");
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
