// Made-up PDFs for the stand-in Source: one with selectable text (each page a few
// lines that start with a marker such as "[p2.3]", so each is easy to find), and
// one of scanned pages (pictures only, no text at all). The text one can also carry
// a Japanese heading in a font that isn't embedded, written through a predefined
// character map, so pdf.js needs some of its data files to show it.
import { deflateSync } from "node:zlib";

const WORDS = (
  "the pilot marked each sounding on the chart and noted the set of the tide past the harbour mouth " +
  "where the channel narrowed between the shoals and the old wreck lay under the green buoy"
).split(" ");

const LINES = 8;

/** Line text: starts with its own marker, "[p2.3]" for page 2, line 3. */
export function pdfLine(chapter: number, page: number, line: number): string {
  const words: string[] = [];
  for (let i = 0; i < 9; i++) words.push(WORDS[(chapter * 7 + page * 13 + line * 5 + i) % WORDS.length]!);
  return `[p${page + 1}.${line + 1}] ${words.join(" ")}.`;
}

/**
 * A PDF of `pages` A5 pages of selectable Helvetica text. With `japanese`, each page
 * also has the heading 地図 ("map") in a Japanese font that isn't embedded, through the
 * UniJIS-UCS2-H character map: pdf.js fetches that map (and its Unicode map) to show it.
 */
export function drawTextPdf({
  title,
  chapter,
  pages,
  japanese = false,
}: {
  title: string;
  chapter: number;
  pages: number;
  japanese?: boolean;
}): Uint8Array {
  const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  return assemble(
    Array.from({ length: pages }, (_, page) => {
      const lines = Array.from({ length: LINES }, (_, line) => pdfLine(chapter, page, line));
      const text = [title, ...lines]
        .map((line, i) => `BT /F1 ${i === 0 ? 14 : 10} Tf 36 ${540 - i * 28} Td (${escape(line)}) Tj ET`)
        .join("\n");
      return japanese
        ? { content: `BT /F2 12 Tf 36 570 Td <5730 56F3> Tj ET\n${text}`, resources: "<< /Font << /F1 3 0 R /F2 4 0 R >> >>" }
        : { content: text, resources: "<< /Font << /F1 3 0 R >> >>" };
    }),
    [
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      ...(japanese
        ? [
            "<< /Type /Font /Subtype /Type0 /BaseFont /KozMinPr6N-Regular /Encoding /UniJIS-UCS2-H /DescendantFonts [5 0 R] >>",
            "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /KozMinPr6N-Regular /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 6 >> /FontDescriptor 6 0 R /DW 1000 >>",
            "<< /Type /FontDescriptor /FontName /KozMinPr6N-Regular /Flags 6 /FontBBox [0 -120 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>",
          ]
        : []),
    ],
  );
}

/** A PDF of `pages` scanned pages: one grey picture each, a little darker on each later page, and no text. */
export function drawScannedPdf({ pages }: { pages: number }): Uint8Array {
  const width = 210;
  const height = 297;
  const pictures = Array.from({ length: pages }, (_, page) => {
    const pixels = Buffer.alloc(width * height, Math.max(120, 230 - page * 30));
    // A dark band across the top, like a scanned heading.
    pixels.fill(40, width * 30, width * 50);
    const data = deflateSync(pixels);
    return {
      dictionary: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.byteLength} >>`,
      data,
    };
  });
  return assemble(
    pictures.map((_, page) => ({
      content: `q 420 0 0 595 0 0 cm /Im${page} Do Q`,
      // Pictures are objects 3, 4, … in order.
      resources: `<< /XObject << /Im${page} ${3 + page} 0 R >> >>`,
    })),
    pictures,
  );
}

type Shared = string | { dictionary: string; data: Buffer };

/**
 * Lays out a PDF: catalogue (1), page tree (2), shared objects (3…), then each
 * page and its content stream, with a correct cross-reference table.
 */
function assemble(pages: { content: string; resources: string }[], shared: Shared[]): Uint8Array {
  const objects: (string | Buffer)[] = [];
  const firstPage = 3 + shared.length;
  const pageIds = pages.map((_, i) => firstPage + i * 2);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  for (const item of shared) {
    objects.push(typeof item === "string" ? item : Buffer.concat([Buffer.from(`${item.dictionary}\nstream\n`), item.data, Buffer.from("\nendstream")]));
  }
  pages.forEach((page, i) => {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] /Resources ${page.resources} /Contents ${pageIds[i]! + 1} 0 R >>`,
    );
    objects.push(`<< /Length ${Buffer.byteLength(page.content)} >>\nstream\n${page.content}\nendstream`);
  });

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let length = parts[0]!.byteLength;
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(length);
    const body = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n")]);
    parts.push(body);
    length += body.byteLength;
  });
  const xref =
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return new Uint8Array(Buffer.concat(parts));
}
