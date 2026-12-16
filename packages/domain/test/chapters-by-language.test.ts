// How many Chapters a Title has readable in each language, and the Official Platforms
// it is read on in each: what the Chapter List says when nothing is readable in my
// languages. See GLOSSARY.md (Chapter List, External Release, Official Platform).
import { describe, expect, it } from "vitest";
import { chaptersByLanguage, readableIn, type Chapter, type Release } from "../src/index";

const SCANS = { id: "scans", name: "Scans" };
const MANGA_PLUS = { id: "mangaplus", name: "MangaPlus" };
const VIZ = { id: "viz", name: "Viz Manga" };

let ids = 0;
function release(chapter: Chapter, language: string, more: Partial<Release> = {}): Release {
  ids += 1;
  return {
    id: `r${ids}`,
    sourceId: "mangadex",
    listingId: "ruri",
    chapter,
    language,
    scanlationGroup: SCANS,
    publishedAt: new Date(Date.UTC(2024, 0, ids)).toISOString(),
    ...more,
  };
}

const official = (platform: string, group = MANGA_PLUS) => ({
  scanlationGroup: group,
  external: { platform, url: `https://example.org/${platform}` },
});

// Modelled on Ruri Dragon: English only on official platforms, other languages readable here.
const ruri = () => [
  release({ number: 1 }, "en", official("MANGA Plus")),
  release({ number: 2 }, "en", official("MANGA Plus")),
  release({ number: 1 }, "en", official("VIZ", VIZ)),
  release({ number: 1 }, "vi"),
  release({ number: 1 }, "vi", { scanlationGroup: { id: "other", name: "Other" } }),
  release({ number: 2 }, "vi"),
  release({ number: 3 }, "vi"),
  release({ number: 1 }, "fr"),
  release({ number: 2 }, "pt-BR"),
];

describe("Chapters by language", () => {
  it("counts each language's Chapters readable here, most first, leaving External Releases out", () => {
    expect(chaptersByLanguage(ruri()).map(({ language, chapters }) => [language, chapters])).toEqual([
      ["vi", 3],
      ["fr", 1],
      ["pt-br", 1],
      ["en", 0],
    ]);
  });

  it("names the Official Platforms of each language even while official links are hidden", () => {
    const byLanguage = chaptersByLanguage(ruri());
    expect(byLanguage.find((l) => l.language === "en")!.officialPlatforms).toEqual(["MANGA Plus", "VIZ"]);
    expect(byLanguage.find((l) => l.language === "vi")!.officialPlatforms).toEqual([]);
  });

  it("counts Chapters only on an official platform while official links are shown", () => {
    const en = chaptersByLanguage(ruri(), { showExternal: true }).find((l) => l.language === "en")!;
    expect(en).toEqual({ language: "en", chapters: 2, officialPlatforms: ["MANGA Plus", "VIZ"] });
  });

  it("counts a Chapter once whatever its Sources write its language as", () => {
    const byLanguage = chaptersByLanguage([release({ number: 1 }, "en"), release({ number: 1 }, "English"), release({ number: 2 }, "eng")]);
    expect(byLanguage).toEqual([{ language: "en", chapters: 2, officialPlatforms: [] }]);
  });

  it("counts unnumbered Chapters by their title", () => {
    const byLanguage = chaptersByLanguage([
      release({ title: "Extra" }, "fr"),
      release({ title: "extra " }, "fr"),
      release({ title: "Side story" }, "fr"),
    ]);
    expect(byLanguage).toEqual([{ language: "fr", chapters: 2, officialPlatforms: [] }]);
  });
});

describe("readableIn", () => {
  it("is false for my languages when they have only official Releases and official links are hidden", () => {
    expect(readableIn(ruri(), ["en"])).toBe(false);
    expect(readableIn(ruri(), ["en"], { showExternal: true })).toBe(true);
  });

  it("is true when one of my languages has a Release readable here, in any region of it", () => {
    expect(readableIn(ruri(), ["en", "vi"])).toBe(true);
    expect(readableIn([release({ number: 1 }, "pt-BR")], ["pt"])).toBe(true);
    expect(readableIn([release({ number: 1 }, "pt")], ["pt-br"])).toBe(false);
  });
});
