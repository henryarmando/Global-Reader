// The reader page: loads one Release of a Chapter and hands it to the reader for its kind.
import type {
  ChapterListRow,
  ImageChapterContent,
  ReadingPosition,
  Release,
  Source,
  Title,
  TitleDetails,
} from "@global-reader/domain";
import { useEffect, useState } from "react";
import { getChapterList, getReadingPosition, getReleaseContent, getTitle, UnauthorizedError } from "./api";
import { ImageReader } from "./ImageReader";
import { followLink, titleHref } from "./router";

interface Loaded {
  title: TitleDetails;
  pages: ImageChapterContent["pages"];
  /** The Chapter List row this Release is in, when the Chapter List shows it. */
  row?: ChapterListRow;
  release?: Release;
  next?: ChapterListRow;
  sources: Map<string, Source>;
  startPage: number;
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
  if (content.kind !== "image") return "This Chapter is text; the text reader isn't here yet.";
  if (content.pages.length === 0) return "This Chapter has no pages.";
  const rows = list.entries.filter((e): e is ChapterListRow => e.kind === "chapter");
  const at = rows.findIndex((r) => [r.chosen, ...r.alternatives].some((x) => sameRelease(x, release)));
  const row = at >= 0 ? rows[at] : undefined;
  return {
    title,
    pages: content.pages,
    row,
    release: row && [row.chosen, ...row.alternatives].find((x) => sameRelease(x, release)),
    next: at >= 0 ? rows[at + 1] : undefined,
    sources: new Map(list.sources.map((s) => [s.id, s])),
    startPage: resumePage(position, release, content.pages.length),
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
      {state.kind === "ready" && (
        <ImageReader
          titleId={titleId}
          release={release}
          chapter={{ ...state.value, mediaType: state.value.title.mediaType }}
          onLocked={onLocked}
        />
      )}
    </article>
  );
}
