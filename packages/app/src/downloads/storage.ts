// Where downloads are kept: this browser's IndexedDB. One record per downloaded
// Release (what it is and how far it got) and its files' bytes stored separately,
// so updating progress never rewrites the bytes.
import type { ChapterListRow, Release, ReleaseContent, Source, Title, TitleDetails } from "@global-reader/domain";

export type DownloadState = "waiting" | "downloading" | "done" | "failed";

export interface DownloadRecord {
  /** One per Release: `sourceId/releaseId`. */
  key: string;
  titleId: Title["id"];
  /** The Title as it was when downloaded, so it can be shown offline. */
  title: TitleDetails;
  /** The Chapter List row the Release was chosen in, and the row after it (to carry on offline). */
  row: ChapterListRow;
  next?: ChapterListRow;
  sources: Source[];
  state: DownloadState;
  /** Files stored so far, out of `fileCount` (0 until the content is known). */
  filesDone: number;
  fileCount: number;
  /** The Release's content as the server gave it; file URLs are swapped for stored bytes when read. */
  content?: ReleaseContent;
  error?: string;
  addedAt: string;
}

const DB_NAME = "global-reader-downloads";
const RECORDS = "chapters";
const FILES = "files";

export function downloadKey(release: Pick<Release, "sourceId" | "id">): string {
  return `${release.sourceId}/${release.id}`;
}

let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(RECORDS, { keyPath: "key" });
      request.result.createObjectStore(FILES);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await database();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const request = work(tx);
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const fileKey = (key: string, index: number) => `${key}#${index}`;

export async function allRecords(): Promise<DownloadRecord[]> {
  return (await run<DownloadRecord[]>([RECORDS], "readonly", (tx) => tx.objectStore(RECORDS).getAll())) ?? [];
}

export async function getRecord(key: string): Promise<DownloadRecord | undefined> {
  return run<DownloadRecord>([RECORDS], "readonly", (tx) => tx.objectStore(RECORDS).get(key));
}

export async function putRecord(record: DownloadRecord): Promise<void> {
  await run([RECORDS], "readwrite", (tx) => {
    tx.objectStore(RECORDS).put(record);
  });
}

export async function putFile(key: string, index: number, file: Blob): Promise<void> {
  await run([FILES], "readwrite", (tx) => {
    tx.objectStore(FILES).put(file, fileKey(key, index));
  });
}

export async function getFiles(key: string, count: number): Promise<(Blob | undefined)[]> {
  const files: (Blob | undefined)[] = [];
  await run([FILES], "readonly", (tx) => {
    const store = tx.objectStore(FILES);
    for (let i = 0; i < count; i++) {
      const request = store.get(fileKey(key, i));
      request.onsuccess = () => (files[i] = request.result as Blob | undefined);
    }
  });
  return files;
}

/** Forgets a download and its files. */
export async function deleteDownload(key: string): Promise<void> {
  await run([RECORDS, FILES], "readwrite", (tx) => {
    tx.objectStore(RECORDS).delete(key);
    // Every file key of this download sorts between `key#` and `key#￿`.
    tx.objectStore(FILES).delete(IDBKeyRange.bound(`${key}#`, `${key}#￿`));
  });
}
