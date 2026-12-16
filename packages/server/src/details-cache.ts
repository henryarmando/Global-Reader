// Keeps each Listing's details for a while, so opening a Title page again, or
// adding the Title to the Library, shows them at once instead of asking every
// Source again. Details (title, cover, authors, description) change far less
// often than Releases, so they are kept longer than the Release cache keeps
// Releases.
import type { ListingDetails } from "@global-reader/domain";
import { ListingNotFoundError, type Connector } from "./connectors/connector";
import { systemClock, type Clock } from "./connectors/rate-limiter";

export interface DetailsCacheTiming {
  /** How long details are used without asking the Source again. */
  freshForMs: number;
  /** How long old details stand in when asking again fails. */
  keepForMs: number;
}

/** Half an hour: a changed cover or description still shows up the same day, a revisited Title page asks no Source. */
export const DEFAULT_DETAILS_CACHE_TIMING: DetailsCacheTiming = { freshForMs: 30 * 60_000, keepForMs: 24 * 60 * 60_000 };

export class DetailsCache {
  readonly #kept = new Map<string, { fetchedAt: number; details: ListingDetails }>();
  readonly #asking = new Map<string, Promise<ListingDetails>>();

  constructor(
    private readonly clock: Clock = systemClock,
    private readonly timing: DetailsCacheTiming = DEFAULT_DETAILS_CACHE_TIMING,
  ) {}

  /**
   * A Listing's details: kept ones while fresh, else asked for (once, however
   * many callers wait). When asking fails, details kept from before are used
   * rather than none; with none kept, the failure is the caller's.
   */
  details(connector: Connector, listingId: string): Promise<ListingDetails> {
    const key = `${connector.source.id}\u0000${listingId}`;
    const kept = this.#kept.get(key);
    if (kept && this.clock.now() - kept.fetchedAt < this.timing.freshForMs) return Promise.resolve(kept.details);
    const asking = this.#asking.get(key);
    if (asking) return asking;

    const ask = connector
      .getListingDetails(listingId)
      .then((details) => {
        this.#forgetOld();
        this.#kept.set(key, { fetchedAt: this.clock.now(), details });
        return details;
      })
      .catch((error: unknown) => {
        const old = this.#kept.get(key);
        // A Listing the Source no longer has is gone, not just slow to answer.
        const gone = error instanceof ListingNotFoundError;
        if (gone) this.#kept.delete(key);
        if (old && !gone && this.clock.now() - old.fetchedAt < this.timing.keepForMs) return old.details;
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
