// When two Listings from different Sources are the same Title.
//
// Two Listings are the same Title only when all three agree:
//   - a normalized title or alternate title of one matches one of the other's,
//   - they share an author (compared regardless of name order; see sameAuthor), and
//   - they have the same Media Type.
// A one-shot or pilot marked as such in its title ("Ruri Dragon (Oneshot)") is a
// separate work from the series it shares a name with, so it only matches
// another one-shot.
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
  authors: AuthorName[];
  /** The Listing's own title marks it as a one-shot or pilot. */
  oneShot: boolean;
}

/** "(Oneshot)", "[One-shot]", "- One Shot", "(Pilot)": how Sources mark a one-shot beside its series. */
const ONE_SHOT = /(^|[\s([\-–—:])(one[\s-]?shot|pilot)\s*[)\]]?\s*$/i;

export function matchKeys(listing: ListingNames): MatchKeys {
  return {
    mediaType: listing.mediaType,
    names: new Set([listing.title, ...(listing.alternateTitles ?? [])].map(normalizeName).filter(Boolean)),
    authors: listing.authors.map(authorName).filter((a) => a.words.length > 0),
    oneShot: ONE_SHOT.test(listing.title.trim()),
  };
}

/** Whether two Listings pass all three checks. */
export function sameTitle(a: MatchKeys, b: MatchKeys): boolean {
  if (a.mediaType !== b.mediaType || a.oneShot !== b.oneShot) return false;
  if (![...a.names].some((n) => b.names.has(n))) return false;
  return a.authors.some((x) => b.authors.some((y) => sameAuthor(x, y)));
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

interface AuthorName {
  /** Normalized words in the order given. */
  words: string[];
  /** The same words sorted, so "Yamazaki Kore" equals "Kore Yamazaki". */
  sorted: string;
  /** Given names, first name first, when the name reads "First Middle Last" (or "Last, First Middle"). */
  given: string[];
  surname: string;
}

function authorName(name: string): AuthorName {
  const comma = name.indexOf(",");
  const ordered = comma < 0 ? name : `${name.slice(comma + 1)} ${name.slice(0, comma)}`;
  const words = normalizeName(ordered).split(" ").filter(Boolean);
  return { words, sorted: [...words].sort().join(" "), given: words.slice(0, -1), surname: words.at(-1) ?? "" };
}

/**
 * Two names are one author when they have the same words in any order ("Austen, Jane" and
 * "Jane Austen"), or the same surname and the same full first name, with middle names that one
 * Source leaves out or shortens to an initial ("Mary Shelley", "Mary W. Shelley" and
 * "Mary Wollstonecraft Shelley"). A surname alone or an initial for a first name is not enough:
 * "M. Shelley" could be anyone.
 */
function sameAuthor(a: AuthorName, b: AuthorName): boolean {
  if (a.sorted === b.sorted) return true;
  if (a.surname !== b.surname || a.given.length === 0 || b.given.length === 0) return false;
  const [firstA, ...middleA] = a.given;
  const [firstB, ...middleB] = b.given;
  if (firstA !== firstB || firstA!.length < 2) return false;
  const [shorter, longer] = middleA.length <= middleB.length ? [middleA, middleB] : [middleB, middleA];
  let i = 0;
  for (const name of longer) if (i < shorter.length && sameGivenName(shorter[i]!, name)) i++;
  return i === shorter.length;
}

/** "w" (an initial) and "wollstonecraft" are the same given name. */
function sameGivenName(a: string, b: string): boolean {
  if (a === b) return true;
  return (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b));
}
