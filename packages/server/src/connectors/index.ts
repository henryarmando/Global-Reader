import type { Connector } from "./connector";
import { createStandInConnector } from "./stand-in";

/**
 * The Connectors the server registers at start-up.
 * Until real Sources land (MangaDex, Project Gutenberg, Standard Ebooks),
 * only the stand-in is registered. Set GLOBAL_READER_STAND_IN=0 to drop it.
 */
export function defaultConnectors(env: NodeJS.ProcessEnv = process.env): Connector[] {
  const connectors: Connector[] = [];
  if (env.GLOBAL_READER_STAND_IN !== "0") connectors.push(createStandInConnector());
  return connectors;
}
