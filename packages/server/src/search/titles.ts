// When two Listings from different Sources are the same Title.
//
// Two Listings are the same Title only when all three agree:
//   - a normalized title or alternate title of one matches one of the other's,
//   - they share an author (compared regardless of name order), and
//   - they have the same Media Type.
// Anything less stays separate: wrongly merging two works is worse than
// showing one work twice. Listings without any author therefore never merge.
// Grouping is not transitive: a Listing joins a Title only when it matches
// every Listing already in it (see known-titles.ts).
import type { LatestChapter, Listing, Title } from "@global-reader/domain";
import { normalizeName } from "../text/normalize";

/** The parts of a Listing that decide whether it is the same Title as another. */
export type ListingNames = Pick<Listing, "title" | "alternateTitles" | "authors" | "mediaType">;

export interface MatchKeys {
  mediaType: Listing["mediaType"];
  names: Set<string>;
  authors: Set<string>;
}

export function matchKeys(listing: ListingNames): MatchKeys {
  return {
    mediaType: listing.mediaType,
    names: new Set([listing.title, ...(listing.alternateTitles ?? [])].map(normalizeName).filter(Boolean)),
    authors: new Set(listing.authors.map(normalizeAuthor).filter(Boolean)),
  };
}

/** Whether two Listings pass all three checks. */
export function sameTitle(a: MatchKeys, b: MatchKeys): boolean {
  if (a.mediaType !== b.mediaType) return false;
  if (![...a.names].some((n) => b.names.has(n))) return false;
  return [...a.authors].some((n) => b.authors.has(n));
}

/** The Title made of these Listings, with the Source that has the most recent Chapter leading. */
export function titleOf(id: string, group: Listing[]): Title {
  const listings = [...group].sort((a, b) => compareLatest(b.latestChapter, a.latestChapter));
  const lead = listings[0]!;
  return {
    id,
    title: lead.title,
    mediaType: lead.mediaType,
    authors: lead.authors,
    coverUrl: listings.find((l) => l.coverUrl)?.coverUrl,
    contentRating: lead.contentRating,
    latestChapter: lead.latestChapter,
    status: listings.find((l) => l.status && l.status !== "Unknown")?.status ?? "Unknown",
    listings,
  };
}

/** Orders by Chapter number, then by date; a Listing with no known latest Chapter is oldest. */
function compareLatest(a: LatestChapter | undefined, b: LatestChapter | undefined): number {
  if (!a || !b) return (a ? 1 : 0) - (b ? 1 : 0);
  const byNumber = (a.number ?? -Infinity) - (b.number ?? -Infinity);
  if (byNumber !== 0 && !Number.isNaN(byNumber)) return byNumber;
  return Date.parse(a.publishedAt) - Date.parse(b.publishedAt);
}

/** "Austen, Jane" and "Jane Austen" compare equal. */
function normalizeAuthor(name: string): string {
  return normalizeName(name).split(" ").filter(Boolean).sort().join(" ");
}
