// The server for browser tests: the built app, stand-in Connectors and a
// fresh data directory, unlocked with E2E_PASSPHRASE. The stand-in Press is a
// second made-up Source with one Book, so a Title can have editions on two Sources.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, createStandInConnector, type StandInCatalogue } from "@global-reader/server";
import pressCatalogue from "./press-catalogue.json" with { type: "json" };
import { E2E_PASSPHRASE } from "./passphrase";

const appDir = resolve(fileURLToPath(new URL("../../packages/app/dist", import.meta.url)));

/** Starts a server with nothing read, saved or set yet; port 0 picks a free port. */
export async function startServer(port: number): Promise<{ url: string; close: () => Promise<void> }> {
  const dataDir = mkdtempSync(join(tmpdir(), "global-reader-e2e-"));
  const press = createStandInConnector({ catalogue: pressCatalogue as StandInCatalogue });
  const app = await createServer({ passphrase: E2E_PASSPHRASE, dataDir, appDir, connectors: [createStandInConnector(), press] });
  const url = await app.listen({ host: "127.0.0.1", port });
  return {
    url,
    close: async () => {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
