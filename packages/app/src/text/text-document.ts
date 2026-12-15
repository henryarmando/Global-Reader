// Opens a Text Chapter's file (an EPUB or plain text, as the server's file
// safety gate passed it; a PDF opens with openPdf in ../pdf/pdf-document.ts) into sections of markup in reading order. The text
// reader shows them; Swift Reading can read their text. A Reading Position's
// text locator counts characters of a section's `text` (see @global-reader/domain).
import type { TextChapterContent } from "@global-reader/domain";
import { strFromU8, unzipSync } from "fflate";

export interface TextSection {
  /** The section's content: an element whose children are the markup to show. Never put it in a document with scripts. */
  content: Element;
  /** The section's text: what locator offsets count. Equal to `content.textContent`. */
  text: string;
}

export interface TextDocument {
  sections: TextSection[];
  /** Frees the pictures' object URLs. */
  dispose(): void;
}

export class UnreadableTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreadableTextError";
  }
}

/** Opens a text document; throws UnreadableTextError for a format the reader can't show. */
export function openTextDocument(bytes: Uint8Array, format: TextChapterContent["format"]): TextDocument {
  if (format === "text") return plainText(new TextDecoder().decode(bytes));
  if (format === "epub") return epub(bytes);
  // A PDF opens asynchronously into the same shape: see openPdf in ../pdf/pdf-document.ts.
  throw new UnreadableTextError("PDFs open with openPdf, not here.");
}

function plainText(text: string): TextDocument {
  const doc = document.implementation.createHTMLDocument("");
  const content = doc.createElement("div");
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    if (block.trim() === "") continue;
    const p = doc.createElement("p");
    p.textContent = block.trim();
    content.append(p);
  }
  return { sections: [section(content)], dispose() {} };
}

function section(content: Element): TextSection {
  return { content, text: content.textContent ?? "" };
}

// ---- EPUB ----

/** Elements never shown: the gate strips active content already; this keeps out what's left of it and styles. */
const DROPPED = "script, style, link, meta, base, iframe, object, embed, form, input, button, select, textarea";

function epub(bytes: Uint8Array): TextDocument {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new UnreadableTextError("This EPUB can't be opened.");
  }
  const read = (path: string) => (files[path] ? strFromU8(files[path]) : undefined);
  const parse = (path: string, type: DOMParserSupportedType = "application/xml") => {
    const text = read(path);
    if (text === undefined) return undefined;
    const doc = new DOMParser().parseFromString(text, type);
    return doc.querySelector("parsererror") ? undefined : doc;
  };

  const container = parse("META-INF/container.xml");
  const opfPath = container?.querySelector("rootfile")?.getAttribute("full-path");
  const opf = opfPath ? parse(opfPath) : undefined;
  if (!opfPath || !opf) throw new UnreadableTextError("This EPUB has no table of contents.");

  const manifest = new Map<string, { path: string; type: string }>();
  for (const item of opf.querySelectorAll("manifest > item")) {
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (id && href) manifest.set(id, { path: resolve(opfPath, href), type: item.getAttribute("media-type") ?? "" });
  }

  const urls = new Map<string, string>();
  const objectUrl = (path: string) => {
    if (!urls.has(path)) {
      const data = files[path];
      if (!data) return undefined;
      const type = [...manifest.values()].find((m) => m.path === path)?.type || "application/octet-stream";
      urls.set(path, URL.createObjectURL(new Blob([new Uint8Array(data)], { type })));
    }
    return urls.get(path);
  };

  const holder = document.implementation.createHTMLDocument("");
  const sections: TextSection[] = [];
  for (const ref of opf.querySelectorAll("spine > itemref")) {
    if (ref.getAttribute("linear") === "no") continue;
    const item = manifest.get(ref.getAttribute("idref") ?? "");
    if (!item) continue;
    const doc =
      parse(item.path, "application/xhtml+xml") ?? (read(item.path) !== undefined ? parse(item.path, "text/html") : undefined);
    const body = doc?.querySelector("body");
    if (!body) continue;
    const content = holder.importNode(body, true) as Element;
    const wrapper = holder.createElement("div");
    wrapper.append(...content.childNodes);
    cleanUp(wrapper, item.path, objectUrl);
    sections.push(section(wrapper));
  }
  if (sections.length === 0) throw new UnreadableTextError("This EPUB has no text to show.");
  return {
    sections,
    dispose() {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    },
  };
}

/** Drops what is never shown, points pictures at their files and keeps links inside the book. */
function cleanUp(root: Element, basePath: string, objectUrl: (path: string) => string | undefined): void {
  for (const element of root.querySelectorAll(DROPPED)) element.remove();
  for (const element of root.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) {
      if (attribute.name.toLowerCase().startsWith("on")) element.removeAttribute(attribute.name);
    }
  }
  for (const img of root.querySelectorAll("img")) {
    const src = img.getAttribute("src");
    const url = src && isLocal(src) ? objectUrl(resolve(basePath, src)) : undefined;
    img.removeAttribute("srcset");
    if (url) img.setAttribute("src", url);
    else img.removeAttribute("src");
  }
  // SVG pictures use xlink:href / href on <image>.
  for (const image of root.querySelectorAll("image")) {
    for (const name of ["href", "xlink:href"]) {
      const href = image.getAttribute(name);
      if (href === null) continue;
      const url = isLocal(href) ? objectUrl(resolve(basePath, href)) : undefined;
      if (url) image.setAttribute(name, url);
      else image.removeAttribute(name);
    }
  }
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")!;
    // Links into the book go to the element they name; the reader handles them. Links out are kept as text.
    const hash = href.indexOf("#");
    if (isLocal(href) && hash >= 0) a.setAttribute("data-target", href.slice(hash + 1));
    a.removeAttribute("href");
    a.setAttribute("role", "link");
  }
}

function isLocal(url: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("//");
}

/** Resolves a relative path against the file it appears in, within the EPUB. */
function resolve(from: string, relative: string): string {
  const path = decodeURIComponent(relative.split(/[?#]/)[0] ?? "");
  const parts = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return parts.join("/");
}
