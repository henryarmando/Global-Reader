// The real Book Connectors together, answering from their saved responses:
// one book on Project Gutenberg and Standard Ebooks is one Title.
import { afterEach, describe, expect, it } from "vitest";
import { createGutenbergConnector, createStandardEbooksConnector } from "../src/index";
import { fakeClock } from "./support/fake-clock";
import { searchTitles } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";
import { replayFetch as gutenbergReplay } from "./connectors/gutenberg/replay";
import { replayFetch as standardEbooksReplay } from "./connectors/standard-ebooks/replay";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function bookSources() {
  server = await startTestServer({
    connectors: [
      createGutenbergConnector({ fetch: gutenbergReplay(), clock: fakeClock() }),
      createStandardEbooksConnector({ fetch: standardEbooksReplay(), clock: fakeClock() }),
    ],
  });
  return server.logIn();
}

describe("Book Sources together", () => {
  it("combines Standard Ebooks' Frankenstein by Mary Shelley with Gutenberg's by Mary Wollstonecraft Shelley", async () => {
    const token = await bookSources();
    const titles = await searchTitles(server!, token, "frankenstein");
    const withSe = titles.filter((t) => t.listings.some((l) => l.sourceId === "standard-ebooks"));
    expect(withSe).toHaveLength(1);
    expect(withSe[0]!.listings.map((l) => `${l.sourceId}:${l.id}`)).toEqual(
      expect.arrayContaining(["standard-ebooks:mary-shelley/frankenstein", "gutenberg:84"]),
    );
  });

  it("shows Standard Ebooks' cover for Dracula", async () => {
    const token = await bookSources();
    const titles = await searchTitles(server!, token, "dracula");
    const dracula = titles.find((t) => t.listings.some((l) => l.sourceId === "standard-ebooks"));
    const res = await server!.fetch(dracula!.coverUrl!);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
  });
});
