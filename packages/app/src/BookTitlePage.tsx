// The Title page of a Book or Light Novel: laid out like a book's own page in a
// shop or e-reader. A cover, the facts in one line, one Read button, and the
// Contents only when the Title has more than one Chapter. Manga, manhwa and
// manhua keep the Chapter List page (TitlePage.tsx).
import {
  nextChapter,
  sameRelease,
  type ChapterListRow,
  type ChapterList,
  type MediaType,
  type ReadingPosition,
  type Release,
  type Source,
  type Title,
  type TitleDetails,
} from "@global-reader/domain";
import { useId, useState, type ReactNode } from "react";
import type { ChapterListAnswer } from "./api";
import {
  chapterName,
  entryKey,
  gapLabel,
  hasReadableChapter,
  OnlyInLanguages,
  ReleaseLink,
  shortChapterName,
  UnavailableSources,
} from "./chapter-display";
import { ChapterDownload, TitleDownloads } from "./downloads/DownloadControls";
import { useDownloads, type DownloadRecord, type TitleSnapshot } from "./downloads/downloads";
import { addingLanguage, LanguageFilter, languageName } from "./language-filter";
import { NothingReadable } from "./nothing-readable";
import { positionLabel } from "./library-controls";
import { followLink, readerHref } from "./router";
import { EDITIONS_SHOWN, orderEditions } from "./editions";
import { downloadSnapshot, useChapterList, type LoadedChapterList } from "./use-chapter-list";

/** The Release a Reading Position was read in. */
const positionRelease = (position: ReadingPosition) => ({ sourceId: position.sourceId, id: position.releaseId });

/** Media made of text: they get the book page rather than the Chapter List page. */
export function isTextMedia(mediaType: MediaType): boolean {
  return mediaType === "Book" || mediaType === "Light Novel";
}

export function BookTitlePage({
  titleId,
  title,
  languages,
  onLanguagesChange,
  position,
  firstChapterList,
  library,
  onFail,
}: {
  titleId: Title["id"];
  title: TitleDetails;
  languages: string[];
  onLanguagesChange: (languages: string[]) => void;
  position: ReadingPosition | null;
  /** The Chapter List as first shown, already asked for. */
  firstChapterList?: Promise<ChapterListAnswer>;
  /** The Library controls: Add to Library and the Reading Status. */
  library: ReactNode;
  onFail: (e: unknown) => void;
}) {
  const [groupId, setGroupId] = useState("");
  const loaded = useChapterList(titleId, { languages, groupId, sort: "oldest", first: firstChapterList }, onFail);
  const { list } = loaded;
  const answer = list.kind === "ready" ? list.value : undefined;
  const entries = answer?.chapters ?? [];
  const single = entries.length === 1 && entries[0]!.kind === "chapter" ? entries[0] : undefined;
  const snapshot = answer && downloadSnapshot(titleId, title, answer, "oldest");
  const downloads = useDownloads();

  const editions = single ? [single.chosen, ...single.alternatives] : [];
  const [editionChoice, setEditionChoice] = useState<Release | undefined>(undefined);
  const edition =
    (editionChoice && editions.find((r) => sameRelease(r, editionChoice))) ??
    (position && editions.find((r) => sameRelease(r, positionRelease(position)))) ??
    single?.chosen;

  return (
    <>
      <div className="book">
        <BookCover title={title} />
        <div className="book-info">
          <p className="book-kind">{title.mediaType}</p>
          <h2 className="title-name title-page-name book-name">{title.title}</h2>
          {title.authors.length > 0 && <p className="book-byline">by {title.authors.join(", ")}</p>}
          <BookFacts title={title} languages={answer?.languages ?? []} />

          <div className="book-actions">
            {answer && entries.length > 0 ? (
              <ReadButton titleId={titleId} position={position} single={single} edition={edition} rows={snapshot?.rows ?? []} />
            ) : (
              <span className="book-read waiting" aria-hidden="true">
                Read
              </span>
            )}
            {single && edition && (
              <ChapterDownload
                row={{ ...single, chosen: edition }}
                name="this book"
                snapshot={snapshot}
                downloads={downloads}
              />
            )}
            <div className="book-library" role="group" aria-label="Library">
              {library}
            </div>
          </div>

          {editions.length > 1 && edition && (
            <Editions editions={editions} chosen={edition} sources={answer?.sources ?? []} onChoose={setEditionChoice} />
          )}

          {title.description && <p className="description book-description">{title.description}</p>}
        </div>
      </div>

      {list.kind === "loading" && <p className="status">Loading…</p>}
      {list.kind === "failed" && (
        <p role="alert" className="error">
          {list.message}
        </p>
      )}
      {loaded.refreshFailed && answer && (
        <p role="alert" className="error">
          The Contents couldn't be updated just now, so they show what loaded before. Try again in a moment.
        </p>
      )}
      {answer && <UnavailableSources sources={answer.unavailableSources} what="Chapters" />}
      {answer && !single && (
        <Contents
          titleId={titleId}
          answer={answer}
          loaded={loaded}
          languages={languages}
          onLanguagesChange={onLanguagesChange}
          groupId={groupId}
          onGroupChange={setGroupId}
          position={position}
          snapshot={snapshot}
          downloads={downloads}
        />
      )}
    </>
  );
}

