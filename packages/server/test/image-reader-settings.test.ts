// Test point 1: the image reader's settings, kept as preferences so every device shares them.
import { afterEach, describe, expect, it } from "vitest";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe("image reader settings", () => {
  it("start as single pages fitted to the height, spreading in landscape, with no per-Title page order", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    expect(await (await server.fetch("/api/preferences", { token })).json()).toMatchObject({
      imageLayout: "single",
      pageFit: "height",
      spreadInLandscape: true,
      readingDirections: {},
    });
  });

  it("sync from one device to another and survive a restart", async () => {
    server = await startTestServer();
    const phone = await server.logIn();
    const pc = await server.logIn();

    const set = await server.fetch("/api/preferences", {
      method: "PATCH",
      token: phone,
      json: {
        imageLayout: "scroll",
        pageFit: "width",
        spreadInLandscape: false,
        readingDirections: { "stand-in:paper-lanterns": "ltr" },
      },
    });
    expect(set.status).toBe(200);

    server = await server.restart();
    expect(await (await server.fetch("/api/preferences", { token: pc })).json()).toMatchObject({
      imageLayout: "scroll",
      pageFit: "width",
      spreadInLandscape: false,
      readingDirections: { "stand-in:paper-lanterns": "ltr" },
    });
  });

  it.each([
    { imageLayout: "carousel" },
    { pageFit: "both" },
    { spreadInLandscape: "yes" },
    { readingDirections: { "stand-in:paper-lanterns": "upwards" } },
    { readingDirections: ["rtl"] },
  ])("refuses %j", async (change) => {
    server = await startTestServer();
    const token = await server.logIn();
    const res = await server.fetch("/api/preferences", { method: "PATCH", token, json: change });
    expect(res.status).toBe(400);
    expect(await (await server.fetch("/api/preferences", { token })).json()).toMatchObject({
      imageLayout: "single",
      pageFit: "height",
      spreadInLandscape: true,
      readingDirections: {},
    });
  });

  it("carry on into the next Chapter by default, and that can be turned off on every device", async () => {
    server = await startTestServer();
    const phone = await server.logIn();
    const pc = await server.logIn();
    expect(await (await server.fetch("/api/preferences", { token: phone })).json()).toMatchObject({
      carryOnToNextChapter: true,
    });

    const set = await server.fetch("/api/preferences", {
      method: "PATCH",
      token: phone,
      json: { carryOnToNextChapter: false },
    });
    expect(set.status).toBe(200);
    expect(await (await server.fetch("/api/preferences", { token: pc })).json()).toMatchObject({
      carryOnToNextChapter: false,
    });

    const refused = await server.fetch("/api/preferences", {
      method: "PATCH",
      token: pc,
      json: { carryOnToNextChapter: "sometimes" },
    });
    expect(refused.status).toBe(400);
  });
});
