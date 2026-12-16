// The benchmark's pure parts: per-Source search times from a search's stream, and the
// Markdown table a run writes. run.ts does the measuring.
import type { SearchProgress, Source, SourceSearchState } from "@global-reader/domain";

/** One snapshot of a search's stream, with when it arrived (ms since the request). */
export interface SearchSnapshot {
  atMs: number;
  progress: SearchProgress;
}

export interface SourceSearchTiming {
  source: Source;
  /** Where the Source ended up: "answered", "unavailable", or still searching when the stream ended. */
  state: SourceSearchState;
  /** When a Title with this Source's Listing first appeared; absent if none did. */
  firstResultMs?: number;
  /** When the Source answered or failed; absent if it never did. */
  answeredMs?: number;
}

export interface SearchTimings {
  /** When the search said it was done; absent if the stream ended first. */
  doneMs?: number;
  sources: SourceSearchTiming[];
}

const FINISHED: readonly SourceSearchState[] = ["answered", "unavailable"];

export function searchTimings(snapshots: SearchSnapshot[]): SearchTimings {
  const bySource = new Map<string, SourceSearchTiming>();
  let doneMs: number | undefined;
  for (const { atMs, progress } of snapshots) {
    const withResults = new Set(progress.titles.flatMap((t) => t.listings.map((l) => l.sourceId)));
    for (const { source, state } of progress.sources) {
      const timing = bySource.get(source.id) ?? { source, state };
      timing.state = state;
      if (timing.firstResultMs === undefined && withResults.has(source.id)) timing.firstResultMs = atMs;
      if (timing.answeredMs === undefined && FINISHED.includes(state)) timing.answeredMs = atMs;
      bySource.set(source.id, timing);
    }
    if (doneMs === undefined && progress.done) doneMs = atMs;
  }
  return { ...(doneMs === undefined ? {} : { doneMs }), sources: [...bySource.values()] };
}

/** A time, or why there is none (e.g. "blocked", "timed out"). */
export interface Measurement {
  ms?: number;
  note?: string;
}

export interface ColdWarm<T> {
  /** The first time this server process was asked for it. */
  cold: T;
  /** Asked again straight after, on the same server. */
  warm: T;
}

export interface TitlePageTimes {
  /** The Title's details answer (/api/titles/:id). */
  details: Measurement;
  /** The Chapter List answer (/api/titles/:id/chapters). */
  chapters: Measurement;
  /** The Read button (a book) or the first Chapter's link (otherwise) on screen. */
  readVisible: Measurement;
}

export interface ReaderTimes {
  /** The Release content answer. */
  content: Measurement;
  /** Text laid out into pages, or the first page image shown. */
  firstContent: Measurement;
}

export interface TitleRun {
  name: string;
  search: ColdWarm<SearchTimings>;
  titlePage?: ColdWarm<TitlePageTimes>;
  /** `release` names the Source of the Release opened. */
  reader?: ColdWarm<ReaderTimes> & { release: string };
  /** Why part of this Title wasn't measured. */
  note?: string;
}

export interface BenchmarkRun {
  date: string;
  commit: string;
  environment: string[];
  notes: string[];
  server: { startMs: number; rssBeforeFirstSearchMb?: number; rssAfterFirstSearchMb?: number };
  titles: TitleRun[];
}

const NONE = "—";

export function formatMs(ms: number | undefined): string {
  if (ms === undefined) return NONE;
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

function cell(m: Measurement | undefined): string {
  if (!m) return NONE;
  const time = formatMs(m.ms);
  return m.note ? `${time} (${m.note})` : time;
}

function table(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

function searchRows(t: TitleRun): string[][] {
  const warmBySource = new Map(t.search.warm.sources.map((s) => [s.source.id, s]));
  const answered = (s?: SourceSearchTiming) =>
    cell(s && { ms: s.answeredMs, note: s.state === "answered" ? undefined : s.state });
  const rows = t.search.cold.sources.map((cold) => {
    const warm = warmBySource.get(cold.source.id);
    return [t.name, cold.source.name, formatMs(cold.firstResultMs), answered(cold), formatMs(warm?.firstResultMs), answered(warm)];
  });
  rows.push([t.name, "All Sources done", "", formatMs(t.search.cold.doneMs), "", formatMs(t.search.warm.doneMs)]);
  return rows;
}

export function formatReport(run: BenchmarkRun): string {
  const { server } = run;
  const memory =
    server.rssBeforeFirstSearchMb === undefined
      ? ""
      : `; memory ${server.rssBeforeFirstSearchMb} MB before the first search, ${server.rssAfterFirstSearchMb ?? NONE} MB after`;
  const facts = [`Date: ${run.date}`, `Commit: ${run.commit}`, ...run.environment, `Server start: ${formatMs(server.startMs)}${memory}`];
  const unmeasured = run.titles.filter((t) => t.note);

  return [
    "# Global Reader speed benchmark",
    facts.map((f) => `- ${f}`).join("\n"),
    ...(run.notes.length ? ["Notes:", run.notes.map((n) => `- ${n}`).join("\n")] : []),
    "## Search",
    "Times from sending the search: when the Source's first result arrived, and when it answered (or failed).",
    table(
      ["Title", "Source", "Cold first result", "Cold answered", "Warm first result", "Warm answered"],
      run.titles.flatMap(searchRows),
    ),
    "## Title page",
    "Times from opening the Title page: its details and Chapter List answers, and Read visible.",
    table(
      ["Title", "Cold details", "Cold Chapter List", "Cold Read visible", "Warm details", "Warm Chapter List", "Warm Read visible"],
      run.titles.map(({ name, titlePage: p }) => [
        name,
        ...[p?.cold, p?.warm].flatMap((x) => [cell(x?.details), cell(x?.chapters), cell(x?.readVisible)]),
      ]),
    ),
    "## Reader",
    "Times from opening the reader: the Release content answer, and the first content shown.",
    table(
      ["Title", "Release from", "Cold content", "Cold first content", "Warm content", "Warm first content"],
      run.titles.map(({ name, reader: r }) => [
        name,
        r?.release ?? NONE,
        ...[r?.cold, r?.warm].flatMap((x) => [cell(x?.content), cell(x?.firstContent)]),
      ]),
    ),
    ...(unmeasured.length
      ? ["## Titles not measured in full", unmeasured.map((t) => `- ${t.name}: ${t.note}`).join("\n")]
      : []),
  ].join("\n\n") + "\n";
}
