// What the Library and a Title page show with no connection: only what this
// device's downloads kept, the Title as it was when downloaded and its downloaded Chapters.
import type { Title, TitleDetails } from "@global-reader/domain";
import { chapterName, Credit } from "../chapter-display";
import { followLink, readerHref, titleHref } from "../router";
import type { DownloadRecord } from "./downloads";

/** Says plainly that the server can't be reached, and what is shown instead. */
export function OfflineNotice({ children }: { children: string }) {
  return (
    <p role="status" className="status offline">
      You're offline. {children}
    </p>
  );
}

export interface DownloadedTitle {
  titleId: Title["id"];
  title: TitleDetails;
  /** Finished downloads, in reading order. */
  records: DownloadRecord[];
}

/** The Titles with finished downloads, by name, each with its downloads in reading order. */
export function downloadedTitles(downloads: Map<string, DownloadRecord>): DownloadedTitle[] {
  const byTitle = new Map<Title["id"], DownloadRecord[]>();
  for (const record of downloads.values()) {
    if (record.state !== "done") continue;
    byTitle.set(record.titleId, [...(byTitle.get(record.titleId) ?? []), record]);
  }
  return [...byTitle]
    .map(([titleId, records]) => {
      const sorted = records.sort(inReadingOrder);
      return { titleId, title: newest(sorted).title, records: sorted };
    })
    .sort((a, b) => a.title.title.localeCompare(b.title.title));
}

function newest(records: DownloadRecord[]): DownloadRecord {
  return records.reduce((a, b) => (b.addedAt > a.addedAt ? b : a));
}

export function inReadingOrder(a: DownloadRecord, b: DownloadRecord): number {
  const n = (r: DownloadRecord) => r.row.chapter.number ?? Number.POSITIVE_INFINITY;
  return n(a) - n(b) || a.addedAt.localeCompare(b.addedAt);
}

/** The Library with no connection: the Titles downloaded to this device. */
export function OfflineLibrary({ downloads }: { downloads: Map<string, DownloadRecord> }) {
  const titles = downloadedTitles(downloads);
  return (
    <>
      <OfflineNotice>Showing the Titles downloaded to this device; the rest of the Library needs the server.</OfflineNotice>
      {titles.length === 0 ? (
        <p className="status">Nothing is downloaded to this device.</p>
      ) : (
        <ul className="library-list" aria-label="Downloaded Titles">
          {titles.map(({ titleId, title, records }) => (
            <li key={titleId} className="library-item">
              {/* Covers come from the server, so none can be shown offline. */}
              <div className="cover cover-missing" aria-hidden="true" />
              <div>
                <h4 className="title-name">
                  <a href={titleHref(titleId)} onClick={followLink}>
                    {title.title}
                  </a>
                </h4>
                <p className="meta">
                  <span className="media-type">{title.mediaType}</span>
                  {title.authors.length > 0 && <span> · {title.authors.join(", ")}</span>}
                  <span>
                    {" "}
                    · {records.length} {records.length === 1 ? "Chapter" : "Chapters"} downloaded
                  </span>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A Title page's Chapter List with no connection: the Chapters downloaded to this device. */
export function OfflineChapterList({ titleId, records }: { titleId: Title["id"]; records: DownloadRecord[] }) {
  return (
    <section className="chapters" aria-labelledby="chapters-heading">
      <h3 id="chapters-heading">Downloaded Chapters</h3>
      <ul className="chapter-list" aria-label="Chapter List">
        {records.map((record) => (
          <li key={record.key} className="chapter-row">
            <div className="chapter-main">
              <a className="chapter-name" href={readerHref(titleId, record.row.chosen)} onClick={followLink}>
                {chapterName(record.row)}
              </a>
              <Credit release={record.row.chosen} sources={new Map(record.sources.map((s) => [s.id, s]))} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
