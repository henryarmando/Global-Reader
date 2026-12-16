// The Chapter List rule: merge every Release of a Title into one ordered list
// with one chosen Release per Chapter. See GLOSSARY.md (Chapter List, Gap).
import { inLanguages, languageCode } from "./language";
import { isExternal, sameRelease, type Chapter, type ChapterList, type ChapterListRow, type Gap, type OtherLanguageChapter, type Release, type ReleaseRef } from "./index";

export interface ChapterListOptions {
  /** Only Releases in these languages (see inLanguages: "en" takes in "en-US"). Omitted means every language. */
  languages?: string[];
  /** The Title's preferred Scanlation Group: its Release is chosen whenever it has one. */
  preferredGroupId?: string;
  /** Only Chapters this Scanlation Group has released, showing its Release. Gaps are kept; Chapters only in other languages are not. */
  scanlationGroupId?: string;
  /** Oldest-first (story order) unless "newest". */
  sort?: "oldest" | "newest";
  /** The Chapters I have read, by `chapterKey`; their rows are marked `read`. */
  readChapters?: Iterable<string>;
  /**
   * Include External Releases (read only on an official platform). Off by default
   * (ADR 0007): they are left out entirely, so a Chapter only on an official
   * platform is a Gap.
   */
  showExternal?: boolean;
}

/**
 * Builds a Title's Chapter List from the Releases of all its Listings.
 *
 * - One row per Chapter number; Releases are never matched across different
 *   numbers, so two Sources that number a Chapter differently give two rows.
 * - External Releases are left out unless `showExternal`.
 * - The chosen Release is the one readable here of the preferred Scanlation Group,
 *   else the newest one readable here, else (only External Releases) the newest
 *   External Release: never an External Release while one is readable here.
 *   Filtering by a Scanlation Group shows that group's Release, external or not.
 * - A Chapter without a number sorts by release date after the numbered
 *   Chapter it follows; extras with the same title share a row.
 * - A Chapter with no Release in `languages` but Releases in others is an
 *   `other-language` row naming those languages, never read, downloaded or next.
 * - A whole-number Chapter between the lowest and highest known one that no
 *   Source has in any language is a Gap; missing decimal Chapters are not.
 * - `groupChanged` marks the row (in story order) where the chosen group changes
 *   from the last row readable here; rows only on an official platform never are.
 */
export function buildChapterList(releases: Release[], options: ChapterListOptions = {}): ChapterList {
  const { languages, scanlationGroupId, preferredGroupId, sort = "oldest" } = options;
  const read = new Set(options.readChapters);
  const known = releases.filter((r) => listed(r, options));
  const mine = (r: Release) => !languages || inLanguages(languages, r.language);

  const chapters = new Map<string, Release[]>();
  for (const release of known) {
    const key = chapterKey(release);
    chapters.set(key, [...(chapters.get(key) ?? []), release]);
  }

  const numbered: Placed[] = [];
  const extras: Placed[] = [];
  for (const candidates of chapters.values()) {
    const readable = candidates.filter(mine);
    const row = readable.length
      ? toRow(readable, { scanlationGroupId, preferredGroupId }, read.has(chapterKey(candidates[0]!)))
      : toOtherLanguage(candidates);
    const placed = { row, at: Math.min(...(readable.length ? readable : candidates).map(time)) };
    (row.chapter.number === undefined ? extras : numbered).push(placed);
  }

  const rows = placeExtras(numbered, extras);
  let lastReadable: ChapterListRow | undefined;
  for (const row of rows) {
    if (row.kind !== "chapter" || isExternal(row.chosen)) continue;
    if (lastReadable) row.groupChanged = groupOf(row) !== groupOf(lastReadable);
    lastReadable = row;
  }

  // Filtering by a Scanlation Group leaves out Chapters only in other languages, as it does other groups' Chapters.
  const shown = scanlationGroupId ? rows.filter((r) => r.kind === "chapter" && groupOf(r) === scanlationGroupId) : rows;
  const list = withGaps(shown, gapsBetween(known, releases));
  return sort === "newest" ? list.reverse() : list;
}

