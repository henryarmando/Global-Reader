// Test point 1: the server API. Every file from a Source passes the file
// safety gate before the server hands it to the app.
import { afterEach, describe, expect, it } from "vitest";
import type { ReleaseContent } from "@global-reader/domain";
import { createStandInConnector, type StandInCatalogue } from "../src/connectors/stand-in";
import { startTestServer, type TestServer, type TestServerOptions } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const SOURCE = "shelf";

/** Starts a server whose only Source has one Release with the given content and files. */
async function serve(
  content: ReleaseContent,
  files: Record<string, Uint8Array | string>,
  options: Omit<TestServerOptions, "connectors"> = {},
) {
  const catalogue: StandInCatalogue = {
    source: { id: SOURCE, name: "Shelf" },
    mediaTypes: ["Book"],
    listings: [],
    releases: [],
    contents: { "release-1": content },
  };
  server = await startTestServer({ ...options, connectors: [createStandInConnector({ catalogue, files })] });
  const token = await server.logIn();
  const res = await server.fetch(`/api/sources/${SOURCE}/releases/release-1/content`, { token });
  expect(res.status).toBe(200);
  const served = (await res.json()) as ReleaseContent;
  const urls = served.kind === "image" ? served.pages.map((p) => p.url) : [served.url];
  return { served, urls, get: (url: string) => server!.fetch(url, { token }) };
}

/** Fetches the Release's single text document through the server. */
async function fetchText(
  format: "epub" | "pdf" | "text",
  bytes: Uint8Array | string,
  options: Omit<TestServerOptions, "connectors"> = {},
) {
  const { urls, get } = await serve({ kind: "text", format, url: "shelf:book" }, { "shelf:book": bytes }, options);
  return get(urls[0]!);
}

async function refusal(res: Response): Promise<string> {
  expect(res.status).toBe(422);
  const body = (await res.json()) as { error: string };
  expect(body.error).toEqual(expect.any(String));
  return body.error;
}

describe("Release content", () => {
  it("points the app at the server, never at the Source", async () => {
    const { urls } = await serve(
      { kind: "image", pages: [{ url: "https://source.example/p1.png" }, { url: "https://source.example/p2.png" }] },
      {},
    );
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      expect(url).toMatch(/^\/api\//);
      expect(url).not.toContain("source.example");
    }
  });

  it("passes plain UTF-8 text through", async () => {
    const res = await fetchText("text", "It is a truth universally acknowledged… ✓");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toBe("It is a truth universally acknowledged… ✓");
  });
});

// The first bytes of each accepted kind, as their format specifications define them.
const SIGNATURES = {
  png: bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "\0\0\0\rIHDR"),
  jpeg: bytes([0xff, 0xd8, 0xff, 0xe0], "\0\x10JFIF\0"),
  gif: bytes([], "GIF89a\x01\0\x01\0"),
  webp: bytes([], "RIFF\x1a\0\0\0WEBPVP8 "),
  avif: bytes([0, 0, 0, 0x1c], "ftypavif\0\0\0\0avifmif1miaf"),
  pdf: bytes([], "%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n"),
};

function bytes(prefix: number[], rest: string, padding = 32): Uint8Array {
  return new Uint8Array([...prefix, ...[...rest].map((c) => c.charCodeAt(0)), ...new Array(padding).fill(0)]);
}

describe("accepted kinds of file", () => {
  it.each([
    ["PNG", SIGNATURES.png, "image/png"],
    ["JPEG", SIGNATURES.jpeg, "image/jpeg"],
    ["GIF", SIGNATURES.gif, "image/gif"],
    ["WebP", SIGNATURES.webp, "image/webp"],
    ["AVIF", SIGNATURES.avif, "image/avif"],
  ])("passes a %s page through, typed by its contents", async (_kind, page, mimeType) => {
    const { urls, get } = await serve({ kind: "image", pages: [{ url: "shelf:page" }] }, { "shelf:page": page });
    const res = await get(urls[0]!);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(mimeType);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(page);
  });

  it("passes a PDF through", async () => {
    const res = await fetchText("pdf", SIGNATURES.pdf);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(SIGNATURES.pdf);
  });
});

describe("disguised files", () => {
  it("refuses a program dressed up as a page image", async () => {
    const program = bytes([0x4d, 0x5a, 0x90, 0x00], "This program cannot be run in DOS mode.");
    const { urls, get } = await serve(
      { kind: "image", pages: [{ url: "https://source.example/page-1.png" }] },
      { "https://source.example/page-1.png": program },
    );
    expect(await refusal(await get(urls[0]!))).toMatch(/not one of the accepted kinds/);
  });

  it("refuses a web page served as a page image", async () => {
    const page = "<html><script>steal()</script></html>";
    const { urls, get } = await serve({ kind: "image", pages: [{ url: "shelf:page.jpg" }] }, { "shelf:page.jpg": page });
    expect(await refusal(await get(urls[0]!))).toMatch(/expected an image/i);
  });

  it("refuses an SVG image, which can carry scripts", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" onload="steal()"></svg>`;
    const { urls, get } = await serve({ kind: "image", pages: [{ url: "shelf:p.svg" }] }, { "shelf:p.svg": svg });
    await refusal(await get(urls[0]!));
  });

  it("refuses a file whose contents are not what the Release says", async () => {
    const res = await fetchText("epub", SIGNATURES.pdf);
    expect(await refusal(res)).toMatch(/expected an EPUB but the file is a PDF/i);
  });

  it("refuses text that is not valid UTF-8", async () => {
    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x6e, 0x6f, 0x69, 0x72]); // "café noir" in Latin-1
    expect(await refusal(await fetchText("text", latin1))).toMatch(/not one of the accepted kinds/);
  });
});
