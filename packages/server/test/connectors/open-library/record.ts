// Re-records the saved Open Library and Internet Archive responses the Open Library Connector
// tests replay. Not a test: it runs the Connector against the live sites, saving every answer
// (search and metadata only; archive.org file downloads redirect to storage nodes and are not
// fetched). Run it by hand from the repo root, behind a proxy with NODE_USE_ENV_PROXY=1:
//   npx tsx packages/server/test/connectors/open-library/record.ts
import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createOpenLibraryConnector } from "../../../src/connectors/open-library";
import { RECORDED_ON, SCENARIOS } from "./scenarios";
import type { SavedResponses } from "./replay";

const dir = fileURLToPath(new URL("./responses/", import.meta.url));
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
const saved: SavedResponses = {};

const recording = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const response = await fetch(url, init);
  const body = new Uint8Array(await response.arrayBuffer());
  const contentType = response.headers.get("content-type") ?? "application/octet-stream";
  const host = new URL(url).hostname.split(".").slice(-2, -1)[0];
  const file = `${host}-${createHash("sha256").update(url).digest("hex").slice(0, 10)}.json`;
  await writeFile(`${dir}${file}`, contentType.includes("json") ? JSON.stringify(JSON.parse(new TextDecoder().decode(body)), null, 1) + "\n" : body);
  saved[url] = { file, status: response.status, contentType };
  return new Response(body, { status: response.status, headers: { "content-type": contentType } });
};

const connector = createOpenLibraryConnector({ fetch: recording, now: () => RECORDED_ON });
for (const [name, run] of Object.entries(SCENARIOS)) {
  try {
    await run(connector);
    console.log(`ok   ${name}`);
  } catch (error) {
    console.log(`fail ${name}: ${(error as Error).message}`);
  }
}

await writeFile(`${dir}index.json`, JSON.stringify(saved, null, 2) + "\n");
console.log(`saved ${Object.keys(saved).length} responses to ${dir}`);
