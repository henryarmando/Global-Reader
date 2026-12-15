// Test point 1: what the PDF reader needs from the server API: a PDF Chapter's
// file, passed by the file safety gate, and a Reading Position kept as a page.
// Uses the stand-in Book "The Harbour Pilot's Notebook": Chapter 1 is a PDF with
// selectable text, Chapter 2 a PDF of scanned pages.
import { afterEach, describe, expect, it } from "vitest";
import { titlePathOf } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

/** The API path of "The Harbour Pilot's Notebook", as search gives it. */
const titlePath = async () => titlePathOf(server!, await server!.logIn(), "The Harbour Pilot's Notebook");

describe("PDF Chapters", () => {
  it.each(["pilot-1-en", "pilot-2-en"])("come as a PDF file the file safety gate passed (%s)", async (releaseId) => {
    server = await startTestServer();
    const token = await server.logIn();
    const res = await server.fetch(`/api/sources/stand-in/releases/${releaseId}/content`, { token });
    const content = (await res.json()) as { kind: string; format: string; url: string };
    expect(content).toMatchObject({ kind: "text", format: "pdf" });

    const file = await fetch(new URL(content.url, server.url));
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
  });

  it("keep my Reading Position as a page, and are read once I reach the last page", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const save = async (index: number, minute: number) =>
      server!.fetch(`${await titlePath()}/reading-position`, {
        method: "PUT",
        token,
        json: {
          sourceId: "stand-in",
          releaseId: "pilot-1-en",
          location: { kind: "page", index, pageCount: 3 },
          updatedAt: new Date(Date.UTC(2024, 5, 1, 12, minute)).toISOString(),
        },
      });
    const read = async () => {
      const res = await server!.fetch(`${await titlePath()}/chapters?sort=oldest`, { token });
      const { chapters } = (await res.json()) as { chapters: { chapter: { number: number }; read: boolean }[] };
      return chapters.filter((e) => e.read).map((e) => e.chapter.number);
    };

    expect((await save(1, 0)).status).toBe(200);
    expect(await (await server.fetch(`${await titlePath()}/reading-position`, { token })).json()).toMatchObject({
      position: { releaseId: "pilot-1-en", location: { kind: "page", index: 1, pageCount: 3 } },
    });
    expect(await read()).toEqual([]);
    expect((await save(2, 1)).status).toBe(200);
    expect(await read()).toEqual([1]);
  });
});
