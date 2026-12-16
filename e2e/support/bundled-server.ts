// The server as people run it: `npm start` from the repository root, which runs
// the prebuilt server bundle (`npm run build` makes it). No app or data directory
// is given, except a fresh data directory, so the bundle finds the built app itself.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { E2E_PASSPHRASE } from "./passphrase";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export async function startBundledServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const dataDir = mkdtempSync(join(tmpdir(), "global-reader-e2e-bundle-"));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GLOBAL_READER_PASSPHRASE: E2E_PASSPHRASE,
    GLOBAL_READER_DATA_DIR: dataDir,
    HOST: "127.0.0.1",
    PORT: "0",
    // Only the stand-in among the Sources that can be turned off; nothing here searches.
    GLOBAL_READER_WIKISOURCE: "0",
    GLOBAL_READER_OPEN_LIBRARY: "0",
    GLOBAL_READER_INTERNET_ARCHIVE_COMICS: "0",
    GLOBAL_READER_MANGADEX: "0",
  };
  delete env.GLOBAL_READER_APP_DIR;
  const child = spawn("npm", ["start"], {
    cwd: repoRoot,
    detached: true, // its own process group, so closing stops npm and the server under it
    stdio: ["ignore", "pipe", "pipe"],
    env,
  });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  let output = "";
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server did not start:\n${output}`)), 30_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const listening = /Server listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if (listening) {
        clearTimeout(timer);
        resolve(listening[1]!);
      }
    };
    child.stdout!.on("data", read);
    child.stderr!.on("data", read);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`the server stopped (${code}):\n${output}`));
    });
  });
  return {
    url,
    close: async () => {
      process.kill(-child.pid!, "SIGTERM");
      await exited;
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
