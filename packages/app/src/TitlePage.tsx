// The Title page: a Title's details and its one Chapter List merged across all its Listings.
import {
  isExternal,
  type ChapterListRow,
  type ChapterList,
  type Gap,
  type LibraryItem,
  type OtherLanguageChapter,
  type ReadingPosition,
  type Release,
  type Source,
  type Title,
  type TitleDetails,
} from "@global-reader/domain";
import { useCallback, useEffect, useState } from "react";
import {
  getChapterList,
  type ChapterListAnswer,
  getLibraryItem,
  getPreferences,
  getReadingPosition,
  getTitle,
  isOffline,
  saveToLibrary,
  setPreferredGroup,
  UnauthorizedError,
  setPreferences,
} from "./api";
import { ChapterDownload, TitleDownloads, VolumeDownload } from "./downloads/DownloadControls";
import { useDownloads, type DownloadRecord, type TitleSnapshot } from "./downloads/downloads";
import { downloadedTitles, OfflineChapterList, OfflineNotice } from "./downloads/OfflineViews";
import {
  chapterName,
  Credit,
  ExternalLinkOut,
  ExternalMark,
  OnlyInLanguages,
  ReleaseLink,
  UnavailableSources,
} from "./chapter-display";
import { LanguageFilter } from "./language-filter";
import { NothingReadable } from "./nothing-readable";
import { LibraryToggle, positionLabel, StatusSelect } from "./library-controls";
import { BookTitlePage, isTextMedia } from "./BookTitlePage";
import { followLink, readerHref } from "./router";
import { downloadSnapshot, useChapterList, type ChapterSort, type Load } from "./use-chapter-list";

/** The Title page: from the server, or from what this device's downloads kept when the server can't be reached. */
export function TitlePage({ titleId, onLocked }: { titleId: Title["id"]; onLocked: () => void }) {
  const [offline, setOffline] = useState(false);
  return offline ? (
    <OfflineTitlePage titleId={titleId} />
  ) : (
    <OnlineTitlePage titleId={titleId} onLocked={onLocked} onOffline={() => setOffline(true)} />
  );
}

function OfflineTitlePage({ titleId }: { titleId: Title["id"] }) {
  const downloaded = downloadedTitles(useDownloads()).find((t) => t.titleId === titleId);
  return (
    <article className="title-page">
      <p>
        <a href="/library" onClick={followLink} className="back">
          ← Library
        </a>
      </p>
      {downloaded ? (
        <>
          {/* Covers come from the server, so none is shown offline. */}
          <TitleHeader title={{ ...downloaded.title, coverUrl: undefined, unavailableSources: [] }} />
          <OfflineNotice>Showing the Chapters downloaded to this device.</OfflineNotice>
          <OfflineChapterList titleId={titleId} records={downloaded.records} />
        </>
      ) : (
        <OfflineNotice>Nothing of this Title is downloaded to this device, so it can't be shown.</OfflineNotice>
      )}
    </article>
  );
}

