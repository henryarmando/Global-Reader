// How a Chapter and its Release are named and credited, wherever they are shown.
import {
  isExternal,
  type Chapter,
  type ChapterList,
  type ChapterListRow,
  type Gap,
  type ExternalLink,
  type OtherLanguageChapter,
  type Release,
  type Source,
  type Title,
} from "@global-reader/domain";
import type { ReactNode } from "react";
import { languageName } from "./language-filter";
import { followLink, readerHref } from "./router";

/** "Chapter 2: Fog", "Chapter 3", or an extra's own title. */
export function chapterName(row: Pick<ChapterListRow, "chapter">): string {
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

/** A link out to an External Release's page on its official platform, in a new tab. */
export function ExternalLinkOut({ external, className, children }: { external: ExternalLink; className?: string; children: ReactNode }) {
  return (
    <a href={external.url} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}

/** Marks an External Release: where it is read instead of here. */
export function ExternalMark({ external }: { external: ExternalLink }) {
  return (
    <span className="external-mark">
      Read on {external.platform}
      <span aria-hidden="true"> ↗</span>
    </span>
  );
}

/**
 * The link that opens a Release: the reader for one readable here, or the
 * official platform's page, in a new tab, for an External Release.
 */
export function ReleaseLink({
  titleId,
  release,
  className,
  children,
}: {
  titleId: Title["id"];
  release: Release;
  className?: string;
  children: ReactNode;
}) {
  if (isExternal(release)) {
    return (
      <ExternalLinkOut external={release.external} className={className}>
        {children} <ExternalMark external={release.external} />
      </ExternalLinkOut>
    );
  }
  return (
    <a href={readerHref(titleId, release)} onClick={followLink} className={className}>
      {children}
    </a>
  );
}

/** The end of a Chapter: the way on to the next one, or why there is none. */
export function NextChapter({
  titleId,
  next,
  unsure,
  finding,
  onRetry,
}: {
  titleId: Title["id"];
  next?: ChapterListRow;
  /** No next Chapter was found while a Source wasn't answering. */
  unsure?: boolean;
  /** The Chapter List hasn't answered yet, so the next Chapter isn't known. */
  finding?: boolean;
  onRetry?: () => void;
}) {
  if (next && isExternal(next.chosen)) {
    return (
      <ExternalLinkOut external={next.chosen.external} className="next-chapter">
        Next Chapter: read on {next.chosen.external.platform}
        <span aria-hidden="true"> ↗</span>
      </ExternalLinkOut>
    );
  }
  if (next) {
    return (
      <a href={readerHref(titleId, next.chosen)} onClick={followLink} className="next-chapter">
        Next Chapter
      </a>
    );
  }
  if (finding) return <>Looking for the next Chapter…</>;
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

/** Whether a Chapter List has any Chapter readable in my languages (a row of kind `chapter`). */
export function hasReadableChapter(chapters: ChapterList): boolean {
  return chapters.some((c) => c.kind === "chapter");
}

/** "No English or Vietnamese Chapters readable here": wherever a Title has nothing readable in my languages. */
export function nothingReadableText(languages: readonly string[]): string {
  const names = [...new Set(languages)].map(languageName).join(" or ");
  return names ? `No ${names} Chapters readable here` : "No Chapters readable here";
}

/** What a Gap says: missing everywhere, or only on an official platform while official links are hidden. */
export function gapLabel(gap: Gap): string {
  return gap.officialOnly ? "Not readable here (official only)" : "No Source has this Chapter";
}

/** A React key for a Chapter List entry, unique within the list (`index` tells apart extras with the same name). */
export function entryKey(entry: ChapterList[number], index: number): string {
  if (entry.kind === "gap") return `gap-${entry.number}`;
  if (entry.kind === "other-language") return `other-${entry.chapter.number ?? entry.chapter.title}-${index}`;
  return `row-${entry.chosen.sourceId}-${entry.chosen.id}`;
}

/** Adds one language to my synced languages, in one click. */
export function AddLanguageButton({
  language,
  onAddLanguage,
  children,
}: {
  language: string;
  onAddLanguage: (language: string) => void;
  /** The button's text; "Add {language}" unless given. */
  children?: ReactNode;
}) {
  return (
    <button type="button" className="quiet" title={`Add ${languageName(language)} to my languages`} onClick={() => onAddLanguage(language)}>
      {children ?? `Add ${languageName(language)}`}
    </button>
  );
}

/**
 * What a Chapter only in other languages shows after its name: those languages, and
 * a button to add each to my languages in one click (then the Chapter is readable).
 */
export function OnlyInLanguages({
  entry,
  className,
  onAddLanguage,
}: {
  entry: OtherLanguageChapter;
  /** The label's class, as the page's other rows style theirs. */
  className: string;
  onAddLanguage: (language: string) => void;
}) {
  return (
    <>
      <span className={className}>Only in {entry.languages.map(languageName).join(" / ")}</span>
      {entry.languages.map((language) => (
        <AddLanguageButton key={language} language={language} onAddLanguage={onAddLanguage} />
      ))}
    </>
  );
}
