// The benchmark's pure parts: turning a search's stream into per-Source times, and the
// table it writes. The benchmark itself runs by hand against live Sources, never here.
import { describe, expect, it } from "vitest";
import type { SearchProgress, Title } from "@global-reader/domain";
import { formatReport, searchTimings, type BenchmarkRun } from "./report";

const gutenberg = { id: "gutenberg", name: "Project Gutenberg" };
const wikisource = { id: "wikisource", name: "Wikisource" };

function title(id: string, sourceIds: string[]): Title {
  return {
    id,
    title: id,
    mediaType: "Book",
    authors: [],
    contentRating: "Safe",
    status: "Completed",
    listings: sourceIds.map((sourceId) => ({
      id: `${sourceId}-${id}`,
      sourceId,
      title: id,
      mediaType: "Book",
      authors: [],
      contentRating: "Safe",
    })),
  } as Title;
}

describe("searchTimings", () => {
  it("times each Source's first result and its answer, and the whole search", () => {
    const snapshots: { atMs: number; progress: SearchProgress }[] = [
      { atMs: 5, progress: { sources: [{ source: gutenberg, state: "searching" }, { source: wikisource, state: "searching" }], titles: [], done: false } },
      { atMs: 300, progress: { sources: [{ source: gutenberg, state: "answered" }, { source: wikisource, state: "searching" }], titles: [title("moby", ["gutenberg"])], done: false } },
      { atMs: 2100, progress: { sources: [{ source: gutenberg, state: "answered" }, { source: wikisource, state: "answered" }], titles: [title("moby", ["gutenberg", "wikisource"])], done: true } },
    ];

    expect(searchTimings(snapshots)).toEqual({
      doneMs: 2100,
      sources: [
        { source: gutenberg, state: "answered", firstResultMs: 300, answeredMs: 300 },
        { source: wikisource, state: "answered", firstResultMs: 2100, answeredMs: 2100 },
      ],
    });
  });

  it("leaves out a first result a Source never gave, and keeps it unavailable", () => {
    const snapshots: { atMs: number; progress: SearchProgress }[] = [
      { atMs: 900, progress: { sources: [{ source: wikisource, state: "unavailable" }], titles: [], done: true } },
    ];

    expect(searchTimings(snapshots)).toEqual({
      doneMs: 900,
      sources: [{ source: wikisource, state: "unavailable", answeredMs: 900 }],
    });
  });
});

describe("formatReport", () => {
  it("writes the run's facts, then search, Title page and reader tables, cold and warm", () => {
    const run: BenchmarkRun = {
      date: "2026-12-16",
      commit: "3c75821",
      environment: ["Node v22.20.0, linux x64"],
      notes: ["MangaDex@Home is blocked here."],
      server: { startMs: 712, rssBeforeFirstSearchMb: 105, rssAfterFirstSearchMb: 805 },
      titles: [
        {
          name: "Moby-Dick",
          search: {
            cold: { doneMs: 2840, sources: [{ source: gutenberg, state: "answered", firstResultMs: 2800, answeredMs: 2800 }, { source: wikisource, state: "unavailable", answeredMs: 2840 }] },
            warm: { doneMs: 1990, sources: [{ source: gutenberg, state: "answered", firstResultMs: 12, answeredMs: 12 }, { source: wikisource, state: "answered", answeredMs: 1990 }] },
          },
          titlePage: {
            cold: { details: { ms: 9900 }, chapters: { ms: 4012.4 }, readVisible: { ms: 9950 } },
            warm: { details: { ms: 5900 }, chapters: { ms: 48 }, readVisible: { ms: 5930 } },
          },
          reader: {
            release: "gutenberg",
            cold: { content: { ms: 4100 }, firstContent: { ms: 4600 } },
            warm: { content: { ms: 900 }, firstContent: { note: "blocked" } },
          },
        },
        { name: "Buster Brown", search: { cold: { sources: [] }, warm: { sources: [] } }, note: "Not found in search" },
      ],
    };

    expect(formatReport(run)).toBe(`# Global Reader speed benchmark

- Date: 2026-12-16
- Commit: 3c75821
- Node v22.20.0, linux x64
- Server start: 712 ms; memory 105 MB before the first search, 805 MB after

Notes:

- MangaDex@Home is blocked here.

## Search

Times from sending the search: when the Source's first result arrived, and when it answered (or failed).

| Title | Source | Cold first result | Cold answered | Warm first result | Warm answered |
| --- | --- | --- | --- | --- | --- |
| Moby-Dick | Project Gutenberg | 2.80 s | 2.80 s | 12 ms | 12 ms |
| Moby-Dick | Wikisource | — | 2.84 s (unavailable) | — | 1.99 s |
| Moby-Dick | All Sources done |  | 2.84 s |  | 1.99 s |
| Buster Brown | All Sources done |  | — |  | — |

## Title page

Times from opening the Title page: its details and Chapter List answers, and Read visible.

| Title | Cold details | Cold Chapter List | Cold Read visible | Warm details | Warm Chapter List | Warm Read visible |
| --- | --- | --- | --- | --- | --- | --- |
| Moby-Dick | 9.90 s | 4.01 s | 9.95 s | 5.90 s | 48 ms | 5.93 s |
| Buster Brown | — | — | — | — | — | — |

## Reader

Times from opening the reader: the Release content answer, and the first content shown.

| Title | Release from | Cold content | Cold first content | Warm content | Warm first content |
| --- | --- | --- | --- | --- | --- |
| Moby-Dick | gutenberg | 4.10 s | 4.60 s | 900 ms | — (blocked) |
| Buster Brown | — | — | — | — | — |

## Titles not measured in full

- Buster Brown: Not found in search
`);
  });
});
