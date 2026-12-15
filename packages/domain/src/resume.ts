import { parseTextLocator } from "./text-locator";
import { sameRelease, type ReadingPosition, type ReleaseRef } from "./index";

/**
 * The page to open a Release on: where I stopped, when my Reading Position is
 * in this Release, else the first. A text spot (as Swift Reading saves in a
 * PDF) counts its section as the page.
 */
export function pageToResume(position: ReadingPosition | null, release: ReleaseRef, pageCount: number): number {
  if (!position || !sameRelease({ sourceId: position.sourceId, id: position.releaseId }, release)) return 0;
  const { location } = position;
  const index = location.kind === "page" ? location.index : (parseTextLocator(location.locator)?.section ?? 0);
  return Math.max(0, Math.min(index, pageCount - 1));
}
