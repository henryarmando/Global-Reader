// Test point 1: the server API. Opening a Release asks its Source for the
// content once, and the content and file routes share that answer for a short
// while, so a Source like Standard Ebooks resolves its short-lived download
// token once per open instead of once per route.
import { readFileSync } from "node:fs";
import type { ChapterListRow, ReleaseContent } from "@global-reader/domain";
import { afterEach, describe, expect, it } from "vitest";
import { createStandardEbooksConnector, createStandInConnector, NoOpenFileError, type Connector } from "../src/index";
import { fakeClock } from "./support/fake-clock";
import { searchTitles } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";
import { replayFetch } from "./connectors/standard-ebooks/replay";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const DOWNLOAD_PAGE = "https://standardebooks.org/ebooks/bram-stoker/dracula/downloads/bram-stoker_dracula.epub";

// A real EPUB (Wikisource's export of The Yellow Wall-Paper) stands in for the
// Dracula EPUB behind the token link: Standard Ebooks' file is large, and only
// the request count matters here.
const EPUB = readFileSync(new URL("./connectors/wikisource/responses/ws-export-the-yellow-wall-paper.epub", import.meta.url));

/**
 * Standard Ebooks from its saved responses, where each visit to the download
 * page hands out a new token (as the site does) and a token link answers with
 * the EPUB only while that token is live; an expired one gets the "Your
 * Download Has Started!" page again, as the real site answers.
 */
function standardEbooks() {
  const replay = replayFetch();
  let issued = 0;
  const live = new Set<string>();
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === DOWNLOAD_PAGE) {
      const saved = await replay(url, init);
      const token = `${1797321819 + ++issued}.${"ab".repeat(32)}`;
      live.add(token);
      const page = (await saved.text()).replace(/download-token=[0-9a-f.]+/, `download-token=${token}`);
      return new Response(page, { headers: saved.headers });
    }
    const token = url.startsWith(`${DOWNLOAD_PAGE}?download-token=`) ? new URL(url).searchParams.get("download-token")! : undefined;
    if (token !== undefined) {
      replay.requests.push({ url, userAgent: new Headers(init?.headers).get("user-agent") });
      if (live.has(token)) return new Response(EPUB, { headers: { "content-type": "application/epub+zip" } });
      const expired = await replay(DOWNLOAD_PAGE, init);
      replay.requests.pop(); // logged above, as the token link it is
      return expired;
    }
    return replay(url, init);
  };
  const connector = createStandardEbooksConnector({ fetch, clock: fakeClock() });
  return {
    connector,
    /** Expires every token handed out so far. */
    expireTokens: () => live.clear(),
    /** How often the Connector visited the download page for a token. */
    tokenRoundTrips: () => replay.requests.filter((r) => r.url === DOWNLOAD_PAGE).length,
    requests: replay.requests,
  };
}

async function openDracula(connectors: Connector[], clock = fakeClock()) {
  server = await startTestServer({ connectors, clock });
  const token = await server.logIn();
  const dracula = (await searchTitles(server, token, "dracula")).find((t) => t.title === "Dracula")!;
  const res = await server.fetch(`/api/titles/${encodeURIComponent(dracula.id)}/chapters`, { token });
  const row = ((await res.json()) as { chapters: ChapterListRow[] }).chapters[0]!;
  const open = async () => {
    const content = await server!.fetch(
      `/api/sources/${row.chosen.sourceId}/releases/${encodeURIComponent(row.chosen.id)}/content`,
      { token },
    );
    expect(content.status).toBe(200);
    const served = (await content.json()) as ReleaseContent;
    if (served.kind === "image") throw new Error("Dracula is a Text Chapter");
    return Object.assign(await server!.fetch(served.url), { fileUrl: served.url });
  };
  /** Fetches a file URL the server handed out again, e.g. the app reloading the book. */
  const refetch = (url: string) => server!.fetch(url);
  return { open, refetch, clock };
}

describe("Opening a Standard Ebooks book", () => {
  it("resolves its download token once, for both the content and the file", async () => {
    const se = standardEbooks();
    const { open } = await openDracula([se.connector]);
    const file = await open();
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/epub+zip");
    expect(se.tokenRoundTrips()).toBe(1);
    // The EPUB itself comes through the Connector, named like every other request.
    const epubRequests = se.requests.filter((r) => r.url.includes("download-token="));
    expect(epubRequests).toHaveLength(1);
    expect(epubRequests[0]!.userAgent).toBe("GlobalReader/0.1 (personal reading app)");
  });

  it("resolves a new token when the one it has expired", async () => {
    const se = standardEbooks();
    const { open, refetch } = await openDracula([se.connector]);
    const first = await open();
    await first.arrayBuffer();
    se.expireTokens();
    const again = await refetch(first.fileUrl);
    expect(again.status).toBe(200);
    expect(again.headers.get("content-type")).toBe("application/epub+zip");
    expect(se.tokenRoundTrips()).toBe(2);
  });

  it("never keeps a token past a short while: a later open resolves a new one", async () => {
    const se = standardEbooks();
    const { open, clock } = await openDracula([se.connector]);
    expect((await open()).status).toBe(200);
    await clock.sleep(60_000);
    expect((await open()).status).toBe(200);
    expect(se.tokenRoundTrips()).toBe(2);
  });
});

describe("Opening any Release", () => {
  /** A PNG's signature and header start: enough for the file safety gate. */
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...new Array(32).fill(0)]);

  it("asks the Source for the content once, however many page files the reader then loads", async () => {
    const pages = ["shelf:p1", "shelf:p2", "shelf:p3"];
    const standIn = createStandInConnector({
      catalogue: {
        source: { id: "shelf", name: "Shelf" },
        mediaTypes: ["Comic"],
        listings: [],
        releases: [],
        contents: { "release-1": { kind: "image", pages: pages.map((url) => ({ url })) } },
      },
      files: Object.fromEntries(pages.map((url) => [url, PNG])),
    });
    let asked = 0;
    const connector: Connector = {
      ...standIn,
      getReleaseContent: (id, signal) => {
        asked++;
        return standIn.getReleaseContent(id, signal);
      },
    };
    server = await startTestServer({ connectors: [connector], clock: fakeClock() });
    const token = await server.logIn();
    const content = (await (await server.fetch("/api/sources/shelf/releases/release-1/content", { token })).json()) as ReleaseContent;
    if (content.kind !== "image") throw new Error("expected pages");
    const files = await Promise.all(content.pages.map((p) => server!.fetch(p.url)));
    expect(files.map((f) => f.status)).toEqual([200, 200, 200]);
    expect(asked).toBe(1);
  });
});

describe("opening a Release whose edition has no open file", () => {
  it("answers 404 saying so, so the reader can point to another edition", async () => {
    const standIn = createStandInConnector();
    const connector: Connector = {
      ...standIn,
      getReleaseContent: async (releaseId) => {
        throw new NoOpenFileError(standIn.source.id, releaseId);
      },
    };
    server = await startTestServer({ connectors: [connector] });
    const token = await server.logIn();
    const res = await server.fetch("/api/sources/stand-in/releases/meridian-1-en/content", { token });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "This edition has no open file to read.", noOpenFile: true });
  });
});
