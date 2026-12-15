// The Title page: a Title's details and its one Chapter List merged across all its Listings.
import type { ChapterListRow, Gap, LibraryEntry, ReadingPosition, Release, Source, Title, TitleDetails } from "@global-reader/domain";
import { useCallback, useEffect, useState } from "react";
import {
  getChapterList,
  getLibraryEntry,
  getPreferences,
  getReadingPosition,
  getTitle,
  saveToLibrary,
  setPreferredGroup,
  UnauthorizedError,
  setPreferences,
  type ChapterListAnswer,
} from "./api";
import { ChapterDownload, TitleDownloads, VolumeDownload } from "./downloads/DownloadControls";
import { useDownloads, type DownloadRecord, type TitleSnapshot } from "./downloads/downloads";
import { LibraryToggle, positionLabel, StatusSelect } from "./LibraryPage";
import { followLink, readerHref } from "./router";

type Load<T> = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; value: T };

export function TitlePage({ titleId, onLocked }: { titleId: Title["id"]; onLocked: () => void }) {
  const [title, setTitle] = useState<Load<TitleDetails>>({ kind: "loading" });
  const [languages, setLanguages] = useState<string[] | null>(null);
  const [position, setPosition] = useState<ReadingPosition | null>(null);
  /** My Library entry for this Title: null when it isn't in my Library, undefined until known. */
  const [entry, setEntry] = useState<LibraryEntry | null | undefined>(undefined);

  const fail = useCallback(
    (e: unknown, message: string) => {
      if (e instanceof UnauthorizedError) onLocked();
      return { kind: "failed" as const, message };
    },
    [onLocked],
  );

  useEffect(() => {
    let live = true;
    getTitle(titleId).then(
      (value) => live && setTitle({ kind: "ready", value }),
      (e) => live && setTitle(fail(e, "This Title couldn't be loaded.")),
    );
    getReadingPosition(titleId).then(
      (value) => live && setPosition(value),
      (e) => fail(e, ""),
    );
    getLibraryEntry(titleId).then(
      (value) => live && setEntry(value),
      (e) => fail(e, ""),
    );
    getPreferences().then(
      (prefs) => live && setLanguages(prefs.languages),
      (e) => {
        fail(e, "");
        if (live) setLanguages([]);
      },
    );
    return () => {
      live = false;
    };
  }, [titleId, fail]);

  async function changeLanguages(next: string[]) {
    setLanguages(next);
    try {
      await setPreferences({ languages: next });
    } catch (e) {
      fail(e, "");
    }
  }

  return (
    <article className="title-page">
      <p>
        <a href="/" onClick={followLink} className="back">
          ← Search
        </a>
      </p>
      {title.kind === "loading" && <p className="status">Loading…</p>}
      {title.kind === "failed" && (
        <p role="alert" className="error">
          {title.message}
        </p>
      )}
      {title.kind === "ready" && <TitleHeader title={title.value} />}
      {title.kind === "ready" && (
        <div className="library-actions" role="group" aria-label="Library">
          {entry && (
            <StatusSelect
              status={entry.status}
              onChange={(status) => {
                setEntry({ ...entry, status });
                saveToLibrary(titleId, status).then(setEntry, (e) => fail(e, ""));
              }}
            />
          )}
          <LibraryToggle titleId={titleId} inLibrary={entry === undefined ? undefined : entry !== null} onChange={setEntry} onFail={(e) => fail(e, "")} />
        </div>
      )}
      {title.kind === "ready" && position && <ContinueReading titleId={titleId} position={position} />}
      {title.kind === "ready" && languages && (
        <ChapterListSection
          titleId={titleId}
          title={title.value}
          languages={languages}
          onLanguagesChange={changeLanguages}
          onFail={(e) => fail(e, "")}
        />
      )}
    </article>
  );
}

/** Takes me back to my Reading Position. */
function ContinueReading({ titleId, position }: { titleId: Title["id"]; position: ReadingPosition }) {
  return (
    <p className="continue">
      <a
        href={readerHref(titleId, { sourceId: position.sourceId, id: position.releaseId })}
        onClick={followLink}
        className="button"
      >
        Continue reading: {positionLabel(position)}
      </a>
    </p>
  );
}

