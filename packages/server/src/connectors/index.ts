import type { Connector } from "./connector";
import { createGutenbergConnector } from "./gutenberg";
import { createInternetArchiveComicsConnector } from "./internet-archive/comics";
import { createMangaDexConnector } from "./mangadex";
import { createOpenLibraryConnector } from "./open-library";
import { createStandardEbooksConnector } from "./standard-ebooks";
import { createStandInConnector } from "./stand-in";
import { createWikisourceConnector } from "./wikisource";

/**
 * The Connectors the server registers at start-up: the real Sources, plus the
 * made-up stand-in unless GLOBAL_READER_STAND_IN=0. GLOBAL_READER_MANGADEX=0
 * drops MangaDex; GLOBAL_READER_INTERNET_ARCHIVE_COMICS=0 drops the Internet Archive comics;
 * GLOBAL_READER_WIKISOURCE=0 drops Wikisource; GLOBAL_READER_OPEN_LIBRARY=0 drops Open Library.
 * GLOBAL_READER_CONTACT, when set, is the contact Wikimedia's User-Agent policy asks for, and
 * is sent to Open Library and archive.org too.
 * With a data directory, Connectors that keep files (Project Gutenberg's catalogue) keep them there.
 */
export function defaultConnectors(
  env: NodeJS.ProcessEnv = process.env,
  { dataDir }: { dataDir?: string } = {},
): Connector[] {
  const contact = env.GLOBAL_READER_CONTACT?.trim() || undefined;
  const connectors: Connector[] = [createStandardEbooksConnector(), createGutenbergConnector({ dataDir })];
  if (env.GLOBAL_READER_WIKISOURCE !== "0") connectors.push(createWikisourceConnector({ contact }));
  if (env.GLOBAL_READER_OPEN_LIBRARY !== "0") connectors.push(createOpenLibraryConnector({ contact }));
  if (env.GLOBAL_READER_INTERNET_ARCHIVE_COMICS !== "0") connectors.push(createInternetArchiveComicsConnector());
  if (env.GLOBAL_READER_STAND_IN !== "0") connectors.push(createStandInConnector());
  if (env.GLOBAL_READER_MANGADEX !== "0") {
    const excludedGroups = (env.GLOBAL_READER_MANGADEX_EXCLUDED_GROUPS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    connectors.push(createMangaDexConnector({ excludedGroups }));
  }
  return connectors;
}
