// Fans one search out to every Source at once and reports progress as each answers.
import type { Listing, SearchProgress, SourceSearchState, Title } from "@global-reader/domain";
import type { Connector, SearchQuery } from "../connectors/connector";

export interface SearchTiming {
  /** After this long a Source that hasn't answered is reported as "still searching". */
  stillSearchingAfterMs?: number;
  /** After this long a Source that hasn't answered is given up on and reported as unavailable. */
  giveUpAfterMs?: number;
}

export const DEFAULT_SEARCH_TIMING: Required<SearchTiming> = {
  stillSearchingAfterMs: 5_000,
  giveUpAfterMs: 60_000,
};

/**
 * Asks every Connector at once and calls `onProgress` with a full snapshot at
 * the start and each time a Source's state changes. Resolves once every Source
 * has answered, failed or been given up on, or when `signal` aborts.
 */
export async function searchAllSources(
  connectors: Connector[],
  query: SearchQuery,
  onProgress: (progress: SearchProgress) => void,
  options: SearchTiming & {
    signal?: AbortSignal;
    /** Groups the Listings answered so far into Titles (see known-titles.ts). */
    combine: (listings: Listing[]) => Title[];
    /** Adjusts each Listing a Source gives before it is combined, e.g. to swap in server image URLs. */
    prepareListing?: (connector: Connector, listing: Listing) => Listing;
  },
): Promise<void> {
  const { signal: _signal, prepareListing, combine, ...timingOptions } = options;
  const timing = { ...DEFAULT_SEARCH_TIMING, ...withoutUndefined(timingOptions) };
  const states = new Map<string, SourceSearchState>(connectors.map((c) => [c.source.id, "searching"]));
  const listings = new Map<string, Listing[]>();
  const finished = (state: SourceSearchState | undefined) => state === "answered" || state === "unavailable";

  const report = () => {
    if (options.signal?.aborted) return;
    onProgress({
      sources: connectors.map((c) => ({ source: c.source, state: states.get(c.source.id)! })),
      titles: combine([...listings.values()].flat()),
      done: [...states.values()].every(finished),
    });
  };

  report();
  await Promise.all(
    connectors.map(async (connector) => {
      const id = connector.source.id;
      const controller = new AbortController();
      const stopOnAbort = () => controller.abort();
      options.signal?.addEventListener("abort", stopOnAbort);
      const stillSearching = setTimeout(() => {
        states.set(id, "still-searching");
        report();
      }, timing.stillSearchingAfterMs);
      let giveUp: NodeJS.Timeout | undefined;
      const gaveUp = new Promise<never>((_, reject) => {
        giveUp = setTimeout(() => {
          controller.abort();
          reject(new Error(`${id} did not answer in time`));
        }, timing.giveUpAfterMs);
      });
      try {
        const answer = await Promise.race([connector.search(query, controller.signal), gaveUp]);
        // Hold every Source to the query, in case one ignores part of it.
        const matching = answer.filter((listing) => matchesQuery(listing, query));
        listings.set(id, prepareListing ? matching.map((listing) => prepareListing(connector, listing)) : matching);
        states.set(id, "answered");
      } catch {
        states.set(id, "unavailable");
      } finally {
        clearTimeout(stillSearching);
        clearTimeout(giveUp);
        options.signal?.removeEventListener("abort", stopOnAbort);
      }
      report();
    }),
  );
}

function matchesQuery(listing: Listing, { mediaTypes, contentRatings }: SearchQuery): boolean {
  return (
    (!mediaTypes || mediaTypes.includes(listing.mediaType)) &&
    (!contentRatings || contentRatings.includes(listing.contentRating))
  );
}

function withoutUndefined(timing: SearchTiming): SearchTiming {
  return Object.fromEntries(Object.entries(timing).filter(([, v]) => v !== undefined));
}
