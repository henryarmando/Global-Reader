// Re-records the saved Wikisource and ws-export responses the Wikisource Connector tests replay.
// Not a test: it calls the live sites. Run it by hand from the repo root:
//   npx tsx packages/server/test/connectors/wikisource/record.ts
// It drives the real Connector through a fetch that saves every answer, so the saved URLs are
// exactly the ones the Connector asks for. A 429 is waited out here (by its Retry-After) rather
// than handed to the Connector, since the API rate limits shared addresses readily.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createWikisourceConnector } from "../../../src/connectors/wikisource";
import { ReleaseNotFoundError } from "../../../src/connectors/connector";
import type { SavedResponses } from "./replay";

const dir = fileURLToPath(new URL("./responses/", import.meta.url));
await mkdir(dir, { recursive: true });
const saved: SavedResponses = {};

const recordingFetch = async (url: string, init?: RequestInit): Promise<Response> => {
  for (let attempt = 0; attempt < 20; attempt++) {
    const response = await fetch(url, init);
    if (response.status === 429) {
      await response.body?.cancel();
      const seconds = Number(response.headers.get("retry-after")) || 30;
      console.log(`429 for ${url}; waiting ${seconds} s`);
      await new Promise((r) => setTimeout(r, (seconds + 1) * 1000));
      continue;
    }
    const body = Buffer.from(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") ?? "application/octet-stream";
    const file = `${Object.keys(saved).length + 1}-${kindOf(url)}.${extensionOf(contentType)}`;
    await writeFile(`${dir}${file}`, body);
    saved[url] = { file, status: response.status, contentType };
    return new Response(body, { status: response.status, headers: { "content-type": contentType } });
  }
  throw new Error(`still rate limited: ${url}`);
};

function kindOf(url: string): string {
  if (url.startsWith("https://ws-export.")) return "ws-export";
  if (url.includes("generator=search")) return "generator-search";
  return url.includes("titles=Index") ? "indexes" : "works";
}

function extensionOf(contentType: string): string {
  return contentType.includes("json") ? "json" : contentType.includes("epub") ? "epub" : "html";
}

const wikisource = createWikisourceConnector({ fetch: recordingFetch });
const found = await wikisource.search({ text: "yellow wallpaper" });
console.log("found", found.map((l) => l.id));
await wikisource.getListingDetails("en:The Yellow Wall Paper");
const content = await wikisource.getReleaseContent("en:The Yellow Wall Paper");
console.log("content", content);
await wikisource.getReleaseContent("en:No Such Work 000").then(
  () => console.log("unexpected: ws-export had a page for a made-up title"),
  (e: unknown) => console.log("missing work:", e instanceof ReleaseNotFoundError ? "no such Release" : e),
);

await writeFile(`${dir}index.json`, JSON.stringify(saved, null, 2) + "\n");
console.log(`saved ${Object.keys(saved).length} responses to ${dir}`);
