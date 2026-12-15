import type { Connector } from "./connector";
import { createMangaDexConnector } from "./mangadex";
import { createStandInConnector } from "./stand-in";

/**
 * The Connectors the server registers at start-up.
 * Set GLOBAL_READER_STAND_IN=0 to drop the made-up stand-in Source, and
 * GLOBAL_READER_MANGADEX=0 to drop MangaDex.
 */
export function defaultConnectors(env: NodeJS.ProcessEnv = process.env): Connector[] {
  const connectors: Connector[] = [];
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