function TitleHeader({ title }: { title: TitleDetails }) {
  return (
    <header className="title-header">
      {title.coverUrl ? (
        <img className="cover" src={title.coverUrl} alt={`Cover of ${title.title}`} />
      ) : (
        <div className="cover cover-missing" aria-hidden="true" />
      )}
      <div>
        <h2 className="title-name title-page-name">{title.title}</h2>
        {title.description && <p className="description">{title.description}</p>}
        <section aria-label="About this Title">
          <dl className="facts">
            <dt>Media Type</dt>
            <dd>{title.mediaType}</dd>
            {title.authors.length > 0 && (
              <>
                <dt>{title.authors.length > 1 ? "Authors" : "Author"}</dt>
                <dd>{title.authors.join(", ")}</dd>
              </>
            )}
            {title.genres.length > 0 && (
              <>
                <dt>Genres</dt>
                <dd>{title.genres.join(", ")}</dd>
              </>
            )}
            <dt>Status</dt>
            <dd>{title.status}</dd>
            <dt>Content Rating</dt>
            <dd>{title.contentRating}</dd>
            <dt>Sources</dt>
            <dd>{title.sources.map(({ source }) => source.name).join(", ")}</dd>
          </dl>
          <UnavailableSources sources={title.unavailableSources} what="details" />
        </section>
      </div>
    </header>
  );
}

