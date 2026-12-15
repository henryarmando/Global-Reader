// Saved-response replay for the MangaDex Connector tests.
//
// `saved/index.json` maps each request the Connector made while recording
// (method + URL) to the real response MangaDex gave. `replayFetch` answers
// from those files only and fails loudly on any request it has no answer for,
// so tests can never reach the live API. Re-record with `record.ts`.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

export const SAVED_DIR = fileURLToPath(new URL("./saved/", import.meta.url));

export interface SavedResponse {
  method: string;
  url: string;
  status: number;
  headers: Record<string, string>;
  /** File in saved/ holding the body. */
  bodyFile: string;
}

export interface ReplayedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface Replay {
  fetch: FetchLike;
  /** Every request made through `fetch`, in order. */
  requests: ReplayedRequest[];
}

export interface ReplayOptions {
  /**
   * Answers some requests differently from the saved responses, e.g. to make an
   * image node fail. Return undefined to fall through to the saved responses.
   */
  override?: (request: ReplayedRequest) => Response | undefined;
}

export function loadIndex(): SavedResponse[] {
  return JSON.parse(readFileSync(join(SAVED_DIR, "index.json"), "utf8")) as SavedResponse[];
}

export function replayFetch(options: ReplayOptions = {}): Replay {
  const saved = loadIndex();
  const requests: ReplayedRequest[] = [];
  const fetch: FetchLike = async (url, init = {}) => {
    const request: ReplayedRequest = {
      method: (init.method ?? "GET").toUpperCase(),
      url,
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: typeof init.body === "string" ? init.body : undefined,
    };
    requests.push(request);
    init.signal?.throwIfAborted();
    const overridden = options.override?.(request);
    if (overridden) return overridden;
    const hit = saved.find((s) => s.method === request.method && s.url === url);
    if (!hit) throw new Error(`no saved MangaDex response for ${request.method} ${url}`);
    const body = readFileSync(join(SAVED_DIR, hit.bodyFile));
    return new Response(hit.status === 204 ? null : body, { status: hit.status, headers: hit.headers });
  };
  return { fetch, requests };
}
