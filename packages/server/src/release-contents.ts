// Keeps a Release's content, as its Source gave it, for a short while, so
// opening a Release asks the Source once: the content route and then every
// file route of that open share one answer. Some content is short-lived (a
// Standard Ebooks download token lasts about half a minute, a MangaDex@Home
// node a few minutes), so nothing is kept for long, only in memory, and a file
// that fails from kept content is asked for again (see `again`).
import type { Connector, SourceReleaseContent } from "./connectors/connector";
import { systemClock, type Clock } from "./connectors/rate-limiter";

/** Long enough for one open (content, then its files); short enough not to outlive a download token by much. */
export const RELEASE_CONTENT_KEEP_MS = 30_000;
const MAX_KEPT = 100;

/** A Release's content, and whether this call asked the Source for it (rather than using a kept answer). */
export interface Resolved {
  content: SourceReleaseContent;
  fresh: boolean;
}

export class ReleaseContents {
  readonly #kept = new Map<string, { at: number; content: Promise<SourceReleaseContent> }>();

  constructor(
    private readonly clock: Clock = systemClock,
    private readonly keepForMs = RELEASE_CONTENT_KEEP_MS,
  ) {}

  /**
   * The Release's content: a kept answer while it is recent, else asked for
   * (once, however many callers wait). Failures are the caller's and are not kept.
   */
  async get(connector: Connector, releaseId: string): Promise<Resolved> {
    const key = `${connector.source.id}\u0000${releaseId}`;
    const now = this.clock.now();
    for (const [k, entry] of this.#kept) if (now - entry.at >= this.keepForMs) this.#kept.delete(k);
    const kept = this.#kept.get(key);
    if (kept) return { content: await kept.content, fresh: false };
    const content = connector.getReleaseContent(releaseId);
    this.#kept.set(key, { at: now, content });
    if (this.#kept.size > MAX_KEPT) this.#kept.delete(this.#kept.keys().next().value!);
    try {
      return { content: await content, fresh: true };
    } catch (error) {
      if (this.#kept.get(key)?.content === content) this.#kept.delete(key);
      throw error;
    }
  }

  /**
   * Asks the Source again, for when a file named in kept content failed (its
   * download token may have expired). Drops the kept answer unless someone
   * already replaced it.
   */
  async again(connector: Connector, releaseId: string, stale: SourceReleaseContent): Promise<Resolved> {
    const key = `${connector.source.id}\u0000${releaseId}`;
    const kept = this.#kept.get(key);
    if (kept && (await kept.content.catch(() => undefined)) === stale && this.#kept.get(key) === kept) {
      this.#kept.delete(key);
    }
    return this.get(connector, releaseId);
  }
}
