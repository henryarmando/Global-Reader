// The Downloads page: every Chapter downloaded to this device, by Title, with
// progress and a way to remove each; and the auto-download setting.
import { AUTO_DOWNLOAD_MAX, type Title } from "@global-reader/domain";
import { useEffect, useState } from "react";
import { getPreferences, setPreferences, UnauthorizedError } from "../api";
import { followLink, readerHref, titleHref } from "../router";
import { Credit } from "../TitlePage";
import { downloadProgress, shortChapterName } from "./DownloadControls";
import { removeDownload, useDownloads, type DownloadRecord } from "./downloads";

export function DownloadsPage({ onLocked }: { onLocked: () => void }) {
  const downloads = useDownloads();
  const byTitle = new Map<Title["id"], DownloadRecord[]>();
  for (const record of [...downloads.values()].sort(inReadingOrder)) {
    byTitle.set(record.titleId, [...(byTitle.get(record.titleId) ?? []), record]);
  }
  return (
    <section className="downloads-page">
      <h2 className="title-page-name">Downloads</h2>
      <AutoDownloadSetting onLocked={onLocked} />
      {byTitle.size === 0 && (
        <p className="status">Nothing downloaded yet. Download Chapters from a Title's Chapter List.</p>
      )}
      {[...byTitle].map(([titleId, records]) => (
        <section key={titleId} aria-labelledby={`downloads-${titleId}`}>
          <h3 id={`downloads-${titleId}`} className="title-name">
            <a href={titleHref(titleId)} onClick={followLink}>
              {records[0]!.title.title}
            </a>
          </h3>
          <ul className="chapter-list" aria-label={`Downloads of ${records[0]!.title.title}`}>
            {records.map((record) => (
              <DownloadRow key={record.key} record={record} />
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

function inReadingOrder(a: DownloadRecord, b: DownloadRecord): number {
  const n = (r: DownloadRecord) => r.row.chapter.number ?? Number.POSITIVE_INFINITY;
  return a.title.title.localeCompare(b.title.title) || n(a) - n(b) || a.addedAt.localeCompare(b.addedAt);
}

function DownloadRow({ record }: { record: DownloadRecord }) {
  const name = shortChapterName(record.row);
  const sources = new Map(record.sources.map((s) => [s.id, s]));
  return (
    <li className="chapter-row">
      <div className="chapter-main">
        {record.state === "done" ? (
          <a className="chapter-name" href={readerHref(record.titleId, record.row.chosen)} onClick={followLink}>
            {name}
          </a>
        ) : (
          <span className="chapter-name">{name}</span>
        )}
        <Credit release={record.row.chosen} sources={sources} />
        <span className="download-state">
          {record.state === "downloading" && record.fileCount > 0 && (
            <progress max={record.fileCount} value={record.filesDone} aria-label={`Downloading ${name}`} />
          )}{" "}
          {downloadProgress(record)}
        </span>
        <button
          type="button"
          className="quiet"
          aria-label={`Remove download of ${name}`}
          onClick={() => void removeDownload(record.key)}
        >
          Remove
        </button>
      </div>
    </li>
  );
}

const AUTO_DOWNLOAD_CHOICES = [0, 1, 2, 3, 5, AUTO_DOWNLOAD_MAX];

/** How many Chapters after the one I'm reading are downloaded by themselves; off by default. */
function AutoDownloadSetting({ onLocked }: { onLocked: () => void }) {
  const [ahead, setAhead] = useState<number | undefined>(undefined);
  const fail = (e: unknown) => {
    if (e instanceof UnauthorizedError) onLocked();
  };
  useEffect(() => {
    getPreferences().then((p) => setAhead(p.autoDownloadNext), fail);
  }, []);
  const choices = ahead === undefined || AUTO_DOWNLOAD_CHOICES.includes(ahead) ? AUTO_DOWNLOAD_CHOICES : [...AUTO_DOWNLOAD_CHOICES, ahead].sort((a, b) => a - b);
  return (
    <p className="auto-download">
      <label>
        Auto-download next Chapters{" "}
        <select
          value={ahead ?? 0}
          disabled={ahead === undefined}
          onChange={(e) => {
            const next = Number(e.target.value);
            setAhead(next);
            setPreferences({ autoDownloadNext: next }).then((p) => setAhead(p.autoDownloadNext), fail);
          }}
        >
          {choices.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? "Off" : `Next ${n}`}
            </option>
          ))}
        </select>
      </label>
    </p>
  );
}