function ChapterListSection({
  titleId,
  title,
  languages,
  onLanguagesChange,
  onFail,
}: {
  titleId: Title["id"];
  title: TitleDetails;
  languages: string[];
  onLanguagesChange: (languages: string[]) => void;
  onFail: (e: unknown) => void;
}) {
  const [sort, setSort] = useState<"oldest" | "newest">("oldest");
  const [groupId, setGroupId] = useState("");
  const [list, setList] = useState<Load<ChapterListAnswer>>({ kind: "loading" });
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let live = true;
    getChapterList(titleId, { languages, scanlationGroupId: groupId || undefined, sort }).then(
      (value) => live && setList({ kind: "ready", value }),
      (e) => {
        onFail(e);
        if (live) setList({ kind: "failed", message: "The Chapter List couldn't be loaded." });
      },
    );
    return () => {
      live = false;
    };
  }, [titleId, languages, groupId, sort, reloads]);

  async function choose(release: Release) {
    if (!release.scanlationGroup) return;
    try {
      await setPreferredGroup(titleId, release.scanlationGroup.id);
      setReloads((n) => n + 1);
    } catch (e) {
      onFail(e);
    }
  }

  const answer = list.kind === "ready" ? list.value : undefined;
  const allLanguages = [...new Set([...(answer?.languages ?? []), ...languages])].sort();
  const sources = new Map((answer?.sources ?? []).map((s) => [s.id, s]));
  const downloads = useDownloads();
  const snapshot = answer && downloadSnapshot(titleId, title, answer, sort);

  return (
    <section className="chapters" aria-labelledby="chapters-heading">
      <h3 id="chapters-heading">Chapters</h3>
      <div className="chapter-controls">
        <fieldset className="languages">
          <legend>My languages</legend>
          {allLanguages.map((language) => (
            <label key={language}>
              <input
                type="checkbox"
                checked={languages.includes(language)}
                onChange={(e) =>
                  onLanguagesChange(
                    e.target.checked ? [...languages, language] : languages.filter((l) => l !== language),
                  )
                }
              />
              {language}
            </label>
          ))}
        </fieldset>
        <label>
          Scanlation Group{" "}
          <select aria-label="Scanlation Group" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">All groups</option>
            {answer?.scanlationGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort{" "}
          <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as "oldest" | "newest")}>
            <option value="oldest">Oldest first</option>
            <option value="newest">Newest first</option>
          </select>
        </label>
      </div>

      {list.kind === "loading" && <p className="status">Loading Chapters…</p>}
      {list.kind === "failed" && (
        <p role="alert" className="error">
          {list.message}
        </p>
      )}
      {answer && <UnavailableSources sources={answer.unavailableSources} what="Chapters" />}
      {answer && answer.entries.length === 0 && <p className="status">No Chapters in these languages.</p>}
      {answer && answer.entries.length > 0 && <TitleDownloads snapshot={snapshot} />}
      {answer && answer.entries.length > 0 && (
        <ul className="chapter-list" aria-label="Chapter List">
          {answer.entries.map((entry, i) => {
            const volume = volumeOf(entry);
            const previous = i > 0 ? volumeOf(answer.entries[i - 1]!) : undefined;
            const key = entry.kind === "gap" ? `gap-${entry.number}` : `row-${entry.chosen.sourceId}-${entry.chosen.id}`;
            return [
              volume !== undefined && volume !== previous && (
                <li key={`volume-${volume}-${i}`} role="presentation" className="volume">
                  <h4>Volume {volume}</h4>
                  <VolumeDownload volume={volume} snapshot={snapshot} />
                </li>
              ),
              entry.kind === "gap" ? (
                <GapRow key={key} gap={entry} />
              ) : (
                <ChapterRow
                  key={key}
                  titleId={titleId}
                  row={entry}
                  sources={sources}
                  onChoose={choose}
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

/** Says honestly which of the Title's Sources didn't answer, so what they have is missing. */
function UnavailableSources({ sources = [], what }: { sources?: Source[]; what: string }) {
  if (sources.length === 0) return null;
  const names = sources.map((s) => s.name).join(", ");
  return (
    <p role="status" className="status unavailable">
      {names} didn't answer just now, so {sources.length > 1 ? "their" : "its"} {what} are missing.
    </p>
  );
}

/** What downloads need to know about the Chapter List as shown, in reading order. */
function downloadSnapshot(
  titleId: Title["id"],
  title: TitleDetails,
  answer: ChapterListAnswer,
  sort: "oldest" | "newest",
): TitleSnapshot {
  const rows = answer.entries.filter((e): e is ChapterListRow => e.kind === "chapter");
  return { titleId, title, rows: sort === "newest" ? rows.reverse() : rows, sources: answer.sources };
}

function volumeOf(entry: ChapterListRow | Gap): number | undefined {
  return entry.kind === "gap" ? entry.volume : entry.chapter.volume;
}

export function chapterName(row: ChapterListRow): string {
  const { number, title } = row.chapter;
  if (number === undefined) return title ?? "Extra";
  return title ? `Chapter ${number}: ${title}` : `Chapter ${number}`;
}

function GapRow({ gap }: { gap: Gap }) {
  return (
    <li className="chapter-row gap">
      <span className="chapter-name">Chapter {gap.number}</span>
      <span className="credit">No Source has this Chapter</span>
    </li>
  );
}

function ChapterRow({
  titleId,
  row,
  sources,
  onChoose,
  snapshot,
  downloads,
}: {
  titleId: Title["id"];
  row: ChapterListRow;
  sources: Map<string, Source>;
  onChoose: (release: Release) => void;
  snapshot?: TitleSnapshot;
  downloads: Map<string, DownloadRecord>;
}) {
  const [open, setOpen] = useState(false);
  const name = chapterName(row);
  return (
    <li className={row.read ? "chapter-row read" : "chapter-row"}>
      <div className="chapter-main">
        <a className="chapter-name" href={readerHref(titleId, row.chosen)} onClick={followLink}>
          {name}
        </a>
        {row.read && <span className="read-mark">Read</span>}
        {row.groupChanged && <span className="group-change">New group</span>}
        <Credit release={row.chosen} sources={sources} />
        {row.alternatives.length > 0 && (
          <button type="button" className="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
            Other Releases
          </button>
        )}
        <ChapterDownload row={row} snapshot={snapshot} downloads={downloads} />
      </div>
      {open && (
        <ul className="alternatives" aria-label={`Other Releases of ${name.split(":")[0]}`}>
          {row.alternatives.map((release) => (
            <li key={`${release.sourceId}-${release.id}`}>
              <Credit release={release} sources={sources} />
              {release.scanlationGroup && (
                <button
                  type="button"
                  className="quiet"
                  onClick={() => {
                    setOpen(false);
                    onChoose(release);
                  }}
                >
                  Choose {release.scanlationGroup.name} · {release.language} ·{" "}
                  {sources.get(release.sourceId)?.name ?? release.sourceId}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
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
