// The reader page: loads one Release of a Chapter and hands it to the reader for
// its kind: the image reader (ImageReader.tsx), the text reader (TextReader.tsx)
// or, for PDFs, the PDF reader (PdfReader.tsx), which shows fixed pages.
import type {
  Chapter,
  ChapterListRow,
  ExternalLink,
  ImageChapterContent,
  ReadingPosition,
  Release,
  Source,
  TextChapterContent,
  Title,
  TitleDetails,
  ReleaseRef,
} from "@global-reader/domain";
import { nextChapter, pageToResume, rowOf, sameRelease } from "@global-reader/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalReleaseError, getChapterList, type ChapterListAnswer, getReadingPosition, getReleaseContent, getTitle, keptPosition, UnauthorizedError } from "./api";
import { autoDownloadAfter, openDownload, type OpenedDownload } from "./downloads/downloads";
import { ImageReader } from "./ImageReader";
import { PdfReader } from "./PdfReader";
import { followLink, readerHref, titleHref } from "./router";
import { TextReader } from "./TextReader";
import { chapterName, Credit, ExternalLinkOut, ExternalMark, NextChapter } from "./chapter-display";

interface Loaded {
  title: TitleDetails;
  pages: ImageChapterContent["pages"];
  /** The Chapter List row this Release is in, when the Chapter List shows it. */
  row?: ChapterListRow;
  /** Every Chapter List row, oldest first. */
  rows: ChapterListRow[];
  release?: Release;
  /** The Chapter this Release is of, when known without the Chapter List. */
  chapter?: Chapter;
  next?: ChapterListRow;
  /** No next Chapter was found, but a Source didn't answer, so this may not be the last one. */
  nextUnsure: boolean;
  sources: Map<string, Source>;
  startPage: number;
  /** A Text Chapter's document, for the text reader. */
  text?: TextChapterContent;
  position: ReadingPosition | null;
  /** The stored download being read, when this Release is downloaded. */
  download?: OpenedDownload;
}

type State =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  /** An External Release: read only on its official platform. */
  | { kind: "external"; external: ExternalLink }
  | { kind: "ready"; value: Loaded };

/** The server's answer, or what the download kept when the server can't be reached. */
function orKept<T>(answer: Promise<T>, kept: T): Promise<T> {
  return answer.catch((e: unknown) => {
    if (e instanceof UnauthorizedError) throw e;
    return kept;
  });
}

/** Where I was in this Release when it was read with no connection: kept on this device until it can be sent. */
function keptPositionIn(titleId: Title["id"], row: ChapterListRow): ReadingPosition | null {
  const kept = keptPosition(titleId);
  if (!kept) return null;
  const release = [row.chosen, ...row.alternatives].find((r) => r.sourceId === kept.sourceId && r.id === kept.releaseId);
  return release ? { ...kept, chapter: row.chapter } : null;
}

/** How long to wait before asking again for a Chapter List that came back without some Source. */
const CHAPTER_LIST_RETRIES_MS = [500, 1500];

