// The Library: the Titles I keep, by Reading Status, and a "Continue reading" view of the ones I'm Reading.
import {
  MEDIA_TYPES,
  READING_STATUSES,
  type LibraryItem,
  type MediaType,
  type ReadingStatus,
  type Title,
} from "@global-reader/domain";
import { useEffect, useState } from "react";
import { getLibrary, isOffline, removeFromLibrary, saveToLibrary, UnauthorizedError, type LibraryFilter } from "./api";
import { downloadedTitleIds, useDownloads } from "./downloads/downloads";
import { OfflineLibrary } from "./downloads/OfflineViews";
import { positionLabel, StatusSelect } from "./library-controls";
import { followLink, readerHref, titleHref } from "./router";

type Load<T> =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  /** The server can't be reached: only what downloads kept can be shown. */
  | { kind: "offline" }
  | { kind: "ready"; value: T };

export function LibraryPage({ onLocked }: { onLocked: () => void }) {
  const [filter, setFilter] = useState<LibraryFilter>({});
  /** Only Titles with Chapters downloaded to this device: downloads live here, not on the server. */
  const [downloadedOnly, setDownloadedOnly] = useState(false);
  const [items, setItems] = useState<Load<LibraryItem[]>>({ kind: "loading" });
  const [reading, setReading] = useState<LibraryItem[]>([]);
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);

  const fail = (e: unknown) => {
    if (e instanceof UnauthorizedError) onLocked();
  };

  useEffect(() => {
    let live = true;
    Promise.all([getLibrary(filter), downloadedOnly ? downloadedTitleIds() : undefined]).then(
      ([value, downloaded]) =>
        live && setItems({ kind: "ready", value: downloaded ? value.filter((e) => downloaded.has(e.titleId)) : value }),
      (e) => {
        fail(e);
        if (live) setItems(isOffline(e) ? { kind: "offline" } : { kind: "failed", message: "The Library couldn't be loaded." });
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

  const downloads = useDownloads();

  if (items.kind === "offline") {
    return (
      <section className="library-page">
        <h2 className="title-page-name">Library</h2>
        <OfflineLibrary downloads={downloads} />
      </section>
    );
  }

  return (
    <section className="library-page">
      <h2 className="title-page-name">Library</h2>
      {reading.length > 0 && (
        <section aria-labelledby="continue-heading">
          <h3 id="continue-heading">Continue reading</h3>
          <ul className="library-list" aria-label="Continue reading">
            {reading.map((item) => (
              <li key={item.titleId} className="library-item">
                <Cover item={item} />
                <div>
                  <h4 className="title-name">
                    <a href={titleHref(item.titleId)} onClick={followLink}>
                      {item.title.title}
                    </a>
                  </h4>
                  {item.position ? (
                    <a
                      className="button"
                      href={readerHref(item.titleId, { sourceId: item.position.sourceId, id: item.position.releaseId })}
                      onClick={followLink}
                    >
                      Continue: {positionLabel(item.position)}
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

      {items.kind === "loading" && <p className="status">Loading…</p>}
      {items.kind === "failed" && (
        <p role="alert" className="error">
          {items.message}
        </p>
      )}
      {items.kind === "ready" &&
        (items.value.length === 0 ? (
          <p className="status">Nothing here yet. Add Titles from search or their Title page.</p>
        ) : (
          <ul className="library-list" aria-label="Library">
            {items.value.map((item) => (
              <li key={item.titleId} className="library-item">
                <Cover item={item} />
                <div>
                  <h4 className="title-name">
                    <a href={titleHref(item.titleId)} onClick={followLink}>
                      {item.title.title}
                    </a>
                  </h4>
                  <p className="meta">
                    <span className="media-type">{item.title.mediaType}</span>
                    {item.title.authors.length > 0 && <span> · {item.title.authors.join(", ")}</span>}
                  </p>
                  <div className="library-actions">
                    <StatusSelect status={item.status} onChange={(s) => changeStatus(item.titleId, s)} />
                    <button type="button" className="quiet" onClick={() => remove(item.titleId)}>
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

function Cover({ item }: { item: LibraryItem }) {
  return item.title.coverUrl ? (
    <img className="cover" src={item.title.coverUrl} alt={`Cover of ${item.title.title}`} loading="lazy" />
  ) : (
    <div className="cover cover-missing" aria-hidden="true" />
  );
}
