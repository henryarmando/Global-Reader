// Replays saved Open Library and Internet Archive responses in place of the network, so tests never
// call the live sites. The saved responses and their index are written by record.ts.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** URL -> saved response body file (in ./responses), its status and content type. */
export type SavedResponses = Record<string, { file: string; status: number; contentType: string }>;

const dir = fileURLToPath(new URL("./responses/", import.meta.url));

/** A saved response body, parsed (tests derive variants of real records from these). */
export function savedJson<T = unknown>(file: string): T {
  return JSON.parse(readFileSync(`${dir}${file}`, "utf8")) as T;
}

export interface ReplayFetch {
  (input: string | URL | Request, init?: RequestInit): Promise<Response>;
  /** Every request, in order, with the User-Agent it sent. */
  requests: { url: string; userAgent: string | null }[];
}

type Extra = Record<string, { body: Uint8Array | string; contentType: string; headers?: Record<string, string> }>;

/**
 * A fetch that answers only from saved responses, plus any `extra` bodies a test adds
 * (generated files, or variants of saved records: archive.org's file downloads redirect
 * to storage nodes that can't be reached from where these were recorded). Any other URL
 * fails, so tests never reach the live sites.
 */
export function replayFetch(extra: Extra = {}): ReplayFetch {
  const saved = JSON.parse(readFileSync(`${dir}index.json`, "utf8")) as SavedResponses;
  const requests: ReplayFetch["requests"] = [];
  const replay = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, userAgent: new Headers(init?.headers).get("user-agent") });
    const added = extra[url];
    if (added) return new Response(added.body, { headers: { "content-type": added.contentType, ...added.headers } });
    const hit = saved[url];
    if (!hit) throw new Error(`no saved Open Library response for ${url}`);
    return new Response(readFileSync(`${dir}${hit.file}`), {
      status: hit.status,
      headers: { "content-type": hit.contentType },
    });
  };
  return Object.assign(replay, { requests });
}
