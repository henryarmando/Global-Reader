import type { Connector } from "./connector";
import { createGutenbergConnector } from "./gutenberg";
import { createInternetArchiveComicsConnector } from "./internet-archive/comics";
import { createMangaDexConnector } from "./mangadex";
import { createStandardEbooksConnector } from "./standard-ebooks";
import { createStandInConnector } from "./stand-in";

/**
 * The Connectors the server registers at start-up: the real Sources, plus the
 * made-up stand-in unless GLOBAL_READER_STAND_IN=0. GLOBAL_READER_MANGADEX=0
 * drops MangaDex; GLOBAL_READER_INTERNET_ARCHIVE_COMICS=0 drops the Internet Archive comics.
 */
export function defaultConnectors(env: NodeJS.ProcessEnv = process.env): Connector[] {
  const connectors: Connector[] = [createStandardEbooksConnector(), createGutenbergConnector()];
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
