// The PDF reader: a PDF Chapter as fixed pages in the image reader, so its printed
// layout is kept and it gets the image reader's page controls, zoom and Reading
// Position. Pages are drawn in the browser, starting at the page I open on. A PDF
// with selectable text also shows that text; a scanned PDF says it has none.
import type { ReadingPosition, Release, TextChapterContent, Title } from "@global-reader/domain";
import { parseTextLocator } from "@global-reader/domain";
import { useEffect, useState } from "react";
import { UnauthorizedError } from "./api";
import { ImageReader, type ImageChapter } from "./ImageReader";
import { openPdf, type PdfDocument, type PdfPageSize } from "./pdf/pdf-document";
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
  onLocked,
}: {
  titleId: Title["id"];
  release: Pick<Release, "sourceId" | "id">;
  content: TextChapterContent;
  position: ReadingPosition | null;
  chapter: Omit<ImageChapter, "pages" | "startPage">;
  onLocked: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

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
  return (
    <>
      <ImageReader
        titleId={titleId}
        release={release}
        chapter={{ ...chapter, pages: state.pages, startPage: state.startPage }}
        onLocked={onLocked}
      />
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
