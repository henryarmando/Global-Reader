// Chapters that exist only in languages I don't read: their own Chapter List row,
// not a Gap and not left out. See GLOSSARY.md (Chapter List, Gap).
import { describe, expect, it } from "vitest";
import { buildChapterList, type Chapter, type ChapterList, type Release } from "../src/index";

const SCANS = { id: "scans", name: "Scans" };
const TURKISH_SCANS = { id: "tr", name: "Turkish Scans" };
const MANGA_PLUS = { id: "mangaplus", name: "MangaPlus" };

let ids = 0;
function release(chapter: Chapter, language: string, day: number, more: Partial<Release> = {}): Release {
  ids += 1;
  return {
    id: `r${ids}`,
    sourceId: "mangadex",
    listingId: "ruri",
    chapter,
    language,
    scanlationGroup: language === "en" ? SCANS : TURKISH_SCANS,
    publishedAt: new Date(Date.UTC(2024, 0, day)).toISOString(),
    ...more,
  };
}

const official = (n: number) => ({
  scanlationGroup: MANGA_PLUS,
  external: { platform: "MANGA Plus", url: `https://example.org/manga-plus/${n}` },
});

const describeList = (list: ChapterList) =>
  list.map((e) =>
    e.kind === "gap"
      ? `gap ${e.number}`
      : e.kind === "other-language"
        ? `${e.chapter.number ?? e.chapter.title} only in ${e.languages.join("+")}`
        : `${e.chapter.number ?? e.chapter.title} ${e.chosen.language}`,
  );

describe("a Chapter only in other languages", () => {
  it("is its own row naming its languages, between the Chapters readable in mine", () => {
    const list = buildChapterList(
      [
        release({ number: 10 }, "en", 1),
        release({ number: 11 }, "tr", 2),
        release({ number: 11 }, "fr", 3),
        release({ number: 11 }, "tr", 4, { scanlationGroup: { id: "tr2", name: "More Turkish Scans" } }),
        release({ number: 12 }, "en", 5),
      ],
      { languages: ["en"] },
    );
    expect(describeList(list)).toEqual(["10 en", "11 only in fr+tr", "12 en"]);
  });

  it("names languages as language codes write them, so they can be added to my languages", () => {
    const list = buildChapterList([release({ number: 1 }, "en", 1), release({ number: 2 }, "pt-BR", 2)], {
      languages: ["en"],
    });
    expect(describeList(list)).toEqual(["1 en", "2 only in pt-br"]);
  });

  it("keeps the Volume its Releases give it", () => {
    const list = buildChapterList([release({ number: 1, volume: 1 }, "en", 1), release({ number: 2, volume: 1 }, "tr", 2)], {
      languages: ["en"],
    });
    expect(list[1]).toEqual({ kind: "other-language", chapter: { number: 2, volume: 1 }, languages: ["tr"] });
  });

  it("is not a Gap: a Gap is only a Chapter no Source has in any language", () => {
    const list = buildChapterList(
      [release({ number: 1 }, "en", 1), release({ number: 2 }, "tr", 2), release({ number: 5 }, "en", 5)],
      { languages: ["en"] },
    );
    expect(describeList(list)).toEqual(["1 en", "2 only in tr", "gap 3", "gap 4", "5 en"]);
  });

  it("is shown beyond the last Chapter readable in my languages, newest first too", () => {
    const releases = [release({ number: 1 }, "en", 1), release({ number: 2 }, "tr", 2), release({ number: 3 }, "tr", 3)];
    expect(describeList(buildChapterList(releases, { languages: ["en"], sort: "newest" }))).toEqual([
      "3 only in tr",
      "2 only in tr",
      "1 en",
    ]);
  });

  it("is placed by release date when it has no number, as other extras are", () => {
    const list = buildChapterList(
      [release({ number: 1 }, "en", 1), release({ title: "Bonus" }, "tr", 2), release({ number: 2 }, "en", 3)],
      { languages: ["en"] },
    );
    expect(describeList(list)).toEqual(["1 en", "Bonus only in tr", "2 en"]);
  });

  it("doesn't count for a group change between the rows readable in my languages", () => {
    const list = buildChapterList([release({ number: 1 }, "en", 1), release({ number: 2 }, "tr", 2), release({ number: 3 }, "en", 3)], {
      languages: ["en"],
    });
    expect(list.flatMap((e) => (e.kind === "chapter" ? [e.groupChanged] : []))).toEqual([false, false]);
  });

  it("is left out when filtering by a Scanlation Group, as Chapters of other groups are", () => {
    const list = buildChapterList([release({ number: 1 }, "en", 1), release({ number: 2 }, "tr", 2)], {
      languages: ["en"],
      scanlationGroupId: SCANS.id,
    });
    expect(describeList(list)).toEqual(["1 en"]);
  });

  it("means every language when my languages are not given: no such rows", () => {
    const list = buildChapterList([release({ number: 1 }, "en", 1), release({ number: 2 }, "tr", 2)]);
    expect(describeList(list)).toEqual(["1 en", "2 tr"]);
  });
});

describe("a Chapter only in other languages, and official platforms", () => {
  it("is its own row, not a Gap, when my language has it only on an official platform and official links are hidden", () => {
    const list = buildChapterList(
      [release({ number: 1 }, "en", 1), release({ number: 2 }, "en", 2, official(2)), release({ number: 2 }, "tr", 3)],
      { languages: ["en"] },
    );
    expect(describeList(list)).toEqual(["1 en", "2 only in tr"]);
  });

  it("is a row only on an official platform, not an other-language row, while official links are shown", () => {
    const list = buildChapterList(
      [release({ number: 1 }, "en", 1), release({ number: 2 }, "en", 2, official(2)), release({ number: 2 }, "tr", 3)],
      { languages: ["en"], showExternal: true },
    );
    expect(describeList(list)).toEqual(["1 en", "2 en"]);
  });

  it("is a Gap when the other language has it only on an official platform and official links are hidden", () => {
    const list = buildChapterList(
      [release({ number: 1 }, "en", 1), release({ number: 2 }, "tr", 2, official(2)), release({ number: 3 }, "en", 3)],
      { languages: ["en"] },
    );
    expect(describeList(list)).toEqual(["1 en", "gap 2", "3 en"]);
  });

  it("names the other language when it has it only on an official platform and official links are shown", () => {
    const list = buildChapterList(
      [release({ number: 1 }, "en", 1), release({ number: 2 }, "tr", 2, official(2)), release({ number: 3 }, "en", 3)],
      { languages: ["en"], showExternal: true },
    );
    expect(describeList(list)).toEqual(["1 en", "2 only in tr", "3 en"]);
  });
});
