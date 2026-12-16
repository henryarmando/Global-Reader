// Keeps each Listing's details for a while, so opening a Title page again, or
// adding the Title to the Library, shows them at once instead of asking every
// Source again. Details (title, cover, authors, description) change far less
// often than Releases, so they are kept longer than the Release cache keeps
// Releases.
import type { ListingDetails } from "@global-reader/domain";
import type { Connector } from "./connectors/connector";
import { systemClock, type Clock } from "./connectors/rate-limiter";
import { KeptAnswers, sourceKey, type KeptTiming } from "./kept-answers";

/** `keepForMs`: how long old details stand in when asking again fails. */
export type DetailsCacheTiming = KeptTiming;

/** Half an hour: a changed cover or description still shows up the same day, a revisited Title page asks no Source. */
export const DEFAULT_DETAILS_CACHE_TIMING: DetailsCacheTiming = { freshForMs: 30 * 60_000, keepForMs: 24 * 60 * 60_000 };

export class DetailsCache {
  readonly #answers: KeptAnswers<ListingDetails>;

  constructor(clock: Clock = systemClock, timing: DetailsCacheTiming = DEFAULT_DETAILS_CACHE_TIMING) {
    this.#answers = new KeptAnswers(clock, timing, false);
  }

  /**
   * A Listing's details: kept ones while fresh, else asked for (once, however
   * many callers wait). When asking fails, details kept from before are used
   * rather than none; with none kept, the failure is the caller's.
   */
  details(connector: Connector, listingId: string): Promise<ListingDetails> {
    return this.#answers.get(sourceKey(connector.source.id, listingId), () => connector.getListingDetails(listingId));
  }
}
