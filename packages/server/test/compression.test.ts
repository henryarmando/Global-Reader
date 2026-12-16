// Test point 1: the server API, started with stand-in Connectors.
// Answers go compressed to a client that accepts it, and the streamed search
// still shows each Source's results as soon as it answers.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Connector, StandInCatalogue } from "../src/index";
import { createStandInConnector } from "../src/index";
import { readSearch } from "./support/search-stream";
import { startTestServer, type TestServer } from "./support/test-server";

const GZIP = { "accept-encoding": "gzip" };
const NONE = { "accept-encoding": "identity" };

let server: TestServer | undefined;
let appDir: string | undefined;
const heldGates: (() => void)[] = [];
afterEach(async () => {
  for (const release of heldGates.splice(0)) release();
  await server?.close();
  server = undefined;
  if (appDir) rmSync(appDir, { recursive: true, force: true });
  appDir = undefined;
});

describe("compression", () => {
  it("sends the app shell compressed when the browser accepts it", async () => {
    appDir = mkdtempSync(join(tmpdir(), "global-reader-app-"));
    const shell = `<!doctype html><title>Global Reader</title>${"<p>shell</p>".repeat(400)}`;
    writeFileSync(join(appDir, "index.html"), shell);
    server = await startTestServer({ appDir });

    const compressed = await server.fetch("/", { headers: GZIP });
    expect(compressed.headers.get("content-encoding")).toBe("gzip");
    expect(await compressed.text()).toBe(shell);

    const plain = await server.fetch("/", { headers: NONE });
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(await plain.text()).toBe(shell);
  });

  it("sends JSON answers compressed when the client accepts it", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const found = await readSearch(await server.fetch("/api/search?q=many%20rivers", { token })).final();
    const titleId = found.titles.find((t) => t.title === "Many Rivers")!.id;
    const path = `/api/titles/${titleId}/chapters?sort=oldest`;

    const compressed = await server.fetch(path, { token, headers: GZIP });
    expect(compressed.headers.get("content-encoding")).toBe("gzip");
    const plain = await server.fetch(path, { token, headers: NONE });
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(await compressed.json()).toEqual(await plain.json());
  });

  it("streams search compressed, showing each Source's results as soon as it answers", async () => {
    const slow = heldBack(createStandInConnector({ catalogue: catalogue("slow", "Persuasion") }));
    server = await startTestServer({
      connectors: [slow.connector, createStandInConnector({ catalogue: catalogue("fast", "Emma") })],
    });
    const token = await server.logIn();

    const res = await server.fetch("/api/search?q=austen", { token, headers: GZIP });
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const search = readSearch(res);

    const early = await search.until((p) => p.titles.length > 0);
    expect(early.done).toBe(false);
    expect(early.titles.map((t) => t.title)).toEqual(["Emma"]);

    slow.release();
    const final = await search.final();
    expect(final.done).toBe(true);
    expect(final.titles.map((t) => t.title).sort()).toEqual(["Emma", "Persuasion"]);
  });
});

/** A Connector whose search answers only when the test says so. */
function heldBack(connector: Connector) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  heldGates.push(release);
  const held: Connector = {
    ...connector,
    async search(query, signal) {
      await gate;
      return connector.search(query, signal);
    },
  };
  return { connector: held, release };
}

function catalogue(id: string, title: string): StandInCatalogue {
  return {
    source: { id, name: id },
    mediaTypes: ["Book"],
    listings: [
      {
        id: `${id}-1`,
        title,
        alternateTitles: [],
        mediaType: "Book",
        authors: ["Jane Austen"],
        contentRating: "Safe",
        genres: [],
        status: "Completed",
      },
    ],
    releases: [],
    contents: {},
  };
}
