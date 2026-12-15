// How a Chapter and its Release are named and credited, wherever they are shown.
import type { Chapter, ChapterListRow, Release, Source } from "@global-reader/domain";

/** "Chapter 2: Fog", "Chapter 3", or an extra's own title. */
export function chapterName(row: ChapterListRow): string {
  const { number, title } = row.chapter;
  if (number === undefined) return title ?? "Extra";
  return title ? `Chapter ${number}: ${title}` : `Chapter ${number}`;
}

/** "Chapter 3" or the extra's title: a Chapter's short name. */
export function shortChapterName({ number, title }: Chapter): string {
  return number === undefined ? (title ?? "Extra") : `Chapter ${number}`;
}

/** Credits the Scanlation Group and the Source of a Release. */
export function Credit({ release, sources }: { release: Release; sources: Map<string, Source> }) {
  const source = sources.get(release.sourceId);
  const date = new Date(release.publishedAt).toLocaleDateString(undefined, { dateStyle: "medium" });
  return (
    <span className="credit">
      {release.scanlationGroup?.name ?? "No group"} · {release.language} ·{" "}
      {source?.homepage ? <a href={source.homepage}>{source.name}</a> : (source?.name ?? release.sourceId)} ·{" "}
      <time dateTime={release.publishedAt}>{date}</time>
    </span>
  );
}
