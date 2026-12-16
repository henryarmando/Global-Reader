// Project Gutenberg's catalogue (78,000 books) is kept in the data directory and read
// without holding up the rest of the server: a restart doesn't download it again, and
// other Sources answer while it loads.
import type { SearchProgress } from "@global-reader/domain";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGutenbergConnector, createStandInConnector, type Clock } from "../src/index";
import { readSearch } from "./support/search-stream";
import { startTestServer, type TestServer } from "./support/test-server";
import { searchTitles } from "./support/titles";
import { replayFetch } from "./connectors/gutenberg/replay";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const isCatalogue = (url: string) => url.endsWith("pg_catalog.csv.gz");
const DAY = 24 * 60 * 60 * 1000;

/** A clock the test moves by hand; sleeping (the rate limit) costs no time. */
function handClock(): Clock & { pass(ms: number): void } {
  let now = 1_000_000;
  return { now: () => now, sleep: async (ms) => void (now += ms), pass: (ms) => void (now += ms) };
}

/** The saved responses, with the catalogue download held back until the test lets it go. */
function heldCatalogue() {
  const replay = replayFetch();
  const requests: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requests.push(String(input));
    if (isCatalogue(String(input))) await gate;
    return replay(input, init);
  }) as typeof globalThis.fetch;
  return { fetch, requests, release };
}

/**
 * A catalogue as large as Gutenberg's (made up, in its real format), sent all at once; the
 * test learns when the last of it has been read.
 */
function largeCatalogue() {
  const rows = ["Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves"];
  for (let id = 1; id <= 80_000; id++) {
    rows.push(
      `${id},Text,2001-01-01,"Volume ${id}: a ""made-up"" book, for testing",en,"Writer, Some, 1800-1880",` +
        `Fiction -- Testing; Science fiction,PR,Category: Novels; Category: Adventure`,
    );
  }
  const gz = gzipSync(rows.join("\n"));
  const state = { allSent: false };
  const fetch = (async (input: string | URL | Request) => {
    if (!isCatalogue(String(input))) return new Response("Not Found", { status: 404 });
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(gz.subarray(offset, offset + 64 * 1024));
        offset += 64 * 1024;
        if (offset >= gz.length) {
          state.allSent = true;
          controller.close();
        }
      },
    });
    return new Response(body, { headers: { "Content-Type": "application/gzip" } });
  }) as typeof globalThis.fetch;
  return { fetch, state };
}

const gutenbergState = (p: SearchProgress) => p.sources.find((s) => s.source.id === "gutenberg")?.state;
const sourcesOf = (p: SearchProgress) => p.titles.flatMap((t) => t.listings.map((l) => l.sourceId));

describe("the Project Gutenberg catalogue", () => {
  it("is kept in the data directory, so a restart doesn't download it again", async () => {
    const fetch = replayFetch();
    const clock = handClock();
    server = await startTestServer({
      connectors: (dataDir) => [createGutenbergConnector({ fetch, clock, dataDir })],
      clock,
    });
    let token = await server.logIn();
    expect((await searchTitles(server, token, "frankenstein")).some((t) => t.listings.some((l) => l.id === "84"))).toBe(true);

    server = await server.restart();
    token = await server.logIn();
    expect((await searchTitles(server, token, "frankenstein")).some((t) => t.listings.some((l) => l.id === "84"))).toBe(true);
    expect(fetch.requests.filter(isCatalogue)).toHaveLength(1);
  });

  it("still answers, from memory, when the data directory can't be written to", async () => {
    const fetch = replayFetch();
    server = await startTestServer({
      connectors: (dataDir) => {
        // Where the catalogue would be kept is taken by a file, so nothing can be saved there.
        writeFileSync(join(dataDir, "gutenberg"), "not a directory");
        return [createGutenbergConnector({ fetch, clock: handClock(), dataDir })];
      },
    });
    const token = await server.logIn();
    expect((await searchTitles(server, token, "frankenstein")).some((t) => t.listings.some((l) => l.id === "84"))).toBe(true);
    // Kept in memory: asking again doesn't download it again.
    expect((await searchTitles(server, token, "frankenstein")).some((t) => t.listings.some((l) => l.id === "84"))).toBe(true);
    expect(fetch.requests.filter(isCatalogue)).toHaveLength(1);
  });

  it("lets other Sources answer while it is still downloading", async () => {
    const held = heldCatalogue();
    server = await startTestServer({
      connectors: (dataDir) => [createGutenbergConnector({ fetch: held.fetch, dataDir }), createStandInConnector()],
    });
    const token = await server.logIn();
    const search = readSearch(await server.fetch("/api/search?q=pride", { token }));

    const early = await search.until((p) => sourcesOf(p).includes("stand-in"));
    expect(gutenbergState(early)).toBe("searching");
    expect(early.done).toBe(false);

    held.release();
    const final = await search.final();
    expect(gutenbergState(final)).toBe("answered");
    expect(sourcesOf(final)).toContain("gutenberg");
  });

  it("answers from the kept copy when it is a week old, and downloads a new one in the background", async () => {
    const clock = handClock();
    let fetch: typeof globalThis.fetch = replayFetch();
    server = await startTestServer({
      connectors: (dataDir) => [createGutenbergConnector({ fetch, clock, dataDir })],
      clock,
    });
    await searchTitles(server, await server.logIn(), "frankenstein");

    // A week later Gutenberg is slow to send the new catalogue; the kept one answers meanwhile.
    clock.pass(8 * DAY);
    const later = heldCatalogue();
    fetch = later.fetch;
    server = await server.restart();
    const titles = await searchTitles(server, await server.logIn(), "frankenstein");
    expect(titles.some((t) => t.listings.some((l) => l.id === "84"))).toBe(true);
    await vi.waitFor(() => expect(later.requests.filter(isCatalogue)).toHaveLength(1));
  });

  it("keeps answering other requests while it reads a large catalogue", async () => {
    const large = largeCatalogue();
    server = await startTestServer({
      connectors: (dataDir) => [createGutenbergConnector({ fetch: large.fetch, dataDir })],
    });
    const token = await server.logIn();
    const search = server.fetch("/api/search?q=volume%2079999", { token }).then((res) => readSearch(res).final());
    let searched = false;
    void search.then(() => (searched = true));

    // Ask for something else over and over until the search has answered.
    let answeredWhileReading = 0;
    while (!searched) {
      const res = await server.fetch("/api/preferences", { token });
      expect(res.status).toBe(200);
      if (large.state.allSent && !searched) answeredWhileReading++;
    }
    expect(answeredWhileReading).toBeGreaterThan(0);
    const final = await search;
    expect(final.titles.map((t) => t.title)).toEqual(['Volume 79999: a "made-up" book, for testing']);
  });
});
