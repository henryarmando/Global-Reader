// Starts the server for browser tests: the built app, stand-in Connectors and
// a fresh data directory, unlocked with E2E_PASSPHRASE.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, createStandInConnector } from "@global-reader/server";
import { E2E_PASSPHRASE } from "./passphrase";

const appDir = resolve(fileURLToPath(new URL("../../packages/app/dist", import.meta.url)));
const app = await createServer({
  passphrase: E2E_PASSPHRASE,
  dataDir: mkdtempSync(join(tmpdir(), "global-reader-e2e-")),
  appDir,
  connectors: [createStandInConnector()],
});
await app.listen({ host: "127.0.0.1", port: Number(process.env.PORT) });
