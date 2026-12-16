// Whether a search's Titles have anything readable in my languages, and readable
// Titles first among equally good matches.
//
// Telling must stay cheap: search never asks a Source for a Title's Releases. It
// uses what it already has: the Releases the server keeps from a Chapter List
// already seen (see release-cache.ts), else the languages a Source's search
// answer names. Those names can only rule a Title out (MangaDex names English for
// a Title whose English Chapters are all on an official platform), so a Title is
// marked readable only from kept Releases.
//
// Readability only breaks ties: a Title never moves past another Source's Title
// (Sources' answers follow each other as they arrive) or past a Title whose name
// matches the search differently (see matchTier), so the order search streams in
// stays the order relevance gives.
import { inLanguages, readableIn, type Listing, type Release, type Title } from "@global-reader/domain";
import { sourceKey } from "../kept-answers";
import { normalizeName } from "../text/normalize";

export interface ReadableContext {
  /** My languages. */
  languages: readonly string[];
  /** Whether official links are shown, so External Releases count as something to read. */
  showExternal: boolean;
  /** Releases kept for a Listing, if any, without asking its Source. */
  kept: (sourceId: string, listingId: string) => Release[] | undefined;
}

/**
 * The Titles of a search, each marked with whether it has anything readable in my
 * languages, and within each run of next-to-each-other Titles from one Source that
 * match the search alike (the same matchTier) the Titles with nothing readable last. `titles` come in relevance order, as combined from
 * `listings` (every Source's answer so far, in the order they came).
 */
export function readableFirst(titles: Title[], listings: Listing[], query: string, context: ReadableContext): Title[] {
  const marked = titles.map((title) => withMark(title, context));
  const wanted = normalizeName(query);
  const position = new Map(listings.map((l, i) => [refOf(l), i]));
  // The Source whose answer placed the Title: the one of its Listing that came first.
  const leadSource = (title: Title) =>
    title.listings.reduce((lead, l) => ((position.get(refOf(l)) ?? Infinity) < (position.get(refOf(lead)) ?? Infinity) ? l : lead)).sourceId;
  const runKey = (title: Title) => `${leadSource(title)}\u0000${matchTier(title, wanted)}`;

  const ordered: Title[] = [];
  for (let start = 0; start < marked.length; ) {
    let end = start + 1;
    while (end < marked.length && runKey(marked[end]!) === runKey(marked[start]!)) end++;
    const run = marked.slice(start, end);
    ordered.push(...run.filter((t) => t.readableInMyLanguages !== false), ...run.filter((t) => t.readableInMyLanguages === false));
    start = end;
  }
  return ordered;
}

function withMark(title: Title, context: ReadableContext): Title {
  const each = title.listings.map((listing) => listingReadable(listing, context));
  const readable = each.includes(true) ? true : each.every((r) => r === false) ? false : undefined;
  return readable === undefined ? title : { ...title, readableInMyLanguages: readable };
}

/** True or false when known, undefined when search can't tell. */
function listingReadable(listing: Listing, { languages, showExternal, kept }: ReadableContext): boolean | undefined {
  const releases = kept(listing.sourceId, listing.id);
  if (releases) return readableIn(releases, languages, { showExternal });
  if (listing.languages && !listing.languages.some((language) => inLanguages(languages, language))) return false;
  return undefined;
}

/**
 * How a Title's best name matches the search, best first: 0 the name itself, 1 a name
 * beginning with the words asked for, 2 a name with them together inside, 3 anything
 * else the Source matched (the words apart, or an author's name).
 */
function matchTier(title: Title, wanted: string): number {
  const names = title.listings.flatMap((l) => [l.title, ...(l.alternateTitles ?? [])]).map(normalizeName);
  const tier = (name: string) => {
    if (name === wanted) return 0;
    if (name.startsWith(`${wanted} `)) return 1;
    if (` ${name} `.includes(` ${wanted} `)) return 2;
    return 3;
  };
  return Math.min(...names.map(tier));
}

function refOf(listing: Listing): string {
  return sourceKey(listing.sourceId, listing.id);
}
