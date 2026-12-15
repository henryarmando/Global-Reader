// How a Chapter and its Release are named and credited, wherever they are shown.
import type { Chapter, ChapterListRow, Release, Source, Title } from "@global-reader/domain";
import { followLink, readerHref } from "./router";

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

/** The end of a Chapter: the way on to the next one, or why there is none. */
export function NextChapter({
  titleId,
  next,
  unsure,
  onRetry,
}: {
  titleId: Title["id"];
  next?: ChapterListRow;
  /** No next Chapter was found while a Source wasn't answering. */
  unsure?: boolean;
  onRetry?: () => void;
}) {
  if (next) {
    return (
      <a href={readerHref(titleId, next.chosen)} onClick={followLink} className="next-chapter">
        Next Chapter
      </a>
    );
  }
  if (!unsure) return <>This is the last Chapter so far.</>;
  return (
    <>
      The next Chapter couldn't be found just now.{" "}
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </>
  );
}

/** Says honestly which of the Title's Sources didn't answer, so what they have is missing. */
export function UnavailableSources({ sources = [], what }: { sources?: Source[]; what: string }) {
  if (sources.length === 0) return null;
  const names = sources.map((s) => s.name).join(", ");
  return (
    <p role="status" className="status unavailable">
      {names} didn't answer just now, so {sources.length > 1 ? "their" : "its"} {what} are missing.
    </p>
  );
}
