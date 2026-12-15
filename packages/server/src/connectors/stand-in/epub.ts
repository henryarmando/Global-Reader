// A made-up EPUB for the stand-in Source: a few sections of numbered paragraphs,
// long enough to fill many pages, with one picture (after the third paragraph) and some active content that
// the file safety gate must strip (a script and an event handler).
import { strToU8, zipSync, type Zippable } from "fflate";

export interface DrawnEpub {
  title: string;
  author: string;
  chapter: number;
  /** A PNG to include as a picture in the first section. */
  picture: Uint8Array;
}

const WORDS = (
  "the lamp turned slowly over the grey water while the keeper wrote his almanac of tides and weather " +
  "gulls settled on the rail and the fog came in from the north carrying salt and the smell of rope " +
  "every night he counted the ships that passed and every morning he trimmed the wick and wiped the glass"
).split(" ");

const SECTIONS = 5;
const PARAGRAPHS = 24;

/** Paragraph text: starts with its own marker, "[2.14]", so each is easy to find. */
function paragraph(chapter: number, section: number, index: number): string {
  const words: string[] = [];
  const length = 55 + ((section * 7 + index * 13) % 40);
  for (let i = 0; i < length; i++) words.push(WORDS[(chapter * 31 + section * 17 + index * 11 + i * 3) % WORDS.length]!);
  const sentence = words.join(" ");
  return `[${section + 1}.${index + 1}] ${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}

function sectionXhtml(book: DrawnEpub, section: number): string {
  const paragraphs = Array.from({ length: PARAGRAPHS }, (_, i) => `<p>${paragraph(book.chapter, section, i)}</p>`);
  const extras =
    section === 0
      ? `<p onclick="document.body.textContent='A script ran'">` +
        `<img src="../images/lighthouse.png" alt="The lighthouse at dusk"/></p>` +
        `<script>document.body.insertAdjacentHTML("afterbegin", "<p>A script ran</p>")</script>`
      : "";
  return (
    `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n` +
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Part ${section + 1}</title></head><body>` +
    `<section><h2 id="part-${section + 1}">Part ${section + 1}</h2>${paragraphs.slice(0, 3).join("")}${extras}` +
    `${paragraphs.slice(3).join("")}</section></body></html>`
  );
}

export function drawEpub(book: DrawnEpub): Uint8Array {
  const items = Array.from({ length: SECTIONS }, (_, i) => `part-${i + 1}`);
  const opf =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">` +
    `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">stand-in-${book.chapter}</dc:identifier>` +
    `<dc:title>${book.title}</dc:title><dc:creator>${book.author}</dc:creator><dc:language>en</dc:language></metadata>` +
    `<manifest>` +
    items.map((id) => `<item id="${id}" href="text/${id}.xhtml" media-type="application/xhtml+xml"/>`).join("") +
    `<item id="picture" href="images/lighthouse.png" media-type="image/png"/>` +
    `</manifest><spine>` +
    items.map((id) => `<itemref idref="${id}"/>`).join("") +
    `</spine></package>`;
  const files: Zippable = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">` +
        `<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ),
    "OEBPS/content.opf": strToU8(opf),
    "OEBPS/images/lighthouse.png": book.picture,
  };
  items.forEach((id, i) => {
    files[`OEBPS/text/${id}.xhtml`] = strToU8(sectionXhtml(book, i));
  });
  return zipSync(files);
}
