// Where Swift Reading goes when a Chapter ends: the next row of the Chapter
// List, in the Release that row shows, when it is a Text Chapter with text
// (EPUB, plain text, or a PDF with selectable text).
import type { ChapterListRow, Release, Title } from "@global-reader/domain";
import { getChapterList, getReleaseContent, UnauthorizedError } from "../api";
import { openDownload } from "../downloads/downloads";
import { openPdf, type PdfDocument } from "../pdf/pdf-document";
import { openTextDocument, UnreadableTextError, type TextDocument } from "../text/text-document";
import { chapterName } from "../TitlePage";

/** One Chapter as Swift Reading reads it. */
export interface SwiftChapter {
  release: Pick<Release, "sourceId" | "id">;
  /** The Chapter's name, such as "Chapter 2: Fog". */
  name: string;
  text: TextDocument;
}

/** True when a Text Chapter has words to read: never offer Swift Reading on one without (a PDF of scanned pages). */
export function hasText(text: TextDocument): boolean {
  return text.sections.some((s) => s.text.trim() !== "");
}

const sameRelease = (a: Pick<Release, "sourceId" | "id">, b: Pick<Release, "sourceId" | "id">) =>
  a.sourceId === b.sourceId && a.id === b.id;

/** The Chapter after a Release's, opened for Swift Reading; null when there is none or it has no text. The caller disposes it. */
export async function loadChapterAfter(
  titleId: Title["id"],
  release: Pick<Release, "sourceId" | "id">,
): Promise<SwiftChapter | null> {
  const next = await rowAfter(titleId, release);
  if (!next) return null;
  // A downloaded Release is read from this device's storage, so this works with no connection.
  const download = await openDownload(next.chosen);
  let text: TextDocument | null;
  try {
    const content = download ? download.content : await getReleaseContent(next.chosen.sourceId, next.chosen.id);
    if (content.kind !== "text") return null;
    const file = await fetch(content.url);
    if (!file.ok) return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    text = content.format === "pdf" ? pdfText(await openPdf(bytes)) : openTextDocument(bytes, content.format);
  } catch (e) {
    if (e instanceof UnreadableTextError) return null;
    throw e;
  } finally {
    download?.close();
  }
  if (!text) return null;
  if (!hasText(text)) {
    text.dispose();
    return null;
  }
  return { release: next.chosen, name: chapterName(next), text };
}

/** The Chapter List row after a Release's: from the server, or from that Release's download when the server can't be reached. */
async function rowAfter(titleId: Title["id"], release: Pick<Release, "sourceId" | "id">): Promise<ChapterListRow | undefined> {
  try {
    const list = await getChapterList(titleId, { sort: "oldest" });
    const rows = list.entries.filter((e): e is ChapterListRow => e.kind === "chapter");
    const at = rows.findIndex((r) => [r.chosen, ...r.alternatives].some((x) => sameRelease(x, release)));
    return at >= 0 ? rows[at + 1] : undefined;
  } catch (e) {
    if (e instanceof UnauthorizedError) throw e;
    const download = await openDownload(release);
    download?.close();
    if (!download) throw e;
    return download.record.next;
  }
}

/** A PDF's selectable text, which frees the whole PDF when disposed; null for a scanned PDF. */
function pdfText(pdf: PdfDocument): TextDocument | null {
  if (!pdf.text) {
    pdf.dispose();
    return null;
  }
  const { sections } = pdf.text;
  return {
    sections,
    dispose() {
      pdf.text?.dispose();
      pdf.dispose();
    },
  };
}
