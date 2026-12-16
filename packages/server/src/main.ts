// Starts the Global Reader server. Configuration comes from the environment:
//   GLOBAL_READER_PASSPHRASE  required; unlocks the server for a new device
//   GLOBAL_READER_DATA_DIR    where the SQLite database and kept Source files live (default ./data)
//   GLOBAL_READER_APP_DIR     built app to serve (default packages/app/dist)
//   HOST, PORT                where to listen (default 127.0.0.1:8787)
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultConnectors } from "./connectors";
import { createServer } from "./server";

const passphrase = process.env.GLOBAL_READER_PASSPHRASE;
if (!passphrase) {
  console.error("Set GLOBAL_READER_PASSPHRASE to the passphrase that unlocks this server.");
  process.exit(1);
}

// This file runs as packages/server/src/main.ts (tsx) or packages/server/dist/main.mjs
// (the bundle `npm start` runs); both are three levels below the repository root.
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const dataDir = resolve(process.env.GLOBAL_READER_DATA_DIR ?? resolve(repoRoot, "data"));
const app = await createServer({
  passphrase,
  dataDir,
  appDir: resolve(process.env.GLOBAL_READER_APP_DIR ?? resolve(repoRoot, "packages/app/dist")),
  connectors: defaultConnectors(process.env, { dataDir }),
  logger: true,
});

await app.listen({ host: process.env.HOST ?? "127.0.0.1", port: Number(process.env.PORT ?? 8787) });
