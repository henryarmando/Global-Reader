// The PDF reader: a PDF Chapter as fixed pages in the image reader, so its printed
// layout is kept and it gets the image reader's page controls, zoom and Reading
// Position. Pages are drawn in the browser, starting at the page I open on. A PDF
// with selectable text also shows that text; a scanned PDF says it has none.
import type { ReadingPosition, Release, SwiftReadingSettings, TextChapterContent, Title } from "@global-reader/domain";
import { DEFAULT_SWIFT_READING_SETTINGS, formatTextLocator, parseTextLocator } from "@global-reader/domain";
import { useEffect, useState } from "react";
import { getPreferences, saveReadingPosition, UnauthorizedError } from "./api";
import { ImageReader, type ImageChapter } from "./ImageReader";
import { openPdf, type PdfDocument, type PdfPageSize } from "./pdf/pdf-document";
import { hasText } from "./swift/next-chapter";
import { openWhereStopped, SwiftReading, type SwiftStop } from "./swift/SwiftReading";
import { UnreadableTextError } from "./text/text-document";

type State =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; pdf: PdfDocument; pages: ImageChapter["pages"]; startPage: number };

async function load(content: TextChapterContent): Promise<PdfDocument | string> {
  const file = await fetch(content.url);
  if (!file.ok) {
    const reason = ((await file.json().catch(() => ({}))) as { error?: string }).error;
    return reason ?? "This Chapter's PDF couldn't be downloaded.";
  }
  try {
    return await openPdf(new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    if (e instanceof UnreadableTextError) return e.message;
    throw e;
  }
}

/**
 * The page to open on: where I stopped, when my Reading Position is in this Release.
 * A text spot (as Swift Reading saves) counts its section as the page.
 */
function resumePage(position: ReadingPosition | null, release: Pick<Release, "sourceId" | "id">, pageCount: number) {
  if (!position || position.sourceId !== release.sourceId || position.releaseId !== release.id) return 0;
  const { location } = position;
  const index = location.kind === "page" ? location.index : (parseTextLocator(location.locator)?.section ?? 0);
  return Math.max(0, Math.min(index, pageCount - 1));
}

/** A blank page of the printed size, shown until the page is drawn. */
function blankPage({ width, height }: PdfPageSize): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ffffff"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Page indexes from `start` to the end, then the ones before it. */
function drawingOrder(start: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => (start + i) % count);
}

export function PdfReader({
  titleId,
  release,
  content,
  position,
  chapter,
  chapterName,
  onLocked,
}: {
  titleId: Title["id"];
  release: Pick<Release, "sourceId" | "id">;
  content: TextChapterContent;
  position: ReadingPosition | null;
  chapter: Omit<ImageChapter, "pages" | "startPage">;
  /** The Chapter's name, such as "Chapter 1: Soundings". */
  chapterName: string;
  onLocked: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  /** The page I am on, from 0: where Swift Reading starts. */
  const [page, setPage] = useState(0);
  /** Swift Reading, while it is on, with my settings for it. */
  const [swift, setSwift] = useState<SwiftReadingSettings | undefined>(undefined);
  /** Bumped to open the pages again at a new page (after Swift Reading). */
  const [opening, setOpening] = useState(0);

  useEffect(() => {
    let live = true;
    let opened: PdfDocument | undefined;
    const urls: string[] = [];

    const drawAll = async (pdf: PdfDocument, start: number) => {
      for (const index of drawingOrder(start, pdf.pages.length)) {
        const blob = await pdf.drawPage(index);
        if (!live) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        setState((s) => {
          if (s.kind !== "ready") return s;
          const pages = s.pages.slice();
          pages[index] = { ...pages[index]!, url };
          return { ...s, pages };
        });
      }
    };

    load(content).then(
      (value) => {
        if (typeof value === "string") return live && setState({ kind: "failed", message: value });
        opened = value;
        if (!live) return value.dispose();
        const startPage = resumePage(position, release, value.pages.length);
        const pages = value.pages.map((size) => ({ url: blankPage(size), width: size.width, height: size.height }));
        setState({ kind: "ready", pdf: value, pages, startPage });
        drawAll(value, startPage).catch(() => {
          if (live) setState({ kind: "failed", message: "This PDF's pages couldn't be drawn." });
        });
      },
      (e) => {
        if (e instanceof UnauthorizedError) onLocked();
        if (live) setState({ kind: "failed", message: "This Chapter's PDF couldn't be loaded." });
      },
    );
    return () => {
      live = false;
      opened?.dispose();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  if (state.kind === "loading") return <p className="status">Loading…</p>;
  if (state.kind === "failed") {
    return (
      <p role="alert" className="error">
        {state.message}
      </p>
    );
  }
  const { text } = state.pdf;

  const startSwift = () => {
    getPreferences().then(
      (prefs) => setSwift(prefs.swiftReading ?? DEFAULT_SWIFT_READING_SETTINGS),
      (e) => {
        if (e instanceof UnauthorizedError) onLocked();
        else setSwift(DEFAULT_SWIFT_READING_SETTINGS);
      },
    );
  };

  // Stopping Swift Reading opens the pages at the page it stopped on (a section is a page).
  const stopSwift = (stop: SwiftStop) => {
    setSwift(undefined);
    if (stop.release.sourceId !== release.sourceId || stop.release.id !== release.id) {
      openWhereStopped(titleId, stop, onLocked);
      return;
    }
    const startPage = Math.min(stop.locator.section, state.pages.length - 1);
    setState({ ...state, startPage });
    setOpening((n) => n + 1);
    if (stop.atEnd) {
      saveReadingPosition(titleId, release, { kind: "text", locator: formatTextLocator(stop.locator), atEnd: true }).catch((e) => {
        if (e instanceof UnauthorizedError) onLocked();
      });
    }
  };

  return (
    <>
      <div className={swift ? "behind-swift" : undefined}>
        <ImageReader
          key={opening}
          titleId={titleId}
          release={release}
          chapter={{ ...chapter, pages: state.pages, startPage: state.startPage }}
          onPageChange={setPage}
          onLocked={onLocked}
        />
      </div>
      {text && hasText(text) && (
        <div className="text-reader-tools">
          <button type="button" onClick={startSwift}>
            Swift Reading
          </button>
        </div>
      )}
      {swift && text && (
        <SwiftReading
          titleId={titleId}
          first={{ release, name: chapterName, text }}
          start={{ section: page, offset: 0 }}
          initialSettings={swift}
          onStop={stopSwift}
          onSettingsChange={() => {}}
          onLocked={onLocked}
        />
      )}
      {text ? (
        <details className="pdf-text">
          <summary>Text of this PDF</summary>
          <section aria-label="Text of this PDF">
            {text.sections.map((section, index) => (
              <section key={index} aria-label={`Page ${index + 1}`}>
                <h3>Page {index + 1}</h3>
                {section.text.split("\n").map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </section>
            ))}
          </section>
        </details>
      ) : (
        <p className="status">This PDF is scanned pages, with no text to select.</p>
      )}
    </>
  );
}