/** A language a Title has Releases in: its Chapters readable here and its Official Platforms. */
export interface LanguageChapters {
  /** The language as `languageCode` writes it ("pt-br"), so it can be added to my languages. */
  language: string;
  /**
   * How many Chapters have a Release readable here in it. Counts Chapters only on
   * an official platform too while official links are shown, as the Chapter List does.
   */
  chapters: number;
  /**
   * The Official Platforms its External Releases are read on, by name, whether
   * official links are shown or not (ADR 0008).
   */
  officialPlatforms: string[];
}

/**
 * Each language a Title has Releases in, the one with the most Chapters first: what
 * the Chapter List offers when nothing is readable in my languages. A Chapter is
 * counted once per language, however many Releases it has in that language.
 */
export function chaptersByLanguage(releases: Release[], options: { showExternal?: boolean } = {}): LanguageChapters[] {
  const languages = new Map<string, { chapters: Set<string>; platforms: Set<string> }>();
  for (const release of releases) {
    const code = languageCode(release.language);
    const language = languages.get(code) ?? { chapters: new Set(), platforms: new Set() };
    languages.set(code, language);
    if (isExternal(release)) language.platforms.add(release.external.platform);
    if (listed(release, options)) language.chapters.add(chapterKey(release));
  }
  return [...languages]
    .map(([language, { chapters, platforms }]) => ({
      language,
      chapters: chapters.size,
      officialPlatforms: [...platforms].sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => b.chapters - a.chapters || a.language.localeCompare(b.language));
}

/**
 * Whether any Chapter is readable in one of `languages`, as the Chapter List would show it:
 * External Releases count only while official links are shown.
 */
export function readableIn(releases: Release[], languages: readonly string[], options: { showExternal?: boolean } = {}): boolean {
  return releases.some((r) => listed(r, options) && inLanguages(languages, r.language));
}

/** Whether the Chapter List shows a Release at all: an External Release only while official links are shown (ADR 0007). */
function listed(release: Release, options: { showExternal?: boolean }): boolean {
  return !isExternal(release) || options.showExternal === true;
}

/**
 * Names the Chapter a Release is of: Releases with the same key share a Chapter
 * List row. Stable across Sources, so it can be stored (as for read Chapters).
 */
export function chapterKey(release: Pick<Release, "chapter" | "sourceId" | "id">): string {
  const { number, title } = release.chapter;
  if (number !== undefined) return `n:${number}`;
  return title ? `t:${title.trim().toLowerCase()}` : `r:${release.sourceId}/${release.id}`;
}

/** The index of the row that shows a Release, chosen or as an alternative; -1 when none does. */
export function rowOf(rows: ChapterListRow[], release: ReleaseRef): number {
  return rows.findIndex((row) => [row.chosen, ...row.alternatives].some((r) => sameRelease(r, release)));
}

/**
 * The Chapter after the one open: the row after the open Release's row, whichever
 * of that row's Releases it is. A Release the Chapter List doesn't show (another
 * language, or a Listing that didn't answer just now) is placed by its Chapter:
 * the row after the last one at or below its number, or after the extra with its
 * title. Undefined when it is the last row, or when it can't be placed at all.
 */
export function nextChapter(
  rows: ChapterListRow[],
  open: { release: ReleaseRef; chapter?: Chapter },
): ChapterListRow | undefined {
  const at = rowOf(rows, open.release);
  if (at >= 0) return rows[at + 1];
  const chapter = open.chapter;
  if (!chapter) return undefined;
  const { number } = chapter;
  if (number === undefined) {
    const key = chapterKey({ chapter, sourceId: open.release.sourceId, id: open.release.id });
    const same = rows.findIndex((row) => chapterKey(row.chosen) === key);
    return same >= 0 ? rows[same + 1] : undefined;
  }
  let before = -1;
  rows.forEach((row, i) => {
    if (row.chapter.number !== undefined && row.chapter.number <= number) before = i;
  });
  return rows[before + 1];
}

function toRow(
  candidates: Release[],
  groups: { scanlationGroupId?: string; preferredGroupId?: string },
  read: boolean,
): ChapterListRow {
  const sorted = [...candidates].sort((a, b) => time(b) - time(a));
  const of = (groupId: string | undefined) => (r: Release) => groupId !== undefined && r.scanlationGroup?.id === groupId;
  const here = sorted.filter((r) => !isExternal(r));
  const chosen =
    sorted.find(of(groups.scanlationGroupId)) ??
    here.find(of(groups.preferredGroupId)) ??
    here[0] ??
    sorted[0]!;
  const chapter: Chapter = {
    ...chosen.chapter,
    volume: chosen.chapter.volume ?? sorted.find((r) => r.chapter.volume !== undefined)?.chapter.volume,
  };
  return {
    kind: "chapter",
    chapter,
    chosen,
    alternatives: sorted.filter((r) => r !== chosen),
    groupChanged: false,
    read,
  };
}

/** A Chapter List row before it is placed, with when its first Release shown came out. */
interface Placed {
  row: ChapterListRow | OtherLanguageChapter;
  at: number;
}

/** Orders numbered Chapters by number and puts each unnumbered one after the last numbered Chapter released before it. */
function placeExtras(numbered: Placed[], extras: Placed[]): (ChapterListRow | OtherLanguageChapter)[] {
  const placed = numbered.map(({ row, at }) => ({ row, anchor: row.chapter.number!, extra: 0, at }));
  for (const { row, at } of extras) {
    const before = placed.filter((p) => !p.extra && p.at <= at).map((p) => p.anchor);
    placed.push({ row, anchor: before.length ? Math.max(...before) : -Infinity, extra: 1, at });
  }
  placed.sort((a, b) => a.anchor - b.anchor || a.extra - b.extra || a.at - b.at);
  return placed.map((p) => p.row);
}

/** A Chapter with Releases only in languages other than mine. */
function toOtherLanguage(candidates: Release[]): OtherLanguageChapter {
  const sorted = [...candidates].sort((a, b) => time(b) - time(a));
  const newest = sorted[0]!;
  return {
    kind: "other-language",
    chapter: {
      ...newest.chapter,
      volume: newest.chapter.volume ?? sorted.find((r) => r.chapter.volume !== undefined)?.chapter.volume,
    },
    languages: [...new Set(sorted.map((r) => languageCode(r.language)))].sort(),
  };
}

/**
 * Every missing whole-number Chapter between the lowest and highest known one.
 * Counts Releases in every language: a Chapter some Source has, even only in a
 * language I don't read, is not a Gap. A Gap that `all` (hidden External
 * Releases included) has on an official platform is marked `officialOnly`.
 */
function gapsBetween(releases: Release[], all: Release[]): Gap[] {
  const official = new Set(all.filter(isExternal).map((r) => r.chapter.number));
  const known = new Map<number, Chapter>();
  for (const { chapter } of releases) {
    if (chapter.number === undefined) continue;
    const seen = known.get(chapter.number);
    known.set(chapter.number, { number: chapter.number, volume: seen?.volume ?? chapter.volume });
  }
  const numbered = [...known.values()].sort((a, b) => a.number! - b.number!);
  const gaps: Gap[] = [];
  for (let i = 1; i < numbered.length; i++) {
    const before = numbered[i - 1]!;
    const after = numbered[i]!;
    // A Gap sits in a Volume only when the Chapters on both sides agree on it.
    const volume = before.volume === after.volume ? before.volume : undefined;
    for (let n = Math.floor(before.number!) + 1; n < after.number!; n++) {
      const gap: Gap = volume === undefined ? { kind: "gap", number: n } : { kind: "gap", number: n, volume };
      if (official.has(n)) gap.officialOnly = true;
      gaps.push(gap);
    }
  }
  return gaps;
}

/** Inserts each Gap before the first row with a higher Chapter number. */
function withGaps(rows: (ChapterListRow | OtherLanguageChapter)[], gaps: Gap[]): ChapterList {
  const list: ChapterList = [];
  let next = 0;
  for (const row of rows) {
    const number = row.chapter.number;
    while (number !== undefined && next < gaps.length && gaps[next]!.number < number) list.push(gaps[next++]!);
    list.push(row);
  }
  list.push(...gaps.slice(next));
  return list;
}

function groupOf(row: ChapterListRow): string | undefined {
  return row.chosen.scanlationGroup?.id;
}

function time(release: Release): number {
  return Date.parse(release.publishedAt);
}
