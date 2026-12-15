// The next Chapter rule: the row after the open Chapter's number in the Chapter List,
// whichever Release of that Chapter is open.
import { describe, expect, it } from "vitest";
import { buildChapterList, nextChapter, type Chapter, type ChapterListRow, type Release } from "../src/index";

let ids = 0;
function release(chapter: Chapter, more: Partial<Release> = {}): Release {
  ids += 1;
  return {
    id: `r${ids}`,
    sourceId: "mangadex",
    listingId: "csm",
    chapter,
    language: "en",
    publishedAt: new Date(Date.UTC(2020, 0, ids)).toISOString(),
    ...more,
  };
}

const rowsOf = (releases: Release[], languages = ["en"]) =>
  buildChapterList(releases, { languages }).filter((e): e is ChapterListRow => e.kind === "chapter");

const numberOf = (row: ChapterListRow | undefined) => row?.chapter.number;

describe("the next Chapter", () => {
  it("follows the open Release's row, even when another group's Release is the chosen one", () => {
    const groupA = { id: "a", name: "A" };
    const groupB = { id: "b", name: "B" };
    const three = release({ number: 3 }, { scanlationGroup: groupA });
    const rows = rowsOf([
      three,
      release({ number: 3 }, { scanlationGroup: groupB }),
      release({ number: 4 }, { scanlationGroup: groupB }),
    ]);

    expect(numberOf(nextChapter(rows, { release: three }))).toBe(4);
  });

  it("is found by the Chapter's number when the open Release isn't in the Chapter List", () => {
    // A Release in a language I don't read, or from a Listing that didn't answer this time.
    const spanish = release({ number: 3 }, { language: "es" });
    const rows = rowsOf([release({ number: 2 }), release({ number: 3 }), release({ number: 3.5 }), release({ number: 4 })]);

    expect(numberOf(nextChapter(rows, { release: spanish, chapter: spanish.chapter }))).toBe(3.5);
    expect(numberOf(nextChapter(rows, { release: spanish, chapter: { number: 3.2 } }))).toBe(3.5);
  });

  it("is the row after an extra that shares its title", () => {
    const extra = release({ title: "Bonus" }, { language: "es" });
    const rows = rowsOf([release({ number: 1 }), release({ title: "Bonus" }), release({ number: 2 })]);

    expect(numberOf(nextChapter(rows, { release: extra, chapter: extra.chapter }))).toBe(2);
  });

  it("is unknown when neither the Release nor its Chapter can be placed", () => {
    const rows = rowsOf([release({ number: 1 }), release({ number: 2 })]);

    expect(nextChapter(rows, { release: { sourceId: "mangadex", id: "elsewhere" } })).toBeUndefined();
    expect(nextChapter(rows, { release: rows[1]!.chosen })).toBeUndefined();
  });
});
