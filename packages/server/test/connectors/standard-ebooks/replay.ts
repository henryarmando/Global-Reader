// Saved-response replay for the Standard Ebooks Connector.
//
// The Connector takes a `fetch`; tests hand it this one, which answers only
// from the files in ./responses and fails any request it has no saved
// response for, so tests can never reach the live site.
//
// The files are real responses from standardebooks.org, recorded on
// 2026-12-15 with a generic User-Agent, e.g.:
//   curl -A "GlobalReader/0.1 (personal reading app)" -o responses/search-dracula.xhtml \
//     "https://standardebooks.org/ebooks?query=dracula&per-page=48"
// To re-record, fetch each URL below the same way and overwrite its file.
import { readFileSync } from "node:fs";

const SAVED: Record<string, { file: string; status?: number; contentType?: string }> = {
  "https://standardebooks.org/ebooks?query=dracula&per-page=48": { file: "search-dracula.xhtml" },
  "https://standardebooks.org/ebooks?query=jane+austen&per-page=48": { file: "search-jane-austen.xhtml" },
  "https://standardebooks.org/ebooks?query=frankenstein&per-page=48": { file: "search-frankenstein.xhtml" },
  "https://standardebooks.org/ebooks?query=zzqxnomatch&per-page=48": { file: "search-no-match.xhtml" },
  // Lists a placeholder for a book not yet in the U.S. public domain next to a real ebook.
  "https://standardebooks.org/ebooks?query=to+kill+a+mockingbird&per-page=48": {
    file: "search-to-kill-a-mockingbird.xhtml",
  },
  "https://standardebooks.org/ebooks/bram-stoker/dracula": { file: "book-bram-stoker-dracula.xhtml" },
  "https://standardebooks.org/ebooks/mary-shelley/frankenstein": { file: "book-mary-shelley-frankenstein.xhtml" },
  // A placeholder page (200, but no ebook): the book enters the U.S. public domain in 2057.
  "https://standardebooks.org/ebooks/harper-lee/to-kill-a-mockingbird": {
    file: "book-harper-lee-to-kill-a-mockingbird.xhtml",
  },
  "https://standardebooks.org/ebooks/bram-stoker/dracula/downloads/bram-stoker_dracula.epub": {
    file: "download-bram-stoker-dracula-epub.xhtml",
  },
  // The cover the Dracula search page links to (recorded 2026-12-16).
  "https://standardebooks.org/images/covers/bram-stoker_dracula/a02c17aca72aec342c861065c62cd25559a6d960/cover@2x.jpg": {
    file: "cover-bram-stoker-dracula.jpg",
    contentType: "image/jpeg",
  },
  "https://standardebooks.org/ebooks/no-such-author/no-such-book": {
    file: "book-not-found.html",
    status: 404,
    contentType: "text/html; charset=UTF-8",
  },
};

/** Every URL the Connector asked for, in order. */
export interface ReplayFetch {
  (input: string | URL | Request, init?: RequestInit): Promise<Response>;
  requests: { url: string; userAgent: string | null }[];
}

export function replayFetch(): ReplayFetch {
  const requests: ReplayFetch["requests"] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, userAgent: new Headers(init?.headers).get("user-agent") });
    const saved = SAVED[url];
    if (!saved) throw new Error(`no saved Standard Ebooks response for ${url}`);
    const body = readFileSync(new URL(`./responses/${saved.file}`, import.meta.url));
    return new Response(body, {
      status: saved.status ?? 200,
      headers: { "content-type": saved.contentType ?? "application/xhtml+xml; charset=utf-8" },
    });
  };
  return Object.assign(fetch, { requests });
}
