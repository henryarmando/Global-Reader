// Test point 1: Swift Reading's pace and mode, kept as preferences so every device shares them.
import { afterEach, describe, expect, it } from "vitest";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe("Swift Reading settings", () => {
  it("start as words at 300 words per minute, and sync to every device once changed", async () => {
    server = await startTestServer();
    const phone = await server.logIn();
    const pc = await server.logIn();
    expect(await (await server.fetch("/api/preferences", { token: pc })).json()).toMatchObject({
      swiftReading: { mode: "word", wordsPerMinute: 300 },
    });

    const changed = { mode: "sentence", wordsPerMinute: 650 };
    const set = await server.fetch("/api/preferences", { method: "PATCH", token: phone, json: { swiftReading: changed } });
    expect(set.status).toBe(200);

    server = await server.restart();
    expect(await (await server.fetch("/api/preferences", { token: pc })).json()).toMatchObject({ swiftReading: changed });
  });

  it("accepts a pace from 100 to 1,000 words per minute and refuses anything else", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    for (const wordsPerMinute of [100, 1000]) {
      const res = await server.fetch("/api/preferences", { method: "PATCH", token, json: { swiftReading: { mode: "word", wordsPerMinute } } });
      expect(res.status, String(wordsPerMinute)).toBe(200);
    }
    for (const bad of [
      { mode: "word", wordsPerMinute: 99 },
      { mode: "word", wordsPerMinute: 1001 },
      { mode: "word", wordsPerMinute: "fast" },
      { mode: "paragraph", wordsPerMinute: 300 },
      { mode: "word" },
      "word",
    ]) {
      const res = await server.fetch("/api/preferences", { method: "PATCH", token, json: { swiftReading: bad } });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(await (await server.fetch("/api/preferences", { token })).json()).toMatchObject({
      swiftReading: { mode: "word", wordsPerMinute: 1000 },
    });
  });
});
