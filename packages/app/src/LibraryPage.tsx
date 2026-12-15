// The Library: the Titles I keep, by Reading Status, and a "Continue reading" view of the ones I'm Reading.
import {
  MEDIA_TYPES,
  READING_STATUSES,
  type LibraryEntry,
  type MediaType,
  type ReadingPosition,
  type ReadingStatus,
  type Title,
} from "@global-reader/domain";
import { useEffect, useState } from "react";
import { getLibrary, removeFromLibrary, saveToLibrary, UnauthorizedError, type LibraryFilter } from "./api";
import { downloadedTitleIds } from "./downloads/downloads";
import { followLink, readerHref, titleHref } from "./router";

type Load<T> = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; value: T };

export function LibraryPage({ onLocked }: { onLocked: () => void }) {
  const [filter, setFilter] = useState<LibraryFilter>({});
  /** Only Titles with Chapters downloaded to this device: downloads live here, not on the server. */
  const [downloadedOnly, setDownloadedOnly] = useState(false);
  const [entries, setEntries] = useState<Load<LibraryEntry[]>>({ kind: "loading" });
  const [reading, setReading] = useState<LibraryEntry[]>([]);
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);

  const fail = (e: unknown) => {
    if (e instanceof UnauthorizedError) onLocked();
  };

  useEffect(() => {
    let live = true;
    Promise.all([getLibrary(filter), downloadedOnly ? downloadedTitleIds() : undefined]).then(
      ([value, downloaded]) =>
        live && setEntries({ kind: "ready", value: downloaded ? value.filter((e) => downloaded.has(e.titleId)) : value }),
      (e) => {
        fail(e);
        if (live) setEntries({ kind: "failed", message: "The Library couldn't be loaded." });
      },
    );
    getLibrary({ status: "Reading" }).then((value) => live && setReading(value), fail);
    return () => {
      live = false;
    };
  }, [filter, downloadedOnly, version]);

  async function changeStatus(titleId: Title["id"], status: ReadingStatus) {
    try {
      await saveToLibrary(titleId, status);
    } catch (e) {
      fail(e);
    }
    reload();
  }

  async function remove(titleId: Title["id"]) {
    try {
      await removeFromLibrary(titleId);
    } catch (e) {
      fail(e);
    }
    reload();
  }

  return (
    <section className="library-page">
      <h2 className="title-page-name">Library</h2>
      {reading.length > 0 && (
        <section aria-labelledby="continue-heading">
          <h3 id="continue-heading">Continue reading</h3>
          <ul className="library-list" aria-label="Continue reading">
            {reading.map((entry) => (
              <li key={entry.titleId} className="library-entry">
                <Cover entry={entry} />
                <div>
                  <h4 className="title-name">
                    <a href={titleHref(entry.titleId)} onClick={followLink}>
                      {entry.title.title}
                    </a>
                  </h4>
                  {entry.position ? (
                    <a
                      className="button"
                      href={readerHref(entry.titleId, { sourceId: entry.position.sourceId, id: entry.position.releaseId })}
                      onClick={followLink}
                    >
                      Continue: {positionLabel(entry.position)}
                    </a>
                  ) : (
                    <p className="meta">Not started yet</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <fieldset className="library-filter">
        <legend>Filter</legend>
        <select
          aria-label="Media Type"
          value={filter.mediaType ?? ""}
          onChange={(e) => setFilter({ ...filter, mediaType: (e.target.value as MediaType) || undefined })}
        >
          <option value="">All types</option>
          {MEDIA_TYPES.map((type) => (
            <option key={type}>{type}</option>
          ))}
        </select>
        <select
          aria-label="Reading Status"
          value={filter.status ?? ""}
          onChange={(e) => setFilter({ ...filter, status: (e.target.value as ReadingStatus) || undefined })}
        >
          <option value="">Any status</option>
          {READING_STATUSES.map((status) => (
            <option key={status}>{status}</option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={downloadedOnly} onChange={(e) => setDownloadedOnly(e.target.checked)} />
          Downloaded
        </label>
      </fieldset>

      {entries.kind === "loading" && <p className="status">Loading…</p>}
      {entries.kind === "failed" && (
        <p role="alert" className="error">
          {entries.message}
        </p>
      )}
      {entries.kind === "ready" &&
        (entries.value.length === 0 ? (
          <p className="status">Nothing here yet. Add Titles from search or their Title page.</p>
        ) : (
          <ul className="library-list" aria-label="Library">
            {entries.value.map((entry) => (
              <li key={entry.titleId} className="library-entry">
                <Cover entry={entry} />
                <div>
                  <h4 className="title-name">
                    <a href={titleHref(entry.titleId)} onClick={followLink}>
                      {entry.title.title}
                    </a>
                  </h4>
                  <p className="meta">
                    <span className="media-type">{entry.title.mediaType}</span>
                    {entry.title.authors.length > 0 && <span> · {entry.title.authors.join(", ")}</span>}
                  </p>
                  <div className="library-actions">
                    <StatusSelect status={entry.status} onChange={(s) => changeStatus(entry.titleId, s)} />
                    <button type="button" className="quiet" onClick={() => remove(entry.titleId)}>
                      Remove from Library
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

function Cover({ entry }: { entry: LibraryEntry }) {
  return entry.title.coverUrl ? (
    <img className="cover" src={entry.title.coverUrl} alt={`Cover of ${entry.title.title}`} loading="lazy" />
  ) : (
    <div className="cover cover-missing" aria-hidden="true" />
  );
}

export function StatusSelect({ status, onChange }: { status: ReadingStatus; onChange: (status: ReadingStatus) => void }) {
  return (
    <select aria-label="Reading Status" value={status} onChange={(e) => onChange(e.target.value as ReadingStatus)}>
      {READING_STATUSES.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  );
}

/** "Chapter 3, page 5": where a Reading Position is, for the current layout. */
export function positionLabel(position: ReadingPosition): string {
  const { number, title } = position.chapter;
  const chapter = number === undefined ? (title ?? "Extra") : `Chapter ${number}`;
  return position.location.kind === "page" ? `${chapter}, page ${position.location.index + 1}` : chapter;
}

/** Adds a Title to my Library or takes it out. `inLibrary` undefined means still finding out. */
export function LibraryToggle({
  titleId,
  inLibrary,
  onChange,
  onFail,
}: {
  titleId: Title["id"];
  inLibrary: boolean | undefined;
  onChange: (entry: LibraryEntry | null) => void;
  onFail: (e: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    try {
      if (inLibrary) {
        await removeFromLibrary(titleId);
        onChange(null);
      } else {
        onChange(await saveToLibrary(titleId));
      }
    } catch (e) {
      onFail(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="quiet" disabled={busy || inLibrary === undefined} onClick={toggle}>
      {inLibrary ? "Remove from Library" : "Add to Library"}
    </button>
  );
}
