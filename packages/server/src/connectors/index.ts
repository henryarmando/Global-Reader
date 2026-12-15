import type { Connector } from "./connector";
import { createGutenbergConnector } from "./gutenberg";
import { createStandInConnector } from "./stand-in";

/**
 * The Connectors the server registers at start-up.
 * Set GLOBAL_READER_STAND_IN=0 to drop the made-up stand-in Source, and
 * GLOBAL_READER_GUTENBERG=0 to drop Project Gutenberg.
 */
export function defaultConnectors(env: NodeJS.ProcessEnv = process.env): Connector[] {
  const connectors: Connector[] = [];
  if (env.GLOBAL_READER_STAND_IN !== "0") connectors.push(createStandInConnector());
  if (env.GLOBAL_READER_GUTENBERG !== "0") connectors.push(createGutenbergConnector());
  return connectors;
}
