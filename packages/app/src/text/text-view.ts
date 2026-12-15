// Lays a TextDocument out inside the reader's sandboxed frame, as pages (CSS
// columns, one screen wide) or as one scrolling column, and maps between what
// is on screen and reflow-proof text locators. The view keeps an anchor, the
// locator of the spot I am reading; any re-layout (new settings, a resized
// window, fonts or pictures arriving) shows the anchor again, so I never lose
// my place. Only my own navigation moves the anchor.
import type { TextLocator, TextReaderSettings } from "@global-reader/domain";
import literata400 from "@fontsource/literata/files/literata-latin-400-normal.woff2?url";
import literata400Italic from "@fontsource/literata/files/literata-latin-400-italic.woff2?url";
import literata600 from "@fontsource/literata/files/literata-latin-600-normal.woff2?url";
import atkinson400 from "@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2?url";
import atkinson400Italic from "@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-italic.woff2?url";
import atkinson700 from "@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2?url";
import type { TextDocument } from "./text-document";

/** The frame's starting document. It holds no scripts, and the frame's sandbox forbids them anyway. */
export const FRAME_SKELETON = `<!doctype html><html><head><meta charset="utf-8"><style id="fonts"></style><style id="settings"></style></head><body><main></main></body></html>`;

/** Where I am in the current layout. */
export interface TextWhere {
  /** 1-based. */
  page: number;
  pageCount: number;
  atEnd: boolean;
}

const FONT_FAMILIES: Record<TextReaderSettings["font"], string> = {
  Literata: `"Literata", Georgia, serif`,
  "Atkinson Hyperlegible": `"Atkinson Hyperlegible", system-ui, sans-serif`,
  Georgia: `Georgia, "Times New Roman", serif`,
  "System sans-serif": `system-ui, -apple-system, "Segoe UI", sans-serif`,
};

const THEMES: Record<TextReaderSettings["theme"], { paper: string; ink: string; link: string }> = {
  light: { paper: "#fbf7ef", ink: "#221f1c", link: "#7a4a2b" },
  sepia: { paper: "#f1e4c8", ink: "#4a3a28", link: "#7a4a2b" },
  dark: { paper: "#141210", ink: "#ddd4c6", link: "#d9a47a" },
};

export const THEME_PAPER = (theme: TextReaderSettings["theme"]) => THEMES[theme].paper;

const FONT_FACES = [
  ["Literata", literata400, 400, "normal"],
  ["Literata", literata400Italic, 400, "italic"],
  ["Literata", literata600, 600, "normal"],
  ["Atkinson Hyperlegible", atkinson400, 400, "normal"],
  ["Atkinson Hyperlegible", atkinson400Italic, 400, "italic"],
  ["Atkinson Hyperlegible", atkinson700, 700, "normal"],
] as const;

function settingsCss(s: TextReaderSettings): string {
  const theme = THEMES[s.theme];
  const common = `
    :root { color-scheme: ${s.theme === "dark" ? "dark" : "light"}; font-size: ${s.textSize}px; }
    html, body { margin: 0; background: ${theme.paper}; color: ${theme.ink}; }
    body { font-family: ${FONT_FAMILIES[s.font]}; line-height: ${s.lineSpacing}; overflow-wrap: break-word; hyphens: auto; }
    p { margin: 0 0 0.8em; }
    h1, h2, h3, h4, h5, h6 { line-height: 1.25; break-after: avoid; }
    img, svg, video { max-width: 100%; height: auto; break-inside: avoid; }
    [role="link"] { color: ${theme.link}; text-decoration: underline; cursor: pointer; }
    [data-section] + [data-section] { break-before: column; }
  `;
  if (s.mode === "paged") {
    return `${common}
      html { height: 100%; overflow: hidden; }
      body {
        box-sizing: border-box; height: 100vh; padding: 1.25em ${s.margins}em;
        column-width: calc(100vw - ${2 * s.margins}em); column-gap: ${2 * s.margins}em; column-fill: auto;
      }
      img, svg, video { max-height: calc(100vh - 2.5em); object-fit: contain; }
    `;
  }
  return `${common}
    html { overflow-y: auto; overflow-x: hidden; }
    body { box-sizing: border-box; padding: 1.25em ${s.margins}em 40vh; }
    main { max-width: 40em; margin: 0 auto; }
    [data-section] + [data-section] { margin-top: 3em; }
  `;
}

