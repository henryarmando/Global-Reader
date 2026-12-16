// Replays saved Wikisource and ws-export responses in place of the network, so tests never call the live sites.
// The saved responses and their index are written by record.ts.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** URL -> saved response body file (in ./responses), its status and content type. */
export type SavedResponses = Record<string, { file: string; status: number; contentType: string }>;

const dir = fileURLToPath(new URL("./responses/", import.meta.url));

export interface ReplayFetch {
  (input: string | URL | Request, init?: RequestInit): Promise<Response>;
  /** Every request, in order, with the User-Agent it sent. */
  requests: { url: string; userAgent: string | null }[];
}

/** A fetch that answers only from saved responses and fails any other request, so tests never reach the live sites. */
export function replayFetch(): ReplayFetch {
  const saved = JSON.parse(readFileSync(`${dir}index.json`, "utf8")) as SavedResponses;
  const requests: ReplayFetch["requests"] = [];
  const replay = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, userAgent: new Headers(init?.headers).get("user-agent") });
    const hit = saved[url];
    if (!hit) throw new Error(`no saved Wikisource response for ${url}`);
    return new Response(readFileSync(`${dir}${hit.file}`), {
      status: hit.status,
      headers: { "content-type": hit.contentType },
    });
  };
  return Object.assign(replay, { requests });
}

/**
 * The API's real "too many requests" answer (recorded 2026-12-16 from en.wikisource.org),
 * with the Retry-After it gave or another one.
 */
export function tooManyRequests(retryAfterSeconds = 32): Response {
  return new Response(readFileSync(`${dir}too-many-requests.txt`), {
    status: 429,
    headers: { "content-type": "text/plain", "retry-after": String(retryAfterSeconds), "x-envoy-ratelimited": "true" },
  });
}
