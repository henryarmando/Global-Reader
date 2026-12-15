// Re-records the saved MangaDex responses the tests replay. Calls the live API.
//   npx tsx packages/server/test/connectors/mangadex/record.ts          (records only requests not yet saved)
//   npx tsx packages/server/test/connectors/mangadex/record.ts --all    (records everything afresh)
//
// Requests already saved are answered from saved/ so the facts tests rely on
// (page counts, @Home nodes) stay put; saved responses the scenario no longer
// asks for are deleted.
//
// Pages from MangaDex@Home nodes (*.mangadex.network) are fetched from the
// same path on uploads.mangadex.org instead, because the development network
// blocks the nodes; they are saved under the node URL the Connector asked for.
// Reports to api.mangadex.network are not sent while recording.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createMangaDexConnector } from "../../../src/connectors/mangadex";
import { loadIndex, SAVED_DIR, type FetchLike, type SavedResponse } from "./replay";
import { runScenario } from "./scenario";

const KEPT_HEADERS = [
  "content-type",
  "x-cache",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-retry-after",
];

const all = process.argv.includes("--all");
const kept: SavedResponse[] = !all && existsSync(join(SAVED_DIR, "index.json")) ? loadIndex() : [];
const saved: SavedResponse[] = [];

const recordingFetch: FetchLike = async (url, init = {}) => {
  const method = (init.method ?? "GET").toUpperCase();
  const parsed = new URL(url);
  if (parsed.hostname === "api.mangadex.network") return new Response(null, { status: 204 });
  const old = kept.find((s) => s.method === method && s.url === url);
  if (old) {
    if (!saved.includes(old)) saved.push(old);
    return new Response(readFileSync(join(SAVED_DIR, old.bodyFile)), { status: old.status, headers: old.headers });
  }
  const liveUrl = parsed.hostname.endsWith(".mangadex.network")
    ? `https://uploads.mangadex.org${parsed.pathname}`
    : url;
  const res = await fetch(liveUrl, init);
  const body = Buffer.from(await res.arrayBuffer());
  const headers = Object.fromEntries(KEPT_HEADERS.flatMap((h) => (res.headers.has(h) ? [[h, res.headers.get(h)!]] : [])));
  const ext = (headers["content-type"] ?? "").includes("json") ? "json" : (headers["content-type"] ?? "bin").split("/")[1]!.split(";")[0];
  const slug = parsed.pathname.replace(/^\/+/, "").replace(/[^a-z0-9]+/gi, "-").slice(0, 60);
  const bodyFile = `${slug}-${createHash("sha1").update(`${method} ${url}`).digest("hex").slice(0, 8)}.${ext}`;
  writeFileSync(join(SAVED_DIR, bodyFile), ext === "json" ? JSON.stringify(JSON.parse(body.toString("utf8")), null, 1) : body);
  saved.push({ method, url, status: res.status, headers, bodyFile });
  console.log(res.status, method, url);
  return new Response(body, { status: res.status, headers });
};

if (all) rmSync(SAVED_DIR, { recursive: true, force: true });
mkdirSync(SAVED_DIR, { recursive: true });
await runScenario(createMangaDexConnector({ fetch: recordingFetch }));
for (const old of kept) {
  if (!saved.some((s) => s.bodyFile === old.bodyFile)) rmSync(join(SAVED_DIR, old.bodyFile), { force: true });
}
writeFileSync(join(SAVED_DIR, "index.json"), JSON.stringify(saved, null, 2) + "\n");
