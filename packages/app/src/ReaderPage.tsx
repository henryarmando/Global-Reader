// The reader page: loads one Release of a Chapter and hands it to the reader for
// its kind: the image reader (ImageReader.tsx), the text reader (TextReader.tsx)
// or, for PDFs, the PDF reader (PdfReader.tsx), which shows fixed pages.
import type {
  Chapter,
  ChapterListRow,
  ExternalLink,
  ImageChapterContent,
  MediaType,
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
import {
  ExternalReleaseError,
  getChapterList,
  type ChapterListAnswer,
  getReadingStart,
  getReleaseContent,
  getTitle,
  keptPosition,
  knownTitle,
  NoOpenFileError,
  UnauthorizedError,
} from "./api";
import { autoDownloadAfter, openDownload, type OpenedDownload } from "./downloads/downloads";
import { ImageReader } from "./ImageReader";
import { PdfReader } from "./PdfReader";
import { followLink, readerHref, titleHref } from "./router";
import { TextReader } from "./TextReader";
import { chapterName, Credit, ExternalLinkOut, ExternalMark, NextChapter } from "./chapter-display";

interface Loaded {
  /** The Title's details: missing until they answer, as the pages don't wait for them. */
  title?: TitleDetails;
  /** The Title's Media Type, known before its details answer (from my Reading Position's answer, or the download). */
  mediaType?: MediaType;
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
  /** The Chapter List hasn't answered yet. */
  findingNext: boolean;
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
  /** The edition opened has no file that may be read here: another edition may. */
  | { kind: "no-open-file" }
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

/** The requests that open a Release, all asked at once. */
interface Opening {
  /** The pages or text and my Reading Position: all the reader waits for. */
  first: Promise<Loaded | string>;
  /** The Title's details, for the header and the page order. */
  title: Promise<TitleDetails>;
  /** The Chapter List, for the Chapter's name, its credit and the next Chapter. */
  list: Promise<ChapterListAnswer>;
}

/**
 * Asks for everything a Release's reader shows at once, so its pages or text show
 * as soon as they and my Reading Position answer, without waiting for the Title's
 * details or its Chapter List, which come from its Sources and fill in later.
 */
async function open(titleId: Title["id"], release: ReleaseRef): Promise<Opening> {
  // A downloaded Release is read from this device's storage, so it opens with no connection.
  const download = await openDownload(release);
  const kept = download?.record;
  const title = kept ? orKept(getTitle(titleId), kept.title) : getTitle(titleId);
  const list = kept
    ? orKept(getChapterList(titleId, { sort: "oldest" }), {
        chapters: kept.next ? [kept.row, kept.next] : [kept.row],
        sources: kept.sources,
        unavailableSources: [],
        languages: [],
        scanlationGroups: [],
        chaptersByLanguage: [],
      })
    : getChapterList(titleId, { sort: "oldest" });
  // Handled where they are used; this keeps a failure from going unheard before then.
  title.catch(() => {});
  list.catch(() => {});
  const first = Promise.all([
    download ? download.content : getReleaseContent(release.sourceId, release.id),
    kept
      ? orKept(getReadingStart(titleId), { position: keptPositionIn(titleId, kept.row), mediaType: kept.title.mediaType })
      : getReadingStart(titleId),
  ]).then(
    ([content, { position, mediaType }]): Loaded | string => {
      if (content.kind === "image" && content.pages.length === 0) {
        download?.close();
        return "This Chapter has no pages.";
      }
      // The Chapter this Release is of, for placing it when the Chapter List doesn't show it.
      const known = position && sameRelease({ sourceId: position.sourceId, id: position.releaseId }, release)
        ? position.chapter
        : kept?.row.chapter;
      return {
        title: kept?.title ?? knownTitle(titleId),
        mediaType,
        pages: content.kind === "image" ? content.pages : [],
        rows: [],
        chapter: known,
        nextUnsure: false,
        findingNext: true,
        sources: new Map((kept?.sources ?? []).map((s) => [s.id, s])),
        startPage: content.kind === "image" ? pageToResume(position, release, content.pages.length) : 0,
        text: content.kind === "text" ? content : undefined,
        position,
        download,
      };
    },
    (e: unknown) => {
      download?.close();
      throw e;
    },
  );
  return { first, title, list };
}

/**
 * Shows `now` (what `placed` made of what was shown), keeping the Title's details if they
 * answered meanwhile: nothing else changes what is shown while the Chapter List is asked for.
 */
const showPlaced = (now: Loaded) => (s: Loaded): Loaded => ({ ...now, title: s.title ?? now.title });

/** What the Chapter List adds to a Release being read. */
function placed(shown: Loaded, list: ChapterListAnswer, release: ReleaseRef): Loaded {
  const at = place(list, release, shown.row?.chapter ?? shown.chapter);
  const row = shown.row ?? at.row;
  const found = row && [row.chosen, ...row.alternatives].find((x) => sameRelease(x, release));
  return {
    ...shown,
    ...at,
    row,
    release: shown.release ?? found,
    findingNext: false,
    sources: new Map([...shown.sources, ...list.sources.map((s) => [s.id, s] as const)]),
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

  /** Changes what is shown, once it is shown. */
  const update = useCallback((change: (shown: Loaded) => Loaded) => {
    setState((s) => (s.kind === "ready" ? { kind: "ready", value: change(s.value) } : s));
  }, []);

  /** Sends me to unlock when the server no longer knows this device; true then. */
  const locked = (e: unknown): boolean => {
    if (!(e instanceof UnauthorizedError)) return false;
    onLocked();
    return true;
  };

  /** Asks for the Chapter List again to find the next Chapter; true while it stays unsure. */
  const findNext = useCallback(async (): Promise<boolean> => {
    let list: ChapterListAnswer;
    try {
      list = await getChapterList(titleId, { sort: "oldest" });
    } catch (e) {
      locked(e);
      return true;
    }
    const shown = loaded.current;
    if (!shown) return true;
    const now = placed(shown, list, release);
    update(showPlaced(now));
    return now.nextUnsure;
  }, []);

  useEffect(() => {
    let live = true;
    let opened: OpenedDownload | undefined;
    const failed = (e: unknown) => {
      locked(e);
      if (live && e instanceof ExternalReleaseError) setState({ kind: "external", external: e.external });
      else if (live && e instanceof NoOpenFileError) setState({ kind: "no-open-file" });
      else if (live) setState({ kind: "failed", message: "This Chapter couldn't be loaded." });
    };
    open(titleId, release).then(({ first, title, list }) => {
      const shown = first.then((value) => {
        if (typeof value !== "string") opened = value.download;
        if (!live) {
          opened?.close();
          return undefined;
        }
        setState(typeof value === "string" ? { kind: "failed", message: value } : { kind: "ready", value });
        return typeof value === "string" ? undefined : value;
      }, (e: unknown) => {
        failed(e);
        return undefined;
      });
      // The header and the page order fill in when the Title's details answer; reading goes on without them.
      const details = Promise.all([shown, title]).then(([ready, title]) => {
        if (live && ready) update((s) => ({ ...s, title }));
        return title;
      });
      details.catch(locked);
      void Promise.all([shown, list]).then(
        async ([ready, list]) => {
          if (!live || !ready) return;
          const now = placed(ready, list, release);
          update(showPlaced(now));
          // A Source failing one request (as MangaDex does now and then deep into a long
          // feed) mustn't make this look like the last Chapter: ask again a few times.
          if (now.nextUnsure) {
            void (async () => {
              for (const delay of CHAPTER_LIST_RETRIES_MS) {
                await wait(delay);
                if (!live || !(await findNext())) return;
              }
            })();
          }
          if (now.row) {
            const title = await details.catch(() => undefined);
            if (title) void autoDownloadAfter({ titleId, title, rows: now.rows, sources: [...now.sources.values()] }, now.row);
          }
        },
        async (e: unknown) => {
          if (locked(e)) return;
          if (!live || !(await shown)) return;
          // Without a Chapter List the next Chapter isn't known yet: offer to ask again.
          update((s) => ({ ...s, findingNext: false, nextUnsure: true }));
        },
      );
    }, failed);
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
          ← {(state.kind === "ready" && state.value.title?.title) || "Title"}
        </a>
      </p>
      {state.kind === "loading" && <p className="status">Loading…</p>}
      {state.kind === "failed" && (
        <p role="alert" className="error">
          {state.message}
        </p>
      )}
      {state.kind === "no-open-file" && (
        <p role="alert" className="error">
          This edition has no open file to read.{" "}
          <a href={titleHref(titleId)} onClick={followLink}>
            Choose another edition
          </a>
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
          chapter={{ ...state.value, mediaType: state.value.title?.mediaType ?? state.value.mediaType, findNext }}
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
            <NextChapter
              titleId={titleId}
              next={state.value.next}
              unsure={state.value.nextUnsure}
              finding={state.value.findingNext}
              onRetry={findNext}
            />
          }
          onLocked={onLocked}
        />
      )}
      {state.kind === "ready" && !state.value.text && (
        <ImageReader
          titleId={titleId}
          release={release}
          chapter={{ ...state.value, mediaType: state.value.title?.mediaType ?? state.value.mediaType, findNext }}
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
