// Downloads for offline reading: a queue that fetches one Release at a time
// into this browser's storage (storage.ts), progress the pages can watch, and
// reading a downloaded Release back with its files served from storage.
import type { ChapterListRow, ReleaseContent, Source, Title, TitleDetails, ReleaseRef } from "@global-reader/domain";
import { contentFiles, isExternal, withFileUrls } from "@global-reader/domain";
import { useEffect, useState } from "react";
import { currentTitleIds, getPreferences, getReleaseContent } from "../api";
import { keepPdfReaderData } from "../pdf/reader-data";
import {
  allRecords,
  deleteDownload,
  downloadKey,
  getFiles,
  getRecord,
  putFile,
  putRecord,
  type DownloadRecord,
} from "./storage";

export { downloadKey, type DownloadRecord, type DownloadState } from "./storage";

/** What a page knows about a Title when it asks for downloads. */
export interface TitleSnapshot {
  titleId: Title["id"];
  title: TitleDetails;
  /** The Chapter List rows as shown, in reading order (oldest first). */
  rows: ChapterListRow[];
  sources: Source[];
}

// ---- Watching downloads ----

let records = new Map<string, DownloadRecord>();
let loaded: Promise<void> | undefined;
const listeners = new Set<() => void>();

function changed(record: DownloadRecord | { key: string; removed: true }) {
  records = new Map(records);
  if ("removed" in record) records.delete(record.key);
  else records.set(record.key, record);
  for (const listener of listeners) listener();
}

function loadRecords(): Promise<void> {
  loaded ??= allRecords().then(
    async (all) => {
      // Downloads interrupted by closing the app start again from the top.
      const interrupted = all.filter((r) => r.state === "waiting" || r.state === "downloading");
      records = new Map(all.map((r) => [r.key, r]));
      for (const listener of listeners) listener();
      for (const record of interrupted) enqueue(record.key);
      await followTitleJoins();
    },
    () => undefined,
  );
  return loaded;
}

/**
 * Downloads keep the Title id they were made under. When that Title has since joined
 * another (ADR 0005), they are moved to the id it has now, so everything keyed by
 * Title id finds them. Needs the server; with no connection they stay as they are.
 */
async function followTitleJoins(): Promise<void> {
  let now: Map<Title["id"], Title["id"]>;
  try {
    now = await currentTitleIds([...new Set([...records.values()].map((r) => r.titleId))]);
  } catch {
    return;
  }
  for (const record of records.values()) {
    const titleId = now.get(record.titleId);
    if (!titleId || titleId === record.titleId || !wanted(record.key)) continue;
    const moved = { ...record, titleId };
    await putRecord(moved);
    changed(moved);
  }
}

