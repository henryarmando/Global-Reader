// Replays saved Internet Archive responses in place of the network, so tests never call the live site.
// The saved responses and their index are written by record.ts.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** URL -> saved response body file (in ./responses) and its content type. */
export type SavedResponses = Record<string, { file: string; contentType: string }>;

/** A saved item (not on the allowlist) with both a "Comic Book ZIP" and a "Text PDF". */
export const CBZ_SAMPLE = "super-mystery-comics-v02n04";

const dir = fileURLToPath(new URL("./responses/", import.meta.url));

export type ReplayFetch = typeof fetch & { requests: string[] };

/**
 * A fetch that answers only from saved responses, plus any `extra` bodies a test
 * adds (generated files: archive.org's file downloads can't be recorded from here).
 * Any other URL gets a 404.
 */
export function replayFetch(extra: Record<string, { body: Uint8Array | string; contentType: string }> = {}): ReplayFetch {
  const saved = JSON.parse(readFileSync(`${dir}index.json`, "utf8")) as SavedResponses;
  const requests: string[] = [];
  const replay = async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    const added = extra[url];
    if (added) return new Response(added.body, { headers: { "Content-Type": added.contentType } });
    const hit = saved[url];
    if (!hit) return new Response("Not Found", { status: 404 });
    return new Response(readFileSync(`${dir}${hit.file}`), { headers: { "Content-Type": hit.contentType } });
  };
  return Object.assign(replay, { requests }) as ReplayFetch;
}
