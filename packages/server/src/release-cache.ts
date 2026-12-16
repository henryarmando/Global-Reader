// Keeps each Listing's Releases for a while, so changing the Chapter List's
// languages, Scanlation Group or sort filters what the server already has
// instead of asking the Source again. A Source like MangaDex needs several
// paged feed requests per Listing, and asking on every filter change ran into
// its rate limit and timeouts. Past the fresh window the kept Releases still
// answer at once while fresh ones are asked for in the background, so an old
// Chapter List shows immediately and the next look shows the new one.
import type { Release } from "@global-reader/domain";
import type { Connector } from "./connectors/connector";
import { systemClock, type Clock } from "./connectors/rate-limiter";
import { KeptAnswers, sourceKey, type KeptTiming } from "./kept-answers";

/**
 * `keepForMs`: how long old Releases answer at once while fresh ones are asked for in the
 * background, and stand in when asking again fails. Older ones are waited past.
 */
export type ReleaseCacheTiming = KeptTiming;

/** A few minutes: new Chapters still show up soon, filter changes never ask the Source. */
export const DEFAULT_RELEASE_CACHE_TIMING: ReleaseCacheTiming = { freshForMs: 5 * 60_000, keepForMs: 24 * 60 * 60_000 };

export class ReleaseCache {
  readonly #answers: KeptAnswers<Release[]>;

  constructor(clock: Clock = systemClock, timing: ReleaseCacheTiming = DEFAULT_RELEASE_CACHE_TIMING) {
    this.#answers = new KeptAnswers(clock, timing, true);
  }

  /**
   * A Listing's Releases: kept ones while fresh; kept ones past that, while fresh
   * ones are asked for in the background; else asked for and waited on. A
   * Source is asked once however many callers wait. When asking fails,
   * Releases kept from before are used rather than none; with none kept, the
   * failure is the caller's.
   */
  releases(connector: Connector, listingId: string): Promise<Release[]> {
    return this.#answers.get(sourceKey(connector.source.id, listingId), () => connector.getReleases(listingId));
  }

  /**
   * The Releases kept for a Listing, fresh or old but still usable, without asking
   * its Source; undefined when none are kept. Search uses them to tell whether a
   * Title has anything readable in my languages.
   */
  kept(sourceId: string, listingId: string): Release[] | undefined {
    return this.#answers.kept(sourceKey(sourceId, listingId));
  }
}
