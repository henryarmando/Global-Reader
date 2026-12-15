// Test point 1: the auto-download setting, kept as a preference so every device shares it.
// Downloads themselves live in the app's own storage (see e2e/downloads.spec.ts).
import { afterEach, describe, expect, it } from "vitest";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe("auto-download setting", () => {
  it("is off by default", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    expect(await (await server.fetch("/api/preferences", { token })).json()).toMatchObject({ autoDownloadNext: 0 });
  });

  it("can be set to download the next few Chapters", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const res = await server.fetch("/api/preferences", { method: "PATCH", token, json: { autoDownloadNext: 3 } });
    expect(res.status).toBe(200);
    expect(await (await server.fetch("/api/preferences", { token })).json()).toMatchObject({ autoDownloadNext: 3 });
  });

  it.each([-1, 1.5, 11, "3", null])("refuses %j", async (value) => {
    server = await startTestServer();
    const token = await server.logIn();
    const res = await server.fetch("/api/preferences", { method: "PATCH", token, json: { autoDownloadNext: value } });
    expect(res.status).toBe(400);
  });
});
