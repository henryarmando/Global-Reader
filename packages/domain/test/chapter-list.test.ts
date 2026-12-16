// The Chapter List rule's choice between Releases readable here and External Releases
// (read only on an official platform). See GLOSSARY.md (Chapter List, External Release).
import { describe, expect, it } from "vitest";
import { buildChapterList, type Chapter, type ChapterList, type ChapterListRow, type Release } from "../src/index";

const SCANS = { id: "scans", name: "Scans" };
const OTHER_SCANS = { id: "other", name: "Other Scans" };
const MANGA_PLUS = { id: "mangaplus", name: "MangaPlus" };
const VIZ = { id: "viz", name: "Viz Manga" };

let ids = 0;
function release(chapter: Chapter, group: Release["scanlationGroup"], day: number, more: Partial<Release> = {}): Release {
  ids += 1;
  return {
    id: `r${ids}`,
    sourceId: "mangadex",
    listingId: "ruri",
    chapter,
    language: "en",
    scanlationGroup: group,
    publishedAt: new Date(Date.UTC(2024, 0, day)).toISOString(),
    ...more,
  };
}

const external = (platform: string, n: number) => ({ external: { platform, url: `https://example.org/${platform}/${n}` } });

const rowsOf = (list: ChapterList) => list.filter((e): e is ChapterListRow => e.kind === "chapter");
const describeList = (list: ChapterList) =>
  list.map((e) => (e.kind === "gap" ? `gap ${e.number}` : `${e.chapter.number} ${e.chosen.scanlationGroup?.name}`));

describe("choosing a Chapter's Release when External Releases are shown", () => {
  const show = { languages: ["en"], showExternal: true };

  it("chooses a Release readable here over a newer External Release", () => {
    const readable = release({ number: 1 }, SCANS, 1);
    const list = buildChapterList([readable, release({ number: 1 }, VIZ, 9, external("VIZ", 1))], show);
    expect(rowsOf(list)[0]!.chosen).toBe(readable);
  });

  it("chooses a Release readable here even when the preferred group's Release is the external one", () => {
    const readable = release({ number: 2 }, SCANS, 1);
    const list = buildChapterList([readable, release({ number: 2 }, MANGA_PLUS, 9, external("MANGA Plus", 2))], {
      ...show,
      preferredGroupId: MANGA_PLUS.id,
    });
    expect(rowsOf(list)[0]!.chosen).toBe(readable);
    expect(rowsOf(list)[0]!.alternatives.map((r) => r.scanlationGroup?.name)).toEqual(["MangaPlus"]);
  });

  it("still prefers the preferred group's readable Release over other readable ones", () => {
    const preferred = release({ number: 1 }, OTHER_SCANS, 1);
    const list = buildChapterList(
      [preferred, release({ number: 1 }, SCANS, 5), release({ number: 1 }, VIZ, 9, external("VIZ", 1))],
      { ...show, preferredGroupId: OTHER_SCANS.id },
    );
    expect(rowsOf(list)[0]!.chosen).toBe(preferred);
  });

  it("chooses an External Release only for a Chapter with no Release readable here", () => {
    const list = buildChapterList(
      [release({ number: 1 }, SCANS, 1), release({ number: 2 }, MANGA_PLUS, 2, external("MANGA Plus", 2))],
      show,
    );
    expect(describeList(list)).toEqual(["1 Scans", "2 MangaPlus"]);
  });

  it("doesn't mark a group change at, or after, a Chapter only on an official platform", () => {
    const list = buildChapterList(
      [
        release({ number: 1 }, SCANS, 1),
        release({ number: 1 }, VIZ, 2, external("VIZ", 1)),
        release({ number: 2 }, MANGA_PLUS, 3, external("MANGA Plus", 2)),
        release({ number: 3 }, SCANS, 4),
        release({ number: 4 }, OTHER_SCANS, 5),
      ],
      show,
    );
    expect(rowsOf(list).map((r) => r.groupChanged)).toEqual([false, false, false, true]);
  });
});

describe("External Releases are hidden unless asked for", () => {
  const releases = () => [
    release({ number: 1 }, SCANS, 1),
    release({ number: 1 }, VIZ, 9, external("VIZ", 1)),
    release({ number: 2 }, MANGA_PLUS, 10, external("MANGA Plus", 2)),
    release({ number: 3 }, SCANS, 11),
  ];

  it("leaves them out of the rows and their Other Releases", () => {
    const list = buildChapterList(releases(), { languages: ["en"], preferredGroupId: VIZ.id });
    const [one] = rowsOf(list);
    expect(one!.chosen.scanlationGroup).toEqual(SCANS);
    expect(one!.alternatives).toEqual([]);
  });

  it("shows a Chapter that is only on an official platform as a Gap", () => {
    expect(describeList(buildChapterList(releases(), { languages: ["en"] }))).toEqual(["1 Scans", "gap 2", "3 Scans"]);
  });

  it("marks a Gap that is only on an official platform as official only, unlike one no Source has", () => {
    const list = buildChapterList([...releases(), release({ number: 5 }, SCANS, 12)], { languages: ["en"] });
    expect(list.filter((e) => e.kind === "gap")).toEqual([
      { kind: "gap", number: 2, officialOnly: true },
      { kind: "gap", number: 4 },
    ]);
  });

  it("filtering by an external-only group shows no Chapters", () => {
    const list = buildChapterList(releases(), { languages: ["en"], scanlationGroupId: MANGA_PLUS.id });
    expect(rowsOf(list)).toEqual([]);
  });
});
