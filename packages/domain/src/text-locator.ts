// A spot in the text of a Text Chapter that survives reflow: which section of
// the document (an EPUB spine item; plain text has one) and how many characters
// of that section's text come before the spot. It never depends on fonts, sizes
// or the screen, so the same locator finds the same words on any layout.

/** A reflow-proof spot in a Text Chapter. */
export interface TextLocator {
  /** 0-based index of the section in reading order. */
  section: number;
  /** Characters of the section's text before the spot. */
  offset: number;
}

/** The locator as stored in a Reading Position: "section:offset", e.g. "3:1250". */
export function formatTextLocator({ section, offset }: TextLocator): string {
  return `${section}:${offset}`;
}

/** Reads a stored locator, or undefined if it isn't one. */
export function parseTextLocator(text: string): TextLocator | undefined {
  const match = /^(\d+):(\d+)$/.exec(text);
  if (!match) return undefined;
  const section = Number(match[1]);
  const offset = Number(match[2]);
  return Number.isSafeInteger(section) && Number.isSafeInteger(offset) ? { section, offset } : undefined;
}
