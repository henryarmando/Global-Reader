// Combines Listings from different Sources into Titles.
//
// Two Listings are the same Title only when all three agree:
//   - a normalized title or alternate title of one matches one of the other's,
//   - they share an author (compared regardless of name order), and
//   - they have the same Media Type.
// Anything less stays separate: wrongly merging two works is worse than
// showing one work twice.
import type { LatestChapter, Listing, Title } from "@global-reader/domain";
import { titleIdFor } from "./title-id";

/** Groups Listings into Titles, keeping the order in which Titles first appear. */
export function combineListings(listings: Listing[]): Title[] {
  const keys = listings.map(matchKeys);
  const parent = listings.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));

  for (let i = 0; i < listings.length; i++) {
    for (let j = i + 1; j < listings.length; j++) {
      if (sameTitle(keys[i]!, keys[j]!)) parent[root(j)] = root(i);
    }
  }

  const groups = new Map<number, Listing[]>();
  listings.forEach((listing, i) => {
    const group = groups.get(root(i)) ?? [];
    group.push(listing);
    groups.set(root(i), group);
  });
  return [...groups.values()].map(toTitle);
}

function toTitle(group: Listing[]): Title {
  const listings = [...group].sort((a, b) => compareLatest(b.latestChapter, a.latestChapter));
  const lead = listings[0]!;
  return {
    id: titleIdFor(listings),
    title: lead.title,
    mediaType: lead.mediaType,
    authors: lead.authors,
    coverUrl: listings.find((l) => l.coverUrl)?.coverUrl,
    contentRating: lead.contentRating,
    latestChapter: lead.latestChapter,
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

interface MatchKeys {
  mediaType: Listing["mediaType"];
  names: Set<string>;
  authors: Set<string>;
}

function matchKeys(listing: Listing): MatchKeys {
  return {
    mediaType: listing.mediaType,
    names: new Set([listing.title, ...(listing.alternateTitles ?? [])].map(normalize).filter(Boolean)),
    authors: new Set(listing.authors.map(normalizeAuthor).filter(Boolean)),
  };
}

function sameTitle(a: MatchKeys, b: MatchKeys): boolean {
  if (a.mediaType !== b.mediaType) return false;
  if (![...a.names].some((n) => b.names.has(n))) return false;
  if (a.authors.size === 0 && b.authors.size === 0) return true;
  return [...a.authors].some((n) => b.authors.has(n));
}

/** Lower case, accents and apostrophes dropped, other punctuation as spaces. */
function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’ʼ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** "Austen, Jane" and "Jane Austen" compare equal. */
function normalizeAuthor(name: string): string {
  return normalize(name).split(" ").filter(Boolean).sort().join(" ");
}
