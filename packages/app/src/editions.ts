// The editions of a whole Book, as the Edition choice shows them: curated text
// editions before scans, newest first within a Source, and every label telling
// its edition apart from the others.
import type { Release, Source } from "@global-reader/domain";
import { languageName } from "./language-filter";

/** Sources of edited, proofread texts come first; scans of printed books last; any other Source between. */
const SOURCE_RANK: Record<string, number> = {
  "standard-ebooks": 0,
  gutenberg: 1,
  wikisource: 2,
  "open-library": 4,
  "internet-archive-comics": 4,
};
const OTHER_SOURCE = 3;

/** How many editions show before "More editions". */
export const EDITIONS_SHOWN = 4;

export interface Edition {
  release: Release;
  label: string;
}

export function orderEditions(releases: Release[], sources: Source[]): Edition[] {
  const sourceName = (r: Release) => sources.find((s) => s.id === r.sourceId)?.name ?? r.sourceId;
  const rank = (r: Release) => SOURCE_RANK[r.sourceId] ?? OTHER_SOURCE;
  const ordered = [...releases].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      sourceName(a).localeCompare(sourceName(b)) ||
      Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
  );

  const year = (r: Release) => {
    const y = new Date(r.publishedAt).getUTCFullYear();
    return Number.isNaN(y) ? undefined : String(y);
  };
  const parts = (r: Release, title?: string) =>
    [sourceName(r), r.scanlationGroup?.name, title, languageName(r.language), year(r)].filter(Boolean).join(" · ");
  const plain = ordered.map((r) => parts(r));
  const twins = (label: string) => plain.filter((p) => p === label).length;

  // Editions that would read the same are told apart by their own title, where theirs differ...
  const titled = ordered.map((r, i) => (twins(plain[i]!) > 1 ? parts(r, r.chapter.title?.trim() || undefined) : plain[i]!));
  // ...and what still reads the same is numbered, in the order shown.
  const seen = new Map<string, number>();
  return ordered.map((release, i) => {
    const label = titled[i]!;
    const same = titled.filter((t) => t === label).length;
    if (same === 1) return { release, label };
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return { release, label: `${plain[i]} (${n})` };
  });
}
