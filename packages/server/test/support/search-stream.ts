// Reads the streamed search response (newline-delimited JSON, one Search
// Progress snapshot per line) the way the app does.
import type { SearchProgress } from "@global-reader/domain";

export interface SearchStream {
  /** The next snapshot; rejects when the stream ends without one. */
  next(): Promise<SearchProgress>;
  /** Reads snapshots until one matches, and returns it. */
  until(predicate: (progress: SearchProgress) => boolean): Promise<SearchProgress>;
  /** Reads to the end and returns the last snapshot. */
  final(): Promise<SearchProgress>;
}

export function readSearch(res: Response): SearchStream {
  if (!res.body) throw new Error("search response has no body");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  const lines: string[] = [];

  async function nextOrUndefined(): Promise<SearchProgress | undefined> {
    while (lines.length === 0) {
      const { value, done } = await reader.read();
      if (done) {
        if (buffered.trim()) lines.push(buffered);
        buffered = "";
        if (lines.length === 0) return undefined;
        break;
      }
      buffered += value;
      const parts = buffered.split("\n");
      buffered = parts.pop()!;
      lines.push(...parts.filter((p) => p.trim()));
    }
    return JSON.parse(lines.shift()!) as SearchProgress;
  }

  const stream: SearchStream = {
    async next() {
      const progress = await nextOrUndefined();
      if (!progress) throw new Error("search stream ended");
      return progress;
    },
    async until(predicate) {
      for (;;) {
        const progress = await stream.next();
        if (predicate(progress)) return progress;
      }
    },
    async final() {
      let last: SearchProgress | undefined;
      for (let p = await nextOrUndefined(); p; p = await nextOrUndefined()) last = p;
      if (!last) throw new Error("search stream was empty");
      return last;
    },
  };
  return stream;
}
