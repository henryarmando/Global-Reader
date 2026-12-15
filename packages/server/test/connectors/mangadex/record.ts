// Re-records the saved MangaDex responses the tests replay. Calls the live API.
//   npx tsx packages/server/test/connectors/mangadex/record.ts
//
// Pages from MangaDex@Home nodes (*.mangadex.network) are fetched from the
// same path on uploads.mangadex.org instead, because the development network
// blocks the nodes; they are saved under the node URL the Connector asked for.
// Reports to api.mangadex.network are not sent while recording.
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createMangaDexConnector } from "../../../src/connectors/mangadex";
import { SAVED_DIR, type FetchLike, type SavedResponse } from "./replay";
import { runScenario } from "./scenario";

const KEPT_HEADERS = [
  "content-type",
  "x-cache",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-retry-after",
];

const saved: SavedResponse[] = [];

const recordingFetch: FetchLike = async (url, init = {}) => {
  const method = (init.method ?? "GET").toUpperCase();
  const parsed = new URL(url);
  if (parsed.hostname === "api.mangadex.network") return new Response(null, { status: 204 });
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

rmSync(SAVED_DIR, { recursive: true, force: true });
mkdirSync(SAVED_DIR, { recursive: true });
await runScenario(createMangaDexConnector({ fetch: recordingFetch }));
writeFileSync(join(SAVED_DIR, "index.json"), JSON.stringify(saved, null, 2) + "\n");
