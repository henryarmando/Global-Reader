// The reader for one Release of a Chapter. Image Chapters are read one page at
// a time here; Text Chapters go to the text reader (TextReader.tsx). Saves my
// Reading Position as I read and offers the next Chapter at the end.
import type {
  ChapterListRow,
  ImageChapterContent,
  ReadingPosition,
  Release,
  Source,
  TextChapterContent,
  Title,
  TitleDetails,
} from "@global-reader/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getChapterList,
  getReadingPosition,
  getReleaseContent,
  getTitle,
  saveReadingPosition,
  UnauthorizedError,
} from "./api";
import { followLink, readerHref, titleHref } from "./router";
import { TextReader } from "./TextReader";
import { chapterName, Credit } from "./TitlePage";

/** How many pages after the current one are fetched ahead. */
const PRELOAD_PAGES = 3;

interface Loaded {
  title: TitleDetails;
  pages: ImageChapterContent["pages"];
  /** The Chapter List row this Release is in, when the Chapter List shows it. */
  row?: ChapterListRow;
  release?: Release;
  next?: ChapterListRow;
  sources: Map<string, Source>;
  startPage: number;
  /** A Text Chapter's document, for the text reader. */
  text?: TextChapterContent;
  position: ReadingPosition | null;
}

type State = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; value: Loaded };

const sameRelease = (a: Pick<Release, "sourceId" | "id">, b: Pick<Release, "sourceId" | "id">) =>
  a.sourceId === b.sourceId && a.id === b.id;

async function load(titleId: Title["id"], release: Pick<Release, "sourceId" | "id">): Promise<Loaded | string> {
  const [title, content, list, position] = await Promise.all([
    getTitle(titleId),
    getReleaseContent(release.sourceId, release.id),
    getChapterList(titleId, { sort: "oldest" }),
    getReadingPosition(titleId),
  ]);
  if (content.kind === "image" && content.pages.length === 0) return "This Chapter has no pages.";
  const rows = list.entries.filter((e): e is ChapterListRow => e.kind === "chapter");
  const at = rows.findIndex((r) => [r.chosen, ...r.alternatives].some((x) => sameRelease(x, release)));
  const row = at >= 0 ? rows[at] : undefined;
  return {
    title,
    pages: content.kind === "image" ? content.pages : [],
    row,
    release: row && [row.chosen, ...row.alternatives].find((x) => sameRelease(x, release)),
    next: at >= 0 ? rows[at + 1] : undefined,
    sources: new Map(list.sources.map((s) => [s.id, s])),
    startPage: content.kind === "image" ? resumePage(position, release, content.pages.length) : 0,
    text: content.kind === "text" ? content : undefined,
    position,
  };
}

/** The page to open on: where I stopped, when my Reading Position is in this Release. */
function resumePage(position: ReadingPosition | null, release: Pick<Release, "sourceId" | "id">, pageCount: number) {
  if (!position || position.location.kind !== "page") return 0;
  if (!sameRelease({ sourceId: position.sourceId, id: position.releaseId }, release)) return 0;
  return Math.min(position.location.index, pageCount - 1);
}

export function ReaderPage({
  titleId,
  release,
  onLocked,
}: {
  titleId: Title["id"];
  release: Pick<Release, "sourceId" | "id">;
  onLocked: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    load(titleId, release).then(
      (value) => live && setState(typeof value === "string" ? { kind: "failed", message: value } : { kind: "ready", value }),
      (e) => {
        if (e instanceof UnauthorizedError) onLocked();
        if (live) setState({ kind: "failed", message: "This Chapter couldn't be loaded." });
      },
    );
    return () => {
      live = false;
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
      {state.kind === "ready" && state.value.text && (
        <TextReader
          titleId={titleId}
          release={release}
          content={state.value.text}
          position={state.value.position}
          header={<ChapterHeading loaded={state.value} />}
          chapterEnd={<NextChapter titleId={titleId} next={state.value.next} />}
          onLocked={onLocked}
        />
      )}
      {state.kind === "ready" && !state.value.text && (
        <PageReader titleId={titleId} release={release} loaded={state.value} onLocked={onLocked} />
      )}
    </article>
  );
}

function PageReader({
  titleId,
  release,
  loaded,
  onLocked,
}: {
  titleId: Title["id"];
  release: Pick<Release, "sourceId" | "id">;
  loaded: Loaded;
  onLocked: () => void;
}) {
  const { pages, row, next } = loaded;
  const [page, setPage] = useState(loaded.startPage);
  const last = pages.length - 1;

  // Saves where I am each time the page changes, including on opening the Chapter.
  useEffect(() => {
    saveReadingPosition(titleId, release, { kind: "page", index: page, pageCount: pages.length }).catch((e) => {
      if (e instanceof UnauthorizedError) onLocked();
    });
  }, [page]);

  // Fetches the next few pages so turning to them doesn't wait. Kept so they aren't dropped mid-load.
  const preloaded = useRef(new Map<string, HTMLImageElement>());
  useEffect(() => {
    for (const { url } of pages.slice(page + 1, page + 1 + PRELOAD_PAGES)) {
      if (preloaded.current.has(url)) continue;
      const image = new Image();
      image.src = url;
      preloaded.current.set(url, image);
    }
  }, [page, pages]);

  const go = useCallback((to: number) => setPage(Math.max(0, Math.min(last, to))), [last]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") go(page + 1);
      else if (event.key === "ArrowLeft" || event.key === "PageUp") go(page - 1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, page]);

  return (
    <section className="page-reader" aria-label="Reader">
      <header className="reader-header">
        <h2>{row ? chapterName(row) : "Chapter"}</h2>
        {loaded.release && <Credit release={loaded.release} sources={loaded.sources} />}
      </header>
      <figure className="reader-page">
        <img src={pages[page]!.url} alt={`Page ${page + 1}`} />
      </figure>
      <nav className="reader-controls" aria-label="Pages">
        <button type="button" onClick={() => go(page - 1)} disabled={page === 0}>
          Previous page
        </button>
        <span className="status" aria-live="polite">
          Page {page + 1} of {pages.length}
        </span>
        <button type="button" onClick={() => go(page + 1)} disabled={page === last}>
          Next page
        </button>
      </nav>
      {page === last && (
        <p className="chapter-end">
          {next ? (
            <a href={readerHref(titleId, next.chosen)} onClick={followLink} className="next-chapter">
              Next Chapter
            </a>
          ) : (
            "This is the last Chapter so far."
          )}
        </p>
      )}
    </section>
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

function NextChapter({ titleId, next }: { titleId: Title["id"]; next?: ChapterListRow }) {
  return next ? (
    <a href={readerHref(titleId, next.chosen)} onClick={followLink} className="next-chapter">
      Next Chapter
    </a>
  ) : (
    <>This is the last Chapter so far.</>
  );
}
