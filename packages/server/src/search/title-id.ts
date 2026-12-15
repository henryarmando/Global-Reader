// A Title has no home of its own: it is the Listings that were combined into
// it. Its id therefore names those Listings, so any later request (the Title
// page, the Chapter List) can find them again without stored state.

export interface ListingRef {
  sourceId: string;
  listingId: string;
}

/** The id of the Title made of these Listings; the same Listings in any order give the same id. */
export function titleIdFor(listings: { sourceId: string; id: string }[]): string {
  return listings
    .map((l) => `${encodeURIComponent(l.sourceId)}:${encodeURIComponent(l.id)}`)
    .sort()
    .join("+");
}

/** The Listings a Title id names; throws for something that isn't a Title id. */
export function listingRefsOf(titleId: string): ListingRef[] {
  const refs = titleId.split("+").map((part) => {
    const [sourceId, listingId, ...rest] = part.split(":");
    if (!sourceId || !listingId || rest.length > 0) throw new Error(`not a Title id: ${titleId}`);
    return { sourceId: decodeURIComponent(sourceId), listingId: decodeURIComponent(listingId) };
  });
  return refs;
}
