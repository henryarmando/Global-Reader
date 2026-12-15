// Re-records the saved Project Gutenberg responses the Gutenberg Connector tests replay.
// Not a test: it calls the live site. Run it by hand from the repo root:
//   npx tsx packages/server/test/connectors/gutenberg/record.ts
// It keeps only a few catalogue rows so the fixtures stay small.
import { mkdir, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { GUTENBERG_USER_AGENT, gutenbergUrls } from "../../../src/connectors/gutenberg";
import type { SavedResponses } from "./replay";

/** Catalogue rows to keep: Frankenstein editions and translations, audio-book (non-Text) rows,
 * a multi-language book, books with illustrators and translators, and a title split over two lines. */
const KEEP = new Set([
  "2", "84", "1260", "1342", "1661", "1981", "2000", "6542", "7849", "20038", "20686", "41445", "62404",
]);
/** Books whose per-book RDF is saved. */
const RDF_BOOKS = ["84"];

const dir = fileURLToPath(new URL("./responses/", import.meta.url));
await mkdir(dir, { recursive: true });
const saved: SavedResponses = {};

async function get(url: string): Promise<Buffer> {
  const response = await fetch(url, { headers: { "User-Agent": GUTENBERG_USER_AGENT } });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  await new Promise((r) => setTimeout(r, 2000)); // Gutenberg asks for 2 s between automated requests.
  return Buffer.from(await response.arrayBuffer());
}

const csv = gunzipSync(await get(gutenbergUrls.catalogue)).toString("utf8");
// Records end at a newline outside quotes; titles may hold quoted newlines.
const records = csv.match(/(?:"(?:[^"]|"")*"|[^"\n])*\n/g) ?? [];
const kept = records.filter((record, i) => i === 0 || KEEP.has(record.slice(0, record.indexOf(","))));
await writeFile(`${dir}pg_catalog.csv.gz`, gzipSync(kept.join("")));
saved[gutenbergUrls.catalogue] = { file: "pg_catalog.csv.gz", contentType: "application/gzip" };

for (const id of RDF_BOOKS) {
  await writeFile(`${dir}pg${id}.rdf`, await get(gutenbergUrls.rdf(id)));
  saved[gutenbergUrls.rdf(id)] = { file: `pg${id}.rdf`, contentType: "application/rdf+xml" };
}

await writeFile(`${dir}index.json`, JSON.stringify(saved, null, 2) + "\n");
console.log(`saved ${kept.length - 1} catalogue rows and ${RDF_BOOKS.length} RDF files to ${dir}`);
