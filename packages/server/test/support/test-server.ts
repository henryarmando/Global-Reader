import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, createStandInConnector, type Clock, type Connector, type FileLimits } from "../../src/index";

export interface TestServerOptions {
  passphrase?: string;
  /**
   * Defaults to one stand-in Connector with its built-in Listings. A function is called on
   * every start with the data directory, for Connectors that keep files there.
   */
  connectors?: Connector[] | ((dataDir: string) => Connector[]);
  /** Limits for the file safety gate; defaults to the server's. */
  fileLimits?: Partial<FileLimits>;
  /** How long before a Source counts as "still searching"; defaults to the server's own. */
  stillSearchingAfterMs?: number;
  /** Most bytes of unpacked comic book archive pages kept; defaults to the server's. */
  comicCacheBytes?: number;
  /** The server's clock (how long it keeps a Listing's Releases); defaults to the system clock. */
  clock?: Clock;
  /** A data directory the test owns (and removes), e.g. to start on a database left by an older version. */
  dataDir?: string;
  /** A built app to serve at "/"; none by default. */
  appDir?: string;
}

export interface FetchOptions {
  method?: string;
  token?: string;
  json?: unknown;
  /** Extra request headers, e.g. accept-encoding. */
  headers?: Record<string, string>;
}

export interface TestServer {
  url: string;
  fetch(path: string, options?: FetchOptions): Promise<Response>;
  /**
   * Settles once the server has begun handling `count` more requests from now (each one's route
   * handler has run as far as it can without waiting on anything outside), so a test can hold a
   * Source's answer until requests sent together have all arrived.
   */
  arrivals(count: number): Promise<void>;
  /** Logs in with the server's passphrase and returns the device token. */
  logIn(): Promise<string>;
  /** Stops the server and starts a new one on the same data directory. */
  restart(): Promise<TestServer>;
  close(): Promise<void>;
}

export async function startTestServer(options: TestServerOptions = {}): Promise<TestServer> {
  if (options.dataDir) return start(options.dataDir, options, false);
  const dataDir = mkdtempSync(join(tmpdir(), "global-reader-test-"));
  return start(dataDir, options, true);
}

async function start(
  dataDir: string,
  options: TestServerOptions,
  ownsDataDir: boolean,
): Promise<TestServer> {
  const passphrase = options.passphrase ?? "test passphrase";
  const app = await createServer({
    passphrase,
    dataDir,
    connectors:
      typeof options.connectors === "function"
        ? options.connectors(dataDir)
        : (options.connectors ?? [createStandInConnector()]),
    fileLimits: options.fileLimits,
    search: { stillSearchingAfterMs: options.stillSearchingAfterMs },
    clock: options.clock,
    comicCacheBytes: options.comicCacheBytes,
    appDir: options.appDir,
  });
  let handled = 0;
  const waiting: { count: number; resolve: () => void }[] = [];
  app.addHook("preHandler", async () => {
    handled++;
    for (const w of waiting.filter((w) => handled >= w.count)) {
      waiting.splice(waiting.indexOf(w), 1);
      // Once the handler has run as far as it can without waiting on anything outside.
      setImmediate(w.resolve);
    }
  });
  const url = await app.listen({ host: "127.0.0.1", port: 0 });

  const server: TestServer = {
    url,
    fetch(path, { method = "GET", token, json, headers: extra } = {}) {
      const headers: Record<string, string> = { ...extra };
      if (token) headers.authorization = `Bearer ${token}`;
      if (json !== undefined) headers["content-type"] = "application/json";
      return fetch(url + path, {
        method,
        headers,
        body: json === undefined ? undefined : JSON.stringify(json),
      });
    },
    arrivals(count) {
      return new Promise((resolve) => waiting.push({ count: handled + count, resolve }));
    },
    async logIn() {
      const res = await server.fetch("/api/session", { method: "POST", json: { passphrase } });
      if (res.status !== 201) throw new Error(`log in failed: ${res.status}`);
      return ((await res.json()) as { token: string }).token;
    },
    async restart() {
      await app.close();
      return start(dataDir, options, ownsDataDir);
    },
    async close() {
      await app.close();
      if (ownsDataDir) rmSync(dataDir, { recursive: true, force: true });
    },
  };
  return server;
}
