// Re-records the saved Internet Archive responses the comics Connector tests replay.
// Not a test: it calls the live site (metadata and search only; file downloads
// redirect to storage nodes and are not recorded). Run it by hand from the repo root:
//   npx tsx packages/server/test/connectors/internet-archive/record.ts
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ARCHIVE_USER_AGENT, archiveUrls } from "../../../src/connectors/internet-archive/client";
import { comicsAllowlist, comicsSearchUrl } from "../../../src/connectors/internet-archive/comics";
import { CBZ_SAMPLE, type SavedResponses } from "./replay";

/** Searches the tests run. */
const QUERIES = ["barney google", "buster brown", "bringing up father", "superman"];

const dir = fileURLToPath(new URL("./responses/", import.meta.url));
await mkdir(dir, { recursive: true });
const saved: SavedResponses = {};

async function save(url: string, file: string): Promise<void> {
  const response = await fetch(url, { headers: { "User-Agent": ARCHIVE_USER_AGENT } });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const json = JSON.stringify(await response.json(), null, 1);
  await writeFile(`${dir}${file}`, json + "\n");
  saved[url] = { file, contentType: "application/json" };
  await new Promise((r) => setTimeout(r, 1000)); // One request a second.
}

for (const query of QUERIES) {
  const url = comicsSearchUrl(query)!;
  await save(url, `search-${createHash("sha256").update(url).digest("hex").slice(0, 8)}.json`);
}
for (const { id } of comicsAllowlist.items) await save(archiveUrls.metadata(id), `metadata-${id}.json`);
// Not on the allowlist (Ace Comics, 1940s, Jason Scott's upload): saved only so a test can see the
// Connector choose an item's uploaded CBZ over the PDF archive.org derives from it.
await save(archiveUrls.metadata(CBZ_SAMPLE), `metadata-${CBZ_SAMPLE}.json`);
// An identifier archive.org doesn't know answers 200 with {}.
await save(archiveUrls.metadata("no-such-item-global-reader-000"), "metadata-unknown.json");

await writeFile(`${dir}index.json`, JSON.stringify(saved, null, 2) + "\n");
console.log(`saved ${Object.keys(saved).length} responses to ${dir}`);
