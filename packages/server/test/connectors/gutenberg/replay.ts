// Replays saved Project Gutenberg responses in place of the network, so tests never call the live site.
// The saved responses and their index are written by record.ts.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** URL -> saved response body file (in ./responses) and its content type. */
export type SavedResponses = Record<string, { file: string; contentType: string }>;

const dir = fileURLToPath(new URL("./responses/", import.meta.url));

/** A fetch that answers only from saved responses; any other URL gets a 404 like a missing file would. */
export function replayFetch(): typeof fetch & { requests: string[] } {
  const saved = JSON.parse(readFileSync(`${dir}index.json`, "utf8")) as SavedResponses;
  const requests: string[] = [];
  const replay = async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    const hit = saved[url];
    if (!hit) return new Response("Not Found", { status: 404 });
    return new Response(readFileSync(`${dir}${hit.file}`), { headers: { "Content-Type": hit.contentType } });
  };
  return Object.assign(replay, { requests }) as typeof fetch & { requests: string[] };
}