function OnlineTitlePage({
  titleId,
  onLocked,
  onOffline,
}: {
  titleId: Title["id"];
  onLocked: () => void;
  onOffline: () => void;
}) {
  const [title, setTitle] = useState<Load<TitleDetails>>({ kind: "loading" });
  const [languages, setLanguages] = useState<string[] | null>(null);
  /** The "Show official links" checkbox, and the setting the server has saved, which the Chapter List follows. */
  const [showOfficialLinks, setShowOfficialLinks] = useState(false);
  const [savedOfficialLinks, setSavedOfficialLinks] = useState(false);
  const [position, setPosition] = useState<ReadingPosition | null>(null);
  /** My Library item for this Title: null when it isn't in my Library, undefined until known. */
  const [item, setItem] = useState<LibraryItem | null | undefined>(undefined);
  /** The Chapter List, asked for alongside the details rather than after them. */
  const [firstChapters, setFirstChapters] = useState<{ titleId: Title["id"]; answer: Promise<ChapterListAnswer> }>();
  const firstChapterList = firstChapters?.titleId === titleId ? firstChapters.answer : undefined;

  const fail = useCallback(
    (e: unknown, message: string) => {
      if (e instanceof UnauthorizedError) onLocked();
      return { kind: "failed" as const, message };
    },
    [onLocked],
  );

  useEffect(() => {
    let live = true;
    // With no languages given, the server answers in my languages: the same Chapter List the page shows first.
    const chapters = getChapterList(titleId, { sort: "oldest" });
    // Its failure is reported where it is shown; a page that never shows it has nothing to report.
    chapters.catch(() => {});
    setFirstChapters({ titleId, answer: chapters });
    getTitle(titleId).then(
      (value) => live && setTitle({ kind: "ready", value }),
      (e) => {
        if (live && isOffline(e)) onOffline();
        else if (live) setTitle(fail(e, "This Title couldn't be loaded."));
      },
    );
    getReadingPosition(titleId).then(
      (value) => live && setPosition(value),
      (e) => fail(e, ""),
    );
    getLibraryItem(titleId).then(
      (value) => live && setItem(value),
      (e) => fail(e, ""),
    );
    getPreferences().then(
      (prefs) => {
        if (!live) return;
        setShowOfficialLinks(prefs.showOfficialLinks);
        setSavedOfficialLinks(prefs.showOfficialLinks);
        setLanguages(prefs.languages);
      },
      (e) => {
        fail(e, "");
        if (live) setLanguages([]);
      },
    );
    return () => {
      live = false;
    };
  }, [titleId, fail, onOffline]);

  async function changeLanguages(next: string[]) {
    setLanguages(next);
    try {
      await setPreferences({ languages: next });
    } catch (e) {
      fail(e, "");
    }
  }

  async function changeShowOfficialLinks(next: boolean) {
    setShowOfficialLinks(next);
    try {
      setSavedOfficialLinks((await setPreferences({ showOfficialLinks: next })).showOfficialLinks);
    } catch (e) {
      setShowOfficialLinks(!next);
      fail(e, "");
    }
  }

  const library = (
    <>
      {item && (
        <StatusSelect
          status={item.status}
          onChange={(status) => {
            setItem({ ...item, status });
            saveToLibrary(titleId, status).then(setItem, (e) => fail(e, ""));
          }}
        />
      )}
      <LibraryToggle titleId={titleId} inLibrary={item === undefined ? undefined : item !== null} onChange={setItem} onFail={(e) => fail(e, "")} />
    </>
  );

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
      {title.kind === "ready" && isTextMedia(title.value.mediaType) ? (
        languages && (
          <BookTitlePage
            key={titleId}
            titleId={titleId}
            title={title.value}
            languages={languages}
            onLanguagesChange={changeLanguages}
            position={position}
            firstChapterList={firstChapterList}
            library={library}
            onFail={(e) => fail(e, "")}
          />
        )
      ) : (
        <>
          {title.kind === "ready" && <TitleHeader title={title.value} />}
          {title.kind === "ready" && (
            <div className="library-actions" role="group" aria-label="Library">
              {library}
            </div>
          )}
          {title.kind === "ready" && position && <ContinueReading titleId={titleId} position={position} />}
          {title.kind === "ready" && languages && (
            <ChapterListSection
              key={titleId}
              titleId={titleId}
              title={title.value}
              languages={languages}
              onLanguagesChange={changeLanguages}
              showOfficialLinks={showOfficialLinks}
              listedOfficialLinks={savedOfficialLinks}
              onShowOfficialLinksChange={changeShowOfficialLinks}
              firstChapterList={firstChapterList}
              onFail={(e) => fail(e, "")}
            />
          )}
        </>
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
            {/* A Source with two Listings of the Title (two editions) is named once. */}
            <dd>{[...new Set(title.sources.map(({ source }) => source.name))].join(", ")}</dd>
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
  showOfficialLinks,
  listedOfficialLinks,
  onShowOfficialLinksChange,
  firstChapterList,
  onFail,
}: {
  titleId: Title["id"];
  title: TitleDetails;
  languages: string[];
  onLanguagesChange: (languages: string[]) => void;
  /** External Releases (read only on an official platform) are listed only when this is on (ADR 0007). */
  showOfficialLinks: boolean;
  /** The saved setting: the Chapter List is asked for again when it changes. */
  listedOfficialLinks: boolean;
  onShowOfficialLinksChange: (show: boolean) => void;
  /** The Chapter List as first shown, already asked for. */
  firstChapterList?: Promise<ChapterListAnswer>;
  onFail: (e: unknown) => void;
}) {
  const [sort, setSort] = useState<ChapterSort>("oldest");
  const [groupId, setGroupId] = useState("");
  const { list, refreshFailed, offered, reload } = useChapterList(
    titleId,
    { languages, groupId, sort, showOfficialLinks: listedOfficialLinks, first: firstChapterList },
    onFail,
  );

  async function choose(release: Release) {
    if (!release.scanlationGroup) return;
    try {
      await setPreferredGroup(titleId, release.scanlationGroup.id);
      reload();
    } catch (e) {
      onFail(e);
    }
  }

  const addLanguage = (language: string) => onLanguagesChange([...languages, language]);
  const answer = list.kind === "ready" ? list.value : undefined;
  const sources = new Map((answer?.sources ?? []).map((s) => [s.id, s]));
  const downloads = useDownloads();
  const snapshot = answer && downloadSnapshot(titleId, title, answer, sort);

  return (
    <section className="chapters" aria-labelledby="chapters-heading">
      <h3 id="chapters-heading">Chapters</h3>
      <div className="chapter-controls">
        <LanguageFilter available={offered.languages} chosen={languages} onChange={onLanguagesChange} />
        <label>
          Scanlation Group{" "}
          <select aria-label="Scanlation Group" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">All groups</option>
            {offered.groups.map((g) => (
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
        <label>
          <input
            type="checkbox"
            checked={showOfficialLinks}
            onChange={(e) => onShowOfficialLinksChange(e.target.checked)}
          />{" "}
          Show official links
        </label>
      </div>

      {list.kind === "loading" && <p className="status">Loading Chapters…</p>}
      {refreshFailed && list.kind === "ready" && (
        <p role="alert" className="error">
          The Chapter List couldn't be updated just now, so it shows what loaded before. Try again in a moment.
        </p>
      )}
      {list.kind === "failed" && (
        <p role="alert" className="error">
          {list.message}
        </p>
      )}
      {answer && <UnavailableSources sources={answer.unavailableSources} what="Chapters" />}
      {answer && !answer.chapters.some((c) => c.kind === "chapter") && (
        <NothingReadable languages={languages} byLanguage={answer.chaptersByLanguage} onAddLanguage={addLanguage} />
      )}
      {/* Nothing to download while no Chapter is readable in my languages. */}
      {answer && answer.chapters.some((c) => c.kind === "chapter") && <TitleDownloads snapshot={snapshot} />}
      {answer && answer.chapters.length > 0 && (
        <ul className="chapter-list" aria-label="Chapter List">
          {answer.chapters.map((chapter, i) => {
            const volume = volumeOf(chapter);
            const previous = i > 0 ? volumeOf(answer.chapters[i - 1]!) : undefined;
            const key = entryKey(chapter);
            return [
              volume !== undefined && volume !== previous && (
                <li key={`volume-${volume}-${i}`} role="presentation" className="volume">
                  <h4>Volume {volume}</h4>
                  <VolumeDownload volume={volume} snapshot={snapshot} />
                </li>
              ),
              chapter.kind === "gap" ? (
                <GapRow key={key} gap={chapter} />
              ) : chapter.kind === "other-language" ? (
                <OtherLanguageRow key={key} entry={chapter} onAddLanguage={addLanguage} />
              ) : isExternal(chapter.chosen) ? (
                <OfficialOnlyRow key={key} row={chapter} sources={sources} />
              ) : (
                <ChapterRow
                  key={key}
                  titleId={titleId}
                  row={chapter}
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

function volumeOf(chapter: ChapterList[number]): number | undefined {
  return chapter.kind === "gap" ? chapter.volume : chapter.chapter.volume;
}

function entryKey(entry: ChapterList[number]): string {
  if (entry.kind === "gap") return `gap-${entry.number}`;
  if (entry.kind === "other-language") return `other-${entry.chapter.number ?? entry.chapter.title}`;
  return `row-${entry.chosen.sourceId}-${entry.chosen.id}`;
}

function GapRow({ gap }: { gap: Gap }) {
  return (
    <li className="chapter-row gap">
      <div className="chapter-main">
        <span className="chapter-name">Chapter {gap.number}</span>
        <span className="credit">No Source has this Chapter</span>
      </div>
    </li>
  );
}

/**
 * A Chapter with Releases only in languages other than mine: like a Gap, since it
 * can't be read or downloaded in my languages, with its languages one click from mine.
 */
function OtherLanguageRow({ entry, onAddLanguage }: { entry: OtherLanguageChapter; onAddLanguage: (language: string) => void }) {
  return (
    <li className="chapter-row gap other-language">
      <div className="chapter-main">
        <span className="chapter-name">{chapterName(entry)}</span>
        <OnlyInLanguages entry={entry} className="credit" onAddLanguage={onAddLanguage} />
      </div>
    </li>
  );
}

/**
 * A Chapter read only on an official platform, shown only while official links
 * are on: like a Gap, since it can't be read or downloaded here, with a link out.
 */
function OfficialOnlyRow({ row, sources }: { row: ChapterListRow; sources: Map<string, Source> }) {
  const { external } = row.chosen;
  return (
    <li className="chapter-row gap official-only">
      <div className="chapter-main">
        <span className="chapter-name">{chapterName(row)}</span>
        {external && (
          <ExternalLinkOut external={external} className="quiet">
            Only on {external.platform}
            <span aria-hidden="true"> ↗</span>
          </ExternalLinkOut>
        )}
        <Credit release={row.chosen} sources={sources} />
      </div>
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
        <ReleaseLink className="chapter-name" titleId={titleId} release={row.chosen}>
          {name}
        </ReleaseLink>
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
              {release.external && (
                <ExternalLinkOut external={release.external} className="quiet">
                  <ExternalMark external={release.external} />
                </ExternalLinkOut>
              )}
              {release.scanlationGroup && !release.external && (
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
