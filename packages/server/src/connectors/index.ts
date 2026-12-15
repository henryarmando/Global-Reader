import type { Connector } from "./connector";
import { createGutenbergConnector } from "./gutenberg";
import { createStandardEbooksConnector } from "./standard-ebooks";
import { createStandInConnector } from "./stand-in";

/**
 * The Connectors the server registers at start-up: the real Sources, plus the
 * made-up stand-in unless GLOBAL_READER_STAND_IN=0.
 */
export function defaultConnectors(env: NodeJS.ProcessEnv = process.env): Connector[] {
  const connectors: Connector[] = [createStandardEbooksConnector(), createGutenbergConnector()];
  if (env.GLOBAL_READER_STAND_IN !== "0") connectors.push(createStandInConnector());
  return connectors;
}