/** Every download in this browser, kept up to date as downloads progress. */
export function useDownloads(): Map<string, DownloadRecord> {
  const [current, setCurrent] = useState(records);
  useEffect(() => {
    const update = () => setCurrent(records);
    listeners.add(update);
    void loadRecords().then(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  return current;
}

/**
 * Keeps pdf.js's data files when this browser has a downloaded PDF Chapter, so it opens
 * with no connection even if it was downloaded before the app kept them, or the data was
 * dropped since. Run once as the app starts; fetches only files not kept yet, and does
 * nothing (quietly) with no connection.
 */
export async function keepPdfReaderDataForDownloads(): Promise<void> {
  await loadRecords();
  const pdf = [...records.values()].some((r) => r.state === "done" && r.content?.kind === "text" && r.content.format === "pdf");
  if (pdf) await keepPdfReaderData().catch(() => undefined);
}

/** The Titles with at least one finished download. */
export async function downloadedTitleIds(): Promise<Set<Title["id"]>> {
  await loadRecords();
  return new Set([...records.values()].filter((r) => r.state === "done").map((r) => r.titleId));
}

// ---- Downloading ----

const queue: string[] = [];
/** Downloads being removed: their progress must not be saved again. */
const removing = new Set<string>();
const wanted = (key: string) => records.has(key) && !removing.has(key);
let running = false;

/**
 * Downloads the given rows' chosen Releases (the ones the Chapter List shows),
 * skipping any already downloaded or on their way, and External Releases.
 */
export async function downloadChapters(snapshot: TitleSnapshot, chosen: ChapterListRow[]): Promise<void> {
  await loadRecords();
  // An External Release is read only on its official platform: there is nothing to download.
  for (const row of chosen.filter((r) => !isExternal(r.chosen))) {
    const key = downloadKey(row.chosen);
    const existing = records.get(key);
    if ((existing && existing.state !== "failed") || removing.has(key)) continue;
    const at = snapshot.rows.findIndex((r) => downloadKey(r.chosen) === key);
    const record: DownloadRecord = {
      key,
      titleId: snapshot.titleId,
      title: snapshot.title,
      row,
      next: at >= 0 ? snapshot.rows[at + 1] : undefined,
      sources: snapshot.sources,
      state: "waiting",
      filesDone: 0,
      fileCount: 0,
      addedAt: new Date().toISOString(),
    };
    changed(record); // First, so a second request for the same Release is skipped.
    await putRecord(record);
    enqueue(key);
  }
}

function enqueue(key: string) {
  if (!queue.includes(key)) queue.push(key);
  if (!running) void work();
}

async function work() {
  running = true;
  try {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      const record = await getRecord(key);
      if (!record) continue; // Removed while waiting.
      await fetchRelease(record);
    }
  } finally {
    running = false;
  }
}

/** Saves progress unless the download was removed meanwhile. */
async function update(next: DownloadRecord): Promise<boolean> {
  if (!wanted(next.key)) return false;
  // The Title id may have moved on (followTitleJoins) while this download was under way.
  const record = { ...next, titleId: records.get(next.key)?.titleId ?? next.titleId };
  await putRecord(record);
  changed(record);
  return true;
}

async function fetchRelease(start: DownloadRecord) {
  let record: DownloadRecord = { ...start, state: "downloading", filesDone: 0, error: undefined };
  try {
    if (!(await update(record))) return;
    const content = await getReleaseContent(record.row.chosen.sourceId, record.row.chosen.id);
    const urls = contentFiles(content);
    record = { ...record, content, fileCount: urls.length };
    if (!(await update(record))) return;
    for (const [index, url] of urls.entries()) {
      const res = await fetch(url);
      if (!res.ok) {
        const reason = ((await res.json().catch(() => ({}))) as { error?: string }).error;
        throw new Error(reason ?? `The server answered ${res.status}.`);
      }
      const file = await res.blob();
      if (!wanted(record.key)) return;
      await putFile(record.key, index, file);
      record = { ...record, filesDone: index + 1 };
      if (!(await update(record))) return;
    }
    // A PDF may need any of pdf.js's data files, which the app's offline install leaves out.
    if (content.kind === "text" && content.format === "pdf") await keepPdfReaderData();
    record = { ...record, state: "done" };
    if (!(await update(record))) await deleteDownload(record.key);
  } catch (e) {
    await update({ ...record, state: "failed", error: e instanceof Error ? e.message : "The download failed." });
  }
}

/** Removes a download, stopping it if it is still on its way. */
export async function removeDownload(key: string): Promise<void> {
  const index = queue.indexOf(key);
  if (index >= 0) queue.splice(index, 1);
  removing.add(key);
  try {
    await deleteDownload(key);
    changed({ key, removed: true });
  } finally {
    removing.delete(key);
  }
}

/** With auto-download on, fetches the next few Chapters after the one I'm reading. */
export async function autoDownloadAfter(snapshot: TitleSnapshot, reading: ChapterListRow): Promise<void> {
  if (!navigator.onLine) return;
  let ahead: number;
  try {
    ahead = (await getPreferences()).autoDownloadNext;
  } catch {
    return;
  }
  const at = snapshot.rows.findIndex((r) => r === reading);
  if (ahead <= 0 || at < 0) return;
  await downloadChapters(snapshot, snapshot.rows.slice(at + 1, at + 1 + ahead));
}

// ---- Reading ----

export interface OpenedDownload {
  record: DownloadRecord;
  /** The content, with every file URL pointing at the stored bytes. */
  content: ReleaseContent;
  /** Lets go of the stored files once the reader closes. */
  close: () => void;
}

/** A finished download of this Release, ready to read with no connection; undefined if there is none. */
export async function openDownload(release: ReleaseRef): Promise<OpenedDownload | undefined> {
  let record: DownloadRecord | undefined;
  try {
    record = await getRecord(downloadKey(release));
  } catch {
    return undefined; // Storage unavailable: read from the server.
  }
  if (!record || record.state !== "done" || !record.content) return undefined;
  const files = await getFiles(record.key, record.fileCount);
  if (files.some((f) => !f)) return undefined;
  const urls = files.map((f) => URL.createObjectURL(f!));
  const content = withFileUrls(record.content, (i) => urls[i]!);
  return { record, content, close: () => urls.forEach((url) => URL.revokeObjectURL(url)) };
}
