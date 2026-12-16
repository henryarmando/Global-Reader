// Keeps each Listing's Releases for a while, so changing the Chapter List's
// languages, Scanlation Group or sort filters what the server already has
// instead of asking the Source again. A Source like MangaDex needs several
// paged feed requests per Listing, and asking on every filter change ran into
// its rate limit and timeouts. Past the fresh window the kept Releases still
// answer at once while fresh ones are asked for in the background, so an old
// Chapter List shows immediately and the next look shows the new one.
import type { Release } from "@global-reader/domain";
import { ListingNotFoundError, type Connector } from "./connectors/connector";
import { systemClock, type Clock } from "./connectors/rate-limiter";

export interface ReleaseCacheTiming {
  /** How long Releases are used without asking the Source again. */
  freshForMs: number;
  /**
   * How long old Releases answer at once while fresh ones are asked for in the
   * background, and stand in when asking again fails. Older ones are waited past.
   */
  keepForMs: number;
}

/** A few minutes: new Chapters still show up soon, filter changes never ask the Source. */
export const DEFAULT_RELEASE_CACHE_TIMING: ReleaseCacheTiming = { freshForMs: 5 * 60_000, keepForMs: 24 * 60 * 60_000 };

export class ReleaseCache {
  readonly #kept = new Map<string, { fetchedAt: number; releases: Release[] }>();
  readonly #asking = new Map<string, Promise<Release[]>>();

  constructor(
    private readonly clock: Clock = systemClock,
    private readonly timing: ReleaseCacheTiming = DEFAULT_RELEASE_CACHE_TIMING,
  ) {}

  /**
   * A Listing's Releases: kept ones while fresh; kept ones past that, while fresh
   * ones are asked for in the background; else asked for and waited on. A
   * Source is asked once however many callers wait. When asking fails,
   * Releases kept from before are used rather than none; with none kept, the
   * failure is the caller's.
   */
  releases(connector: Connector, listingId: string): Promise<Release[]> {
    const key = `${connector.source.id}\u0000${listingId}`;
    const age = (kept: { fetchedAt: number }) => this.clock.now() - kept.fetchedAt;
    const kept = this.#kept.get(key);
    if (kept && age(kept) < this.timing.freshForMs) return Promise.resolve(kept.releases);
    if (kept && age(kept) < this.timing.keepForMs) {
      // Old but usable: answer now; the refresh's failure keeps these.
      this.#ask(connector, listingId, key).catch(() => {});
      return Promise.resolve(kept.releases);
    }
    return this.#ask(connector, listingId, key);
  }

  /**
   * The Releases kept for a Listing, fresh or old but still usable, without asking
   * its Source; undefined when none are kept. Search uses them to tell whether a
   * Title has anything readable in my languages.
   */
  kept(sourceId: string, listingId: string): Release[] | undefined {
    const kept = this.#kept.get(`${sourceId}\u0000${listingId}`);
    return kept && this.clock.now() - kept.fetchedAt < this.timing.keepForMs ? kept.releases : undefined;
  }

  #ask(connector: Connector, listingId: string, key: string): Promise<Release[]> {
    const asking = this.#asking.get(key);
    if (asking) return asking;

    const ask = connector
      .getReleases(listingId)
      .then((releases) => {
        this.#forgetOld();
        this.#kept.set(key, { fetchedAt: this.clock.now(), releases });
        return releases;
      })
      .catch((error: unknown) => {
        const old = this.#kept.get(key);
        // A Listing the Source no longer has is gone, not just slow to answer.
        if (error instanceof ListingNotFoundError) {
          this.#kept.delete(key);
          throw error;
        }
        if (old && this.clock.now() - old.fetchedAt < this.timing.keepForMs) return old.releases;
        throw error;
      })
      .finally(() => this.#asking.delete(key));
    this.#asking.set(key, ask);
    return ask;
  }

  #forgetOld(): void {
    const now = this.clock.now();
    for (const [key, kept] of this.#kept) if (now - kept.fetchedAt >= this.timing.keepForMs) this.#kept.delete(key);
  }
}