/** The cover, or a plain typeset one when the Sources have none. */
function BookCover({ title }: { title: TitleDetails }) {
  if (title.coverUrl) return <img className="cover book-cover" src={title.coverUrl} alt={`Cover of ${title.title}`} />;
  return (
    <div className="cover book-cover cover-typeset" aria-hidden="true">
      <span className="cover-typeset-title">{title.title}</span>
      <span className="cover-typeset-rule" />
      {title.authors.length > 0 && <span className="cover-typeset-author">{title.authors.join(", ")}</span>}
    </div>
  );
}

/** The facts in one quiet line: Sources, languages, Publication Status, Content Rating, Genres. */
function BookFacts({ title, languages }: { title: TitleDetails; languages: string[] }) {
  const sources = [...new Set(title.sources.map(({ source }) => source.name))];
  const facts = [
    ...sources,
    ...[...new Set(languages)].map(languageName),
    title.status === "Unknown" ? undefined : title.status,
    title.contentRating,
  ].filter((f): f is string => !!f);
  return (
    <section className="book-facts" aria-label="About this Title">
      <ul className="book-fact-line">
        {facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      {title.genres.length > 0 && <p className="book-genres">{title.genres.join(", ")}</p>}
      <UnavailableSources sources={title.unavailableSources} what="details" />
    </section>
  );
}

/** "42%" or "page 3 of 10": how far into a Chapter a Reading Position is, when known. */
function progressInChapter(position: ReadingPosition): string | undefined {
  const { location } = position;
  if (location.kind === "page") return `page ${location.index + 1} of ${location.pageCount}`;
  if (location.atEnd) return "100%";
  return location.progress === undefined ? undefined : `${Math.round(location.progress * 100)}%`;
}

/** Whether a Reading Position is still at the start of its Chapter. */
function atStart({ location }: ReadingPosition): boolean {
  if (location.kind === "page") return location.index === 0;
  if (location.atEnd) return false;
  return location.progress !== undefined ? Math.round(location.progress * 100) === 0 : location.locator === "0:0";
}

/** The one primary action: Read from the start, or Continue reading from my Reading Position. */
function ReadButton({
  titleId,
  position,
  single,
  edition,
  rows,
}: {
  titleId: Title["id"];
  position: ReadingPosition | null;
  single?: ChapterListRow;
  edition?: Release;
  rows: ChapterListRow[];
}) {
  let href: string | undefined;
  let label: string;
  if (single) {
    if (!edition) return null;
    href = readerHref(titleId, edition);
    // A position still at the very start is nothing to continue from: opening the book and leaving it.
    const here =
      position && sameRelease(positionRelease(position), edition) && !atStart(position) ? position : undefined;
    const progress = here && progressInChapter(here);
    label = here ? (progress ? `Continue reading · ${progress}` : "Continue reading") : "Read";
  } else if (position) {
    // A Text Chapter read to its end goes on with the next one.
    const next =
      position.location.kind === "text" && position.location.atEnd
        ? nextChapter(rows, { release: positionRelease(position), chapter: position.chapter })
        : undefined;
    if (next) {
      return (
        <ReleaseLink className="button book-read" titleId={titleId} release={next.chosen}>
          Continue reading · {shortChapterName(next.chapter)}
        </ReleaseLink>
      );
    }
    href = readerHref(titleId, positionRelease(position));
    const progress = position.location.kind === "text" ? progressInChapter(position) : undefined;
    label = `Continue reading · ${positionLabel(position)}${progress ? ` · ${progress}` : ""}`;
  } else {
    const first = rows[0];
    if (!first) return null;
    href = readerHref(titleId, first.chosen);
    label = "Read";
  }
  return (
    <a className="button book-read" href={href} onClick={followLink}>
      {label}
    </a>
  );
}

/** The same Book from more than one Source or edition, as a small choice; past a few, the rest on request. */
function Editions({
  editions,
  chosen,
  sources,
  onChoose,
}: {
  editions: Release[];
  chosen: Release;
  sources: Source[];
  onChoose: (release: Release) => void;
}) {
  const id = useId();
  const [showAll, setShowAll] = useState(false);
  const ordered = orderEditions(editions, sources);
  const shown = showAll
    ? ordered
    : ordered.filter((e, i) => i < EDITIONS_SHOWN || sameRelease(e.release, chosen));
  const hidden = ordered.length - shown.length;
  return (
    <div className="editions" role="radiogroup" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className="control-label">
        Edition
      </span>
      {shown.map(({ release, label }) => (
        <label key={`${release.sourceId}/${release.id}`} className="edition">
          <input
            type="radio"
            name={`${id}-edition`}
            checked={sameRelease(release, chosen)}
            onChange={() => onChoose(release)}
          />
          <span>{label}</span>
        </label>
      ))}
      {hidden > 0 && (
        <button type="button" className="quiet more-editions" onClick={() => setShowAll(true)}>
          More editions ({hidden})
        </button>
      )}
    </div>
  );
}

/** A multi-Chapter text Title's Chapters, by Volume, with read marks. Filters only when they offer a choice. */
function Contents({
  titleId,
  answer,
  loaded,
  languages,
  onLanguagesChange,
  groupId,
  onGroupChange,
  position,
  snapshot,
  downloads,
}: {
  titleId: Title["id"];
  answer: ChapterListAnswer;
  loaded: LoadedChapterList;
  languages: string[];
  onLanguagesChange: (languages: string[]) => void;
  groupId: string;
  onGroupChange: (groupId: string) => void;
  position: ReadingPosition | null;
  snapshot?: TitleSnapshot;
  downloads: Map<string, DownloadRecord>;
}) {
  const { offered } = loaded;
  const chooseLanguage = offered.languages.length > 1 || answer.chapters.length === 0;
  const chooseGroup = offered.groups.length > 1;
  const rows = answer.chapters.filter((e): e is ChapterListRow => e.kind === "chapter");
  const read = rows.filter((r) => r.read).length;
  const addLanguage = addingLanguage(languages, onLanguagesChange);

  return (
    <section className="contents" aria-labelledby="contents-heading">
      <div className="contents-head">
        <h3 id="contents-heading">Contents</h3>
        {rows.length > 0 && (
          <span className="status">
            {rows.length} Chapters{read > 0 ? ` · ${read} read` : ""}
          </span>
        )}
      </div>
      <details className="contents-options">
        <summary>Options</summary>
        <div className="contents-options-body">
          {chooseLanguage && <LanguageFilter available={offered.languages} chosen={languages} onChange={onLanguagesChange} />}
          {chooseGroup && (
            <label>
              Scanlation Group{" "}
              <select aria-label="Scanlation Group" value={groupId} onChange={(e) => onGroupChange(e.target.value)}>
                <option value="">All groups</option>
                {offered.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <TitleDownloads snapshot={snapshot} />
        </div>
      </details>

      {!hasReadableChapter(answer.chapters) && (
        <NothingReadable
          languages={languages}
          byLanguage={answer.chaptersByLanguage}
          group={offered.groups.find((g) => g.id === groupId)?.name}
          onAddLanguage={addLanguage}
        />
      )}
      {answer.chapters.length > 0 && (
        <ul className="chapter-list contents-list" aria-label="Chapter List">
          {answer.chapters.map((entry, i) => {
            const volume = volumeOf(entry);
            const previous = i > 0 ? volumeOf(answer.chapters[i - 1]!) : undefined;
            return [
              volume !== undefined && volume !== previous && (
                <li key={`volume-${volume}-${i}`} role="presentation" className="volume">
                  <h4>Volume {volume}</h4>
                </li>
              ),
              entry.kind === "gap" ? (
                <li key={entryKey(entry, i)} className="contents-row gap">
                  <span className="chapter-name">Chapter {entry.number}</span>
                  <span className="status">{gapLabel(entry)}</span>
                </li>
              ) : entry.kind === "other-language" ? (
                <li key={entryKey(entry, i)} className="contents-row gap other-language">
                  <span className="chapter-name">{chapterName(entry)}</span>
                  <OnlyInLanguages entry={entry} className="status" onAddLanguage={addLanguage} />
                </li>
              ) : (
                <ContentsRow
                  key={entryKey(entry, i)}
                  titleId={titleId}
                  row={entry}
                  here={!!position && [entry.chosen, ...entry.alternatives].some((r) => sameRelease(r, positionRelease(position)))}
                  snapshot={snapshot}
                  downloads={downloads}
                />
              ),
            ];
          })}
        </ul>
      )}
    </section>
  );
}

function volumeOf(entry: ChapterList[number]): number | undefined {
  return entry.kind === "gap" ? entry.volume : entry.chapter.volume;
}

function ContentsRow({
  titleId,
  row,
  here,
  snapshot,
  downloads,
}: {
  titleId: Title["id"];
  row: ChapterListRow;
  /** My Reading Position is in this Chapter. */
  here: boolean;
  snapshot?: TitleSnapshot;
  downloads: Map<string, DownloadRecord>;
}) {
  return (
    <li className={row.read ? "contents-row read" : "contents-row"}>
      <ReleaseLink className="chapter-name" titleId={titleId} release={row.chosen}>
        {chapterName(row)}
      </ReleaseLink>
      {here && !row.read && <span className="here-mark">Reading</span>}
      {row.read && <span className="read-mark">Read</span>}
      <span className="contents-download">
        <ChapterDownload row={row} snapshot={snapshot} downloads={downloads} />
      </span>
    </li>
  );
}
