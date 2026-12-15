// Opens a PDF Chapter's file (as the server's file safety gate passed it) with
// pdf.js: its pages drawn as pictures for the image reader, so the printed layout
// is kept, and its selectable text, when it has any, in the same shape as
// openTextDocument's (one section per page). A PDF with text counts as a Text
// Chapter, so Swift Reading can read it; a scanned PDF has no text.
import type { TextDocument, TextSection } from "../text/text-document";
import { UnreadableTextError } from "../text/text-document";

/** Pages are drawn this many times sharper than their printed size (in CSS pixels), so zooming in stays crisp. */
const DRAW_SCALE = 2;
/** No side of a drawn page is longer than this, in pixels. */
const MAX_DRAWN_SIDE = 4096;

export interface PdfPageSize {
  /** In PDF points. */
  width: number;
  height: number;
}

export interface PdfDocument {
  /** Each page's printed size, in order. */
  pages: PdfPageSize[];
  /** Draws page `index` (from 0) as a PNG. */
  drawPage(index: number): Promise<Blob>;
  /** The PDF's selectable text, one section per page; null for a scanned PDF with no text. */
  text: TextDocument | null;
  /** Releases pdf.js's resources. */
  dispose(): void;
}

/** Opens a PDF; throws UnreadableTextError when it can't be read. */
export async function openPdf(bytes: Uint8Array): Promise<PdfDocument> {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  }
  // pdf.js takes ownership of the bytes it is given, so it gets a copy.
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    // pdf.js's data files, copied into the app by vite.config.ts.
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    iccUrl: "/pdfjs/iccs/",
  });
  let pdf: Awaited<typeof task.promise>;
  try {
    pdf = await task.promise;
  } catch {
    await task.destroy();
    throw new UnreadableTextError("This PDF can't be opened.");
  }

  const pages: PdfPageSize[] = [];
  const lines: string[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const { width, height } = page.getViewport({ scale: 1 });
    pages.push({ width, height });
    const content = await page.getTextContent();
    let line = "";
    const pageLines: string[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      line += item.str;
      if (item.hasEOL) {
        pageLines.push(line);
        line = "";
      }
    }
    pageLines.push(line);
    lines.push(pageLines.map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l !== ""));
    page.cleanup();
  }
  if (pages.length === 0) {
    await task.destroy();
    throw new UnreadableTextError("This PDF has no pages.");
  }

  return {
    pages,
    text: lines.some((page) => page.length > 0) ? textDocument(lines) : null,
    async drawPage(index) {
      const page = await pdf.getPage(index + 1);
      const printed = page.getViewport({ scale: 1 });
      const scale = Math.min(
        DRAW_SCALE * (window.devicePixelRatio || 1),
        MAX_DRAWN_SIDE / Math.max(printed.width, printed.height),
      );
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: "#ffffff" }).promise;
      page.cleanup();
      return new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The page couldn't be drawn."))), "image/png"),
      );
    },
    dispose() {
      void task.destroy();
    },
  };
}

/** One section per page: a paragraph per line, lines separated by a newline so words never run together. */
function textDocument(pages: string[][]): TextDocument {
  const holder = document.implementation.createHTMLDocument("");
  const sections: TextSection[] = pages.map((pageLines) => {
    const content = holder.createElement("div");
    pageLines.forEach((line, i) => {
      if (i > 0) content.append("\n");
      const p = holder.createElement("p");
      p.textContent = line;
      content.append(p);
    });
    return { content, text: content.textContent ?? "" };
  });
  return { sections, dispose() {} };
}