/** Where the open Release sits in a Chapter List, and the Chapter after it. */
function place(list: ChapterListAnswer, release: ReleaseRef, chapter: Chapter | undefined) {
  const rows = list.chapters.filter((e): e is ChapterListRow => e.kind === "chapter");
  const at = rowOf(rows, release);
  const row = at >= 0 ? rows[at] : undefined;
  const next = nextChapter(rows, { release, chapter: row?.chapter ?? chapter });
  // A Source that didn't answer may hold this Release, or Chapters after it.
  const nextUnsure = !next && list.unavailableSources.length > 0;
  return { rows, row, next, nextUnsure };
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function load(titleId: Title["id"], release: ReleaseRef): Promise<Loaded | string> {
  // A downloaded Release is read from this device's storage, so it opens with no connection.
  const download = await openDownload(release);
  const kept = download?.record;
  const [title, content, list, position] = await Promise.all([
    kept ? orKept(getTitle(titleId), kept.title) : getTitle(titleId),
    download ? download.content : getReleaseContent(release.sourceId, release.id),
    kept
      ? orKept(getChapterList(titleId, { sort: "oldest" }), {
          chapters: kept.next ? [kept.row, kept.next] : [kept.row],
          sources: kept.sources,
          unavailableSources: [],
          languages: [],
          scanlationGroups: [],
          chaptersByLanguage: [],
        })
      : getChapterList(titleId, { sort: "oldest" }),
    kept ? orKept(getReadingPosition(titleId), keptPositionIn(titleId, kept.row)) : getReadingPosition(titleId),
  ]).catch((e: unknown) => {
    download?.close();
    throw e;
  });
  if (content.kind === "image" && content.pages.length === 0) return "This Chapter has no pages.";
  // The Chapter this Release is of, for placing it when the Chapter List doesn't show it.
  const known = position && sameRelease({ sourceId: position.sourceId, id: position.releaseId }, release)
    ? position.chapter
    : kept?.row.chapter;
  const { rows, row, next, nextUnsure } = place(list, release, known);
  return {
    title,
    pages: content.kind === "image" ? content.pages : [],
    row,
    rows,
    release: row && [row.chosen, ...row.alternatives].find((x) => sameRelease(x, release)),
    chapter: known,
    next,
    nextUnsure,
    sources: new Map(list.sources.map((s) => [s.id, s])),
    startPage: content.kind === "image" ? pageToResume(position, release, content.pages.length) : 0,
    text: content.kind === "text" ? content : undefined,
    position,
    download,
  };
}

export function ReaderPage({
  titleId,
  release,
  onLocked,
}: {
  titleId: Title["id"];
  release: ReleaseRef;
  onLocked: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const loaded = useRef<Loaded | undefined>(undefined);
  loaded.current = state.kind === "ready" ? state.value : undefined;

  /** Asks for the Chapter List again to find the next Chapter; true while it stays unsure. */
  const findNext = useCallback(async (): Promise<boolean> => {
    let list: ChapterListAnswer;
    try {
      list = await getChapterList(titleId, { sort: "oldest" });
    } catch (e) {
      if (e instanceof UnauthorizedError) onLocked();
      return true;
    }
    const shown = loaded.current;
    if (!shown) return true;
    const placed = place(list, release, shown.row?.chapter ?? shown.chapter);
    const row = shown.row ?? placed.row;
    const found = row && [row.chosen, ...row.alternatives].find((x) => sameRelease(x, release));
    setState({ kind: "ready", value: { ...shown, ...placed, row, release: shown.release ?? found } });
    return placed.nextUnsure;
  }, []);

  useEffect(() => {
    let live = true;
    let opened: OpenedDownload | undefined;
    load(titleId, release).then(
      (value) => {
        if (typeof value !== "string") opened = value.download;
        if (!live) return opened?.close();
        setState(typeof value === "string" ? { kind: "failed", message: value } : { kind: "ready", value });
        // A Source failing one request (as MangaDex does now and then deep into a long
        // feed) mustn't make this look like the last Chapter: ask again a few times.
        if (typeof value !== "string" && value.nextUnsure) {
          void (async () => {
            for (const delay of CHAPTER_LIST_RETRIES_MS) {
              await wait(delay);
              if (!live || !(await findNext())) return;
            }
          })();
        }
        if (typeof value !== "string" && value.row) {
          void autoDownloadAfter({ titleId, title: value.title, rows: value.rows, sources: [...value.sources.values()] }, value.row);
        }
      },
      (e) => {
        if (e instanceof UnauthorizedError) onLocked();
        if (live && e instanceof ExternalReleaseError) setState({ kind: "external", external: e.external });
        else if (live) setState({ kind: "failed", message: "This Chapter couldn't be loaded." });
      },
    );
    return () => {
      live = false;
      opened?.close();
    };
    // The page is keyed by Release, so these never change while it is shown.
  }, []);

  return (
    <article className="reader">
      <p>
        <a href={titleHref(titleId)} onClick={followLink} className="back">
          ← {state.kind === "ready" ? state.value.title.title : "Title"}
        </a>
      </p>
      {state.kind === "loading" && <p className="status">Loading…</p>}
      {state.kind === "failed" && (
        <p role="alert" className="error">
          {state.message}
        </p>
      )}
      {state.kind === "external" && (
        <p className="status">
          This Chapter is read on {state.external.platform}.{" "}
          <ExternalLinkOut external={state.external} className="button">
            <ExternalMark external={state.external} />
          </ExternalLinkOut>
        </p>
      )}
      {state.kind === "ready" && state.value.text?.format === "pdf" && (
        <PdfReader
          titleId={titleId}
          release={release}
          content={state.value.text}
          position={state.value.position}
          chapter={{ ...state.value, mediaType: state.value.title.mediaType, findNext }}
          chapterName={state.value.row ? chapterName(state.value.row) : "Chapter"}
          onLocked={onLocked}
        />
      )}
      {state.kind === "ready" && state.value.text && state.value.text.format !== "pdf" && (
        <TextReader
          titleId={titleId}
          release={release}
          content={state.value.text}
          position={state.value.position}
          chapterName={state.value.row ? chapterName(state.value.row) : "Chapter"}
          header={<ChapterHeading loaded={state.value} />}
          chapterEnd={
            <NextChapter titleId={titleId} next={state.value.next} unsure={state.value.nextUnsure} onRetry={findNext} />
          }
          onLocked={onLocked}
        />
      )}
      {state.kind === "ready" && !state.value.text && (
        <ImageReader
          titleId={titleId}
          release={release}
          chapter={{ ...state.value, mediaType: state.value.title.mediaType, findNext }}
          onLocked={onLocked}
        />
      )}
    </article>
  );
}

function ChapterHeading({ loaded }: { loaded: Loaded }) {
  return (
    <>
      <h2>{loaded.row ? chapterName(loaded.row) : "Chapter"}</h2>
      {loaded.release && <Credit release={loaded.release} sources={loaded.sources} />}
    </>
  );
}
