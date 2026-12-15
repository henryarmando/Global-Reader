// Test point 1 for MangaDex's images: the app gets covers and pages only
// through the server, never from MangaDex directly.
import type { ImageChapterContent } from "@global-reader/domain";
import { afterEach, describe, expect, it } from "vitest";
import { createMangaDexConnector } from "../../../src/connectors/mangadex";
import { readSearch } from "../../support/search-stream";
import { startTestServer, type TestServer } from "../../support/test-server";
import { replayFetch } from "./replay";
import { MAGUS_BRIDE, MAGUS_QUERY } from "./scenario";

const FIRST_EN_CHAPTER = "38188cca-f0bc-43d6-a0bc-3adcebc68d83";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function startWithMangaDex() {
  server = await startTestServer({ connectors: [createMangaDexConnector({ fetch: replayFetch().fetch })] });
  return { server, token: await server.logIn() };
}

describe("MangaDex images through the server", () => {
  it("serves streamed search result covers from the server", async () => {
    const { server, token } = await startWithMangaDex();
    const res = await server.fetch(`/api/search?q=${encodeURIComponent(MAGUS_QUERY)}`, { token });
    const { titles } = await readSearch(res).final();
    const title = titles.find((t) => t.listings.some((l) => l.id === MAGUS_BRIDE))!;
    const magus = title.listings.find((l) => l.id === MAGUS_BRIDE)!;
    expect(magus.coverUrl).toMatch(/^\/api\/sources\/mangadex\/covers\?/);
    expect(title.coverUrl).toBe(magus.coverUrl);

    // An <img> cannot send the device token, so the signed URL itself is the permission.
    const cover = await server.fetch(magus.coverUrl!);
    expect(cover.status).toBe(200);
    expect(cover.headers.get("content-type")).toBe("image/jpeg");
    expect((await cover.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });

  it("gives a Release's pages in order as server URLs that serve the images", async () => {
    const { server, token } = await startWithMangaDex();
    const res = await server.fetch(`/api/sources/mangadex/releases/${FIRST_EN_CHAPTER}/content`, { token });
    expect(res.status).toBe(200);
    const content = (await res.json()) as ImageChapterContent;
    expect(content.kind).toBe("image");
    expect(content.pages).toHaveLength(51);
    content.pages.forEach((page, i) =>
      expect(page.url).toMatch(new RegExp(`^/api/sources/mangadex/releases/${FIRST_EN_CHAPTER}/files/${i}\\?sig=`)),
    );
    for (const page of content.pages) expect(page.url).not.toContain("mangadex.org");

    // Fetched through MangaDex@Home (fetchImage) and the file safety gate, without a token.
    const image = await server.fetch(content.pages[0]!.url);
    expect(image.status).toBe(200);
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");
    expect(image.headers.get("content-type")).toBe("image/jpeg");
    expect((await image.arrayBuffer()).byteLength).toBe(388077);
  });

  it("needs a device token for Release content", async () => {
    const { server } = await startWithMangaDex();
    const res = await server.fetch(`/api/sources/mangadex/releases/${FIRST_EN_CHAPTER}/content`);
    expect(res.status).toBe(401);
  });

  it("reports a Release or Source it does not know", async () => {
    const { server, token } = await startWithMangaDex();
    const unknownRelease = await server.fetch(`/api/sources/mangadex/releases/not-a-chapter/content`, { token });
    expect(unknownRelease.status).toBe(404);
    const unknownSource = await server.fetch(`/api/sources/nowhere/releases/${FIRST_EN_CHAPTER}/content`, { token });
    expect(unknownSource.status).toBe(404);
  });

  it("refuses image URLs it did not hand out", async () => {
    const { server, token } = await startWithMangaDex();
    const search = await server.fetch(`/api/search?q=${encodeURIComponent(MAGUS_QUERY)}`, { token });
    const { titles } = await readSearch(search).final();
    const cover = new URL(titles.flatMap((t) => t.listings).find((l) => l.id === MAGUS_BRIDE)!.coverUrl!, server.url);
    const forged = new URL(cover);
    forged.searchParams.set("url", "https://uploads.mangadex.org/covers/someone/else.jpg");
    expect((await server.fetch(forged.pathname + forged.search)).status).toBe(403);
    cover.searchParams.delete("sig");
    expect((await server.fetch(cover.pathname + cover.search)).status).toBe(403);

    const res = await server.fetch(`/api/sources/mangadex/releases/${FIRST_EN_CHAPTER}/content`, { token });
    const { pages } = (await res.json()) as ImageChapterContent;
    const page = new URL(pages[0]!.url, server.url);
    const otherPage = new URL(pages[1]!.url, server.url);
    expect((await server.fetch(page.pathname + otherPage.search)).status).toBe(403);
    expect((await server.fetch(page.pathname)).status).toBe(403);
  });
});
