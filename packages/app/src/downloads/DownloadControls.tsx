// Download controls for the Title page: per Chapter, per Volume, a range, and
// everything I haven't read. Each always takes the Release its row shows.
import { isExternal, type ChapterListRow } from "@global-reader/domain";
import { useState } from "react";
import { shortChapterName } from "../chapter-display";
import { downloadChapters, downloadKey, removeDownload, type DownloadRecord, type TitleSnapshot } from "./downloads";


/** The rows of the Chapter List as shown that can be downloaded: never one only on an official platform. */
function downloadable(snapshot: TitleSnapshot | undefined): ChapterListRow[] {
  return (snapshot?.rows ?? []).filter((r) => !isExternal(r.chosen));
}

/** How a download of the Chapter `name` is going, with a progress bar while it runs. */
export function DownloadState({ record, name }: { record: DownloadRecord; name: string }) {
  return (
    <span className="download-state">
      {record.state === "downloading" && record.fileCount > 0 && (
        <progress max={record.fileCount} value={record.filesDone} aria-label={`Downloading ${name}`} />
      )}{" "}
      {downloadProgress(record)}
    </span>
  );
}

/** How far a download has got, in words. */
function downloadProgress(record: DownloadRecord): string {
  switch (record.state) {
    case "waiting":
      return "Waiting to download";
    case "downloading":
      return record.fileCount ? `Downloading ${record.filesDone} of ${record.fileCount}` : "Downloading";
    case "done":
      return "Downloaded";
    case "failed":
      return `Download failed: ${record.error ?? "unknown reason"}`;
  }
}

/** One Chapter row's download button, or its progress and a way to remove it. */
export function ChapterDownload({
  row,
  name = shortChapterName(row.chapter),
  snapshot,
  downloads,
}: {
  row: ChapterListRow;
  /** What the buttons call it: the Chapter's short name unless given, e.g. "this book". */
  name?: string;
  snapshot?: TitleSnapshot;
  downloads: Map<string, DownloadRecord>;
}) {
  const { chosen } = row;
  if (isExternal(chosen)) {
    return (
      <button
        type="button"
        className="quiet"
        aria-label={`Download ${name}`}
        title={`Read on ${chosen.external.platform} only, so it can't be downloaded`}
        disabled
      >
        Download
      </button>
    );
  }
  const record = downloads.get(downloadKey(chosen));
  if (!record || record.state === "failed") {
    return (
      <>
        {record && (
          <span className="download-state" role="status">
            {downloadProgress(record)}
          </span>
        )}
        <button
          type="button"
          className="quiet"
          aria-label={`Download ${name}`}
          disabled={!snapshot}
          onClick={() => snapshot && void downloadChapters(snapshot, [row])}
        >
          Download
        </button>
      </>
    );
  }
  return (
    <>
      <DownloadState record={record} name={name} />
      <button type="button" className="quiet" aria-label={`Remove download of ${name}`} onClick={() => void removeDownload(record.key)}>
        Remove download
      </button>
    </>
  );
}

/** Downloads a Volume's rows. */
export function VolumeDownload({ volume, snapshot }: { volume: number; snapshot?: TitleSnapshot }) {
  const inVolume = downloadable(snapshot).filter((r) => r.chapter.volume === volume);
  // A Volume of Chapters only in other languages, only on official platforms, or Gaps has nothing to download.
  if (snapshot && inVolume.length === 0) return null;
  return (
    <button
      type="button"
      className="quiet"
      disabled={!snapshot}
      onClick={() => snapshot && void downloadChapters(snapshot, inVolume)}
    >
      Download Volume {volume}
    </button>
  );
}

/** Downloads every unread Chapter, or a range of Chapters; nothing to show when no Chapter can be downloaded. */
export function TitleDownloads({ snapshot }: { snapshot?: TitleSnapshot }) {
  const rows = downloadable(snapshot);
  const numbers = [...new Set(rows.flatMap((r) => (r.chapter.number === undefined ? [] : [r.chapter.number])))];
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  if (snapshot && rows.length === 0) return null;
  const first = from || String(numbers[0] ?? "");
  const last = to || String(numbers.at(-1) ?? "");
  function downloadRange() {
    if (!snapshot) return;
    const [low, high] = [Number(first), Number(last)].sort((a, b) => a - b);
    const inRange = rows.filter((r) => r.chapter.number !== undefined && r.chapter.number >= low! && r.chapter.number <= high!);
    void downloadChapters(snapshot, inRange);
  }
  return (
    <div className="title-downloads" role="group" aria-label="Downloads">
      <button
        type="button"
        className="quiet"
        disabled={!snapshot}
        onClick={() => snapshot && void downloadChapters(snapshot, rows.filter((r) => !r.read))}
      >
        Download unread
      </button>
      <span className="range">
        <label>
          From{" "}
          <select aria-label="From Chapter" value={first} onChange={(e) => setFrom(e.target.value)}>
            {numbers.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>{" "}
        <label>
          to{" "}
          <select aria-label="To Chapter" value={last} onChange={(e) => setTo(e.target.value)}>
            {numbers.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>{" "}
        <button type="button" className="quiet" disabled={!snapshot || numbers.length === 0} onClick={downloadRange}>
          Download range
        </button>
      </span>
    </div>
  );
}