interface TextNodeEntry {
  node: Text;
  section: number;
  /** Characters of the section's text before this node. */
  start: number;
}

export class TextView {
  readonly #doc: Document;
  readonly #nodes: TextNodeEntry[] = [];
  /** Nodes with something to see, for searching the screen. */
  readonly #visibleNodes: TextNodeEntry[];
  readonly #sections: HTMLElement[] = [];
  /** Characters of text in each section. */
  readonly #sectionLengths: number[] = [];
  #settings: TextReaderSettings;
  #anchor: TextLocator;
  /** Where I last put the scroll position myself, so my own scrolling isn't taken as the reader's. */
  #placedAt = { left: Number.NaN, top: Number.NaN };

  constructor(doc: Document, text: TextDocument, settings: TextReaderSettings, anchor: TextLocator) {
    this.#doc = doc;
    this.#settings = settings;
    this.#anchor = anchor;
    doc.getElementById("fonts")!.textContent = FONT_FACES.map(
      ([family, url, weight, style]) =>
        `@font-face { font-family: "${family}"; src: url("${new URL(url, location.href).href}") format("woff2"); font-weight: ${weight}; font-style: ${style}; font-display: block; }`,
    ).join("\n");
    const main = doc.querySelector("main")!;
    text.sections.forEach((section, index) => {
      const wrapper = doc.createElement("div");
      wrapper.dataset.section = String(index);
      wrapper.append(doc.importNode(section.content, true));
      main.append(wrapper);
      this.#sections.push(wrapper);
      const walker = doc.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
      let start = 0;
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        this.#nodes.push({ node, section: index, start });
        start += node.data.length;
      }
      this.#sectionLengths.push(start);
    });
    this.#visibleNodes = this.#nodes.filter((entry) => entry.node.data.trim() !== "");
    this.#applySettings();
  }

  get anchor(): TextLocator {
    return this.#anchor;
  }

  /** How far through the text the anchor is, from 0 to 1, by characters. */
  get progress(): number {
    const total = this.#sectionLengths.reduce((sum, n) => sum + n, 0);
    if (total === 0) return 0;
    const { section, offset } = this.#anchor;
    const before = this.#sectionLengths.slice(0, section).reduce((sum, n) => sum + n, 0);
    return Math.min(1, (before + Math.min(offset, this.#sectionLengths[section] ?? 0)) / total);
  }

  get settings(): TextReaderSettings {
    return this.#settings;
  }

  setSettings(settings: TextReaderSettings): void {
    this.#settings = settings;
    this.#applySettings();
  }

  /** Lays the text out again for the frame as it is now and shows the anchor. */
  relayout(): void {
    this.#show(this.#anchor);
  }

  /** Moves to a spot and makes it the anchor. */
  goTo(locator: TextLocator): void {
    this.#anchor = locator;
    this.#show(locator);
  }

  /** Moves to an element in the text, as a link into the book does. */
  goToElement(element: Element): void {
    const entry = this.#nodes.find((e) => element.compareDocumentPosition(e.node) & Node.DOCUMENT_POSITION_CONTAINED_BY);
    if (entry) this.goTo({ section: entry.section, offset: entry.start });
  }

  /** Turns pages (paged mode); the anchor becomes the start of the new page. */
  turn(by: number): void {
    const { page, pageCount } = this.where();
    const target = Math.max(1, Math.min(pageCount, page + by));
    if (target === page) return;
    this.#scroller.scrollLeft = (target - 1) * this.#pageWidth;
    this.#placedAt = { left: this.#scroller.scrollLeft, top: this.#scroller.scrollTop };
    this.#anchor = this.#locatorOnScreen();
  }

  /**
   * After the frame scrolled: true when it was the reader (not the view
   * placing the anchor), in which case the anchor follows what's on screen.
   */
  scrolled(): boolean {
    const { scrollLeft, scrollTop } = this.#scroller;
    if (Math.abs(scrollLeft - this.#placedAt.left) < 2 && Math.abs(scrollTop - this.#placedAt.top) < 2) return false;
    this.#anchor = this.#locatorOnScreen();
    this.#placedAt = { left: scrollLeft, top: scrollTop };
    return true;
  }

  where(): TextWhere {
    const scroller = this.#scroller;
    if (this.#settings.mode === "paged") {
      const width = this.#pageWidth;
      const pageCount = Math.max(1, Math.round(scroller.scrollWidth / width));
      const page = Math.min(pageCount, Math.round(scroller.scrollLeft / width) + 1);
      return { page, pageCount, atEnd: page === pageCount };
    }
    const height = this.#pageHeight;
    const pageCount = Math.max(1, Math.ceil(scroller.scrollHeight / height));
    const atEnd = scroller.scrollTop + height >= scroller.scrollHeight - 2;
    const page = atEnd ? pageCount : Math.min(pageCount, Math.floor(scroller.scrollTop / height) + 1);
    return { page, pageCount, atEnd };
  }

  get #scroller(): Element {
    return this.#doc.scrollingElement ?? this.#doc.documentElement;
  }

  get #pageWidth(): number {
    return this.#doc.documentElement.clientWidth || 1;
  }

  get #pageHeight(): number {
    return this.#doc.documentElement.clientHeight || 1;
  }

  #applySettings(): void {
    this.#doc.getElementById("settings")!.textContent = settingsCss(this.#settings);
    this.#show(this.#anchor);
  }

  /** Scrolls so the spot is on screen: on its page, or at the top of the screen. */
  #show(locator: TextLocator): void {
    const rect = this.#rectOf(locator);
    const scroller = this.#scroller;
    if (this.#settings.mode === "paged") {
      scroller.scrollTop = 0;
      const width = this.#pageWidth;
      scroller.scrollLeft = rect ? Math.floor((rect.left + scroller.scrollLeft + 1) / width) * width : 0;
    } else {
      scroller.scrollLeft = 0;
      const gap = (this.#settings.textSize * (this.#settings.lineSpacing - 1)) / 2 + 2;
      scroller.scrollTop = rect ? Math.max(0, rect.top + scroller.scrollTop - gap) : 0;
    }
    this.#placedAt = { left: scroller.scrollLeft, top: scroller.scrollTop };
  }

  #rectOf({ section, offset }: TextLocator): DOMRect | undefined {
    let entry: TextNodeEntry | undefined;
    for (const e of this.#nodes) {
      if (e.section > section) break;
      if (e.section === section && e.start <= offset) entry = e;
      if (e.section < section) entry = e;
    }
    if (!entry || entry.section !== section) {
      // A section with no text (a picture alone), or past the last one.
      return (this.#sections[Math.min(section, this.#sections.length - 1)] ?? undefined)?.getBoundingClientRect();
    }
    const range = this.#doc.createRange();
    const at = Math.min(Math.max(0, offset - entry.start), entry.node.data.length);
    range.setStart(entry.node, at);
    range.setEnd(entry.node, Math.min(at + 1, entry.node.data.length));
    const rects = range.getClientRects();
    return rects[0] ?? range.getBoundingClientRect();
  }

  /** Whether a box on screen is at or past the start of what's showing. */
  #reached(rect: DOMRect): boolean {
    return this.#settings.mode === "paged" ? rect.right > 1 : rect.bottom > 1;
  }

  /** The first character showing: top-left of the page, or of the screen when scrolling. */
  #locatorOnScreen(): TextLocator {
    const nodes = this.#visibleNodes;
    const range = this.#doc.createRange();
    const lastRect = (entry: TextNodeEntry) => {
      range.selectNodeContents(entry.node);
      const rects = range.getClientRects();
      return rects[rects.length - 1];
    };
    // The first node that reaches the screen: nodes run in reading order, so search by halves.
    let low = 0;
    let high = nodes.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      const rect = lastRect(nodes[mid]!);
      if (rect && this.#reached(rect)) high = mid;
      else low = mid + 1;
    }
    const entry = nodes[low];
    if (!entry) return this.#anchor;
    // Then its first character that does.
    let first = 0;
    let last = entry.node.data.length - 1;
    while (first < last) {
      const mid = (first + last) >> 1;
      range.setStart(entry.node, mid);
      range.setEnd(entry.node, mid + 1);
      const rect = range.getClientRects()[0];
      if (rect && this.#reached(rect)) last = mid;
      else first = mid + 1;
    }
    return { section: entry.section, offset: entry.start + first };
  }
}
