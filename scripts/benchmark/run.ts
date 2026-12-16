// Speed benchmark: starts the real server with the real Connectors and times search, the Title
// page and the reader for a fixed set of Titles, cold and warm, against live Sources.
// Run by hand only (`npm run benchmark`); never part of `npm test` or CI. See the README.
//
//   npm run benchmark                      build the app and the server bundle, run, write
//                                          docs/benchmarks/<date>-<commit>.md
//   npm run benchmark -- --out file.md     write the table somewhere else
//   npm run benchmark -- --no-build        reuse packages/app/dist and packages/server/dist as they are
//   npm run benchmark -- --only Dracula    measure some Titles only (repeatable)
//   npm run benchmark -- --note "..."      add a line to the table's notes (repeatable)
//   npm run benchmark -- --server tsx      start the server from source through tsx (as the
//                                          baseline did) instead of the prebuilt bundle
//
// Request volume is small on purpose: one server, one search per Title and one repeat, each Title
// page and one Chapter opened twice. The server's Connectors keep their own rate limits and
// generic User-Agent; GLOBAL_READER_CONTACT is not passed on, so nothing personal is sent.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { arch, cpus, platform, release, tmpdir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium, type Browser, type Page } from "@playwright/test";
import type { MediaType, SearchProgress, Title } from "@global-reader/domain";
import {
  formatReport,
  searchTimings,
  type BenchmarkRun,
  type Measurement,
  type ReaderTimes,
  type SearchSnapshot,
  type SearchTimings,
  type TitlePageTimes,
  type TitleRun,
} from "./report";
import { serverLaunch, type ServerMode } from "./server-launch";

interface BenchmarkTitle {
  name: string;
  query: string;
  mediaType: MediaType;
  /** Picks the Title out of the search's results. */
  matches: (title: Title) => boolean;
}

const TITLES: BenchmarkTitle[] = [
  { name: "Moby-Dick", query: "Moby Dick", mediaType: "Book", matches: (t) => /^moby[- ]dick\b/i.test(t.title) },
  { name: "Dracula", query: "Dracula", mediaType: "Book", matches: (t) => /^dracula$/i.test(t.title) && t.authors.some((a) => /stoker/i.test(a)) },
  { name: "Chainsaw Man", query: "Chainsaw Man", mediaType: "Manga", matches: (t) => /^chainsaw man$/i.test(t.title) },
  { name: "Buster Brown", query: "Buster Brown", mediaType: "Comic", matches: (t) => /buster brown/i.test(t.title) },
  { name: "RuriDragon", query: "RuriDragon", mediaType: "Manga", matches: (t) => /^ruri ?dragon$/i.test(t.title) },
];

const PASSPHRASE = "benchmark";
const STEP_TIMEOUT_MS = 90_000;
const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));

const { values: args } = parseArgs({
  options: {
    out: { type: "string" },
    "no-build": { type: "boolean", default: false },
    only: { type: "string", multiple: true },
    note: { type: "string", multiple: true },
    server: { type: "string", default: "bundle" },
  },
});

if (args.server !== "bundle" && args.server !== "tsx") throw new Error(`--server is bundle or tsx, not ${args.server}`);
const launch = serverLaunch(args.server as ServerMode);

const commit = git("rev-parse", "--short", "HEAD");
const date = new Date().toISOString().slice(0, 10);
const out = resolve(args.out ?? join(repoRoot, "docs/benchmarks", `${date}-${commit}.md`));
const titles = args.only?.length ? TITLES.filter((t) => args.only!.some((o) => o.toLowerCase() === t.name.toLowerCase())) : TITLES;

if (!args["no-build"]) {
  console.log("Building the app and the server bundle…");
  execFileSync("npm", ["run", "build"], { cwd: repoRoot, stdio: "inherit" });
}

const dataDir = mkdtempSync(join(tmpdir(), "global-reader-benchmark-"));
const server = await startServer(dataDir);
let browser: Browser | undefined;
try {
  browser = await chromium.launch();
  const token = await unlock(server.url);
  // Chainsaw Man is "Suggestive" on MangaDex, which is hidden until adult content is shown.
  await fetch(`${server.url}/api/preferences`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ showAdultContent: true }),
  }).then((r) => {
    if (!r.ok) throw new Error(`Couldn't show adult content: ${r.status}`);
  });
  const rssBefore = rssMb(server.process);
  const runs: TitleRun[] = [];
  let rssAfter: number | undefined;
  for (const title of titles) {
    console.log(`\n${title.name}`);
    runs.push(await measureTitle(title, server.url, token, browser, () => (rssAfter ??= rssMb(server.process))));
  }
  const run: BenchmarkRun = {
    date,
    commit: dirty() ? `${commit} (with uncommitted changes)` : commit,
    environment: [
      `Node ${process.version}, ${platform()} ${release()} ${arch()}, ${cpus().length} CPUs, ${Math.round(totalmem() / 2 ** 30)} GB`,
      `Chromium ${browser.version()} (headless, Playwright)`,
      `${launch.description} with the real Connectors, stand-in off, empty data directory`,
    ],
    notes: [
      "Cold: the first time this server process is asked (fresh process and data directory). Warm: asked again straight after, on the same server. Every page opens in a fresh browser context, so the browser's own cache never helps.",
      `The first search after the start is ${titles[0]?.name ?? "the first Title"}'s cold search; memory is the server's resident set size.`,
      "Preferences are the defaults except showing adult content (Chainsaw Man is Suggestive on MangaDex), so languages are English only and official links are hidden.",
      "Title page and reader times run from the page being asked for until the answer arrives or the content is on screen, so they include loading the app shell.",
      ...(args.note ?? []),
    ],
    server: { startMs: server.startMs, rssBeforeFirstSearchMb: rssBefore, rssAfterFirstSearchMb: rssAfter },
    titles: runs,
  };
  mkdirSync(dirname(out), { recursive: true });
  const report = formatReport(run);
  writeFileSync(out, report);
  console.log(`\n${report}\nWritten to ${out}`);
} finally {
  await browser?.close();
  server.process.kill();
  rmSync(dataDir, { recursive: true, force: true });
}

async function measureTitle(
  spec: BenchmarkTitle,
  url: string,
  token: string,
  browser: Browser,
  searched: () => void,
): Promise<TitleRun> {
  const cold = await search(url, token, spec.query);
  searched();
  const warm = await search(url, token, spec.query);
  const searchTimes = { cold: cold.timings, warm: warm.timings };
  log("search", `cold done ${cold.timings.doneMs ?? "never"} ms, warm done ${warm.timings.doneMs ?? "never"} ms`);
  const found =
    cold.titles.find((t) => spec.matches(t) && t.mediaType === spec.mediaType) ?? cold.titles.find(spec.matches);
  if (!found) return { name: spec.name, search: searchTimes, note: `no matching Title in the results for "${spec.query}"` };

  const coldPage = await openTitlePage(browser, url, token, found);
  const warmPage = await openTitlePage(browser, url, token, found);
  log("Title page", `cold ${JSON.stringify(coldPage.times)}, warm ${JSON.stringify(warmPage.times)}`);
  const titlePage = { cold: coldPage.times, warm: warmPage.times };
  const href = coldPage.readHref ?? warmPage.readHref;
  if (!href) return { name: spec.name, search: searchTimes, titlePage, note: "nothing to read on the Title page" };

  const coldRead = await openReader(browser, url, token, href);
  const warmRead = await openReader(browser, url, token, href);
  log("reader", `cold ${JSON.stringify(coldRead)}, warm ${JSON.stringify(warmRead)}`);
  const sourceId = decodeURIComponent(/\/read\/([^/]+)\//.exec(href)?.[1] ?? "?");
  return { name: spec.name, search: searchTimes, titlePage, reader: { release: sourceId, cold: coldRead, warm: warmRead } };
}

/** Runs one search over the API, keeping each snapshot of its stream with when it arrived. */
async function search(url: string, token: string, text: string): Promise<{ timings: SearchTimings; titles: Title[] }> {
  const snapshots: SearchSnapshot[] = [];
  const start = performance.now();
  const res = await fetch(`${url}/api/search?q=${encodeURIComponent(text)}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
  });
  const decoder = new TextDecoder();
  let buffered = "";
  const reader = res.body!.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    const chunk = next.value;
    const atMs = performance.now() - start;
    buffered += decoder.decode(chunk, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop()!;
    for (const line of lines.filter(Boolean)) snapshots.push({ atMs, progress: JSON.parse(line) as SearchProgress });
  }
  return { timings: searchTimings(snapshots), titles: snapshots.at(-1)?.progress.titles ?? [] };
}

/** A fresh browser context, unlocked, so nothing the browser kept from before helps. */
async function freshPage(browser: Browser, url: string, token: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: url, serviceWorkers: "block" });
  await context.addInitScript((t) => localStorage.setItem("global-reader.device-token", t), token);
  return context.newPage();
}

/** Resolves with ms since `start` when a request whose path ends with `pathEnd` finishes. */
function finished(page: Page, pathEnd: string, start: number): Promise<Measurement> {
  return new Promise((done) => {
    const check = (failed: boolean) => (request: { url: () => string; response: () => Promise<{ status(): number } | null> }) => {
      if (!new URL(request.url()).pathname.endsWith(pathEnd)) return;
      const ms = performance.now() - start;
      void request.response().then((r) => {
        const status = r?.status();
        done({ ms, ...(failed || !status || status >= 400 ? { note: `failed${status ? ` ${status}` : ""}` } : {}) });
      });
    };
    page.on("requestfinished", check(false));
    page.on("requestfailed", check(true));
    setTimeout(() => done({ note: "timed out" }), STEP_TIMEOUT_MS);
  });
}

async function openTitlePage(
  browser: Browser,
  url: string,
  token: string,
  title: Title,
): Promise<{ times: TitlePageTimes; readHref?: string }> {
  const page = await freshPage(browser, url, token);
  try {
    const path = `/api/titles/${encodeURIComponent(title.id)}`;
    const start = performance.now();
    const details = finished(page, path, start);
    const chapters = finished(page, `${path}/chapters`, start);
    await page.goto(`/titles/${encodeURIComponent(title.id)}`);
    // A book has one Read button; anything else is read from the first readable Chapter's link.
    const read = page
      .getByRole("link", { name: /^(Read|Continue reading.*)$/ })
      .or(page.getByRole("list", { name: "Chapter List" }).locator('a[href*="/read/"]'))
      .first();
    let readVisible: Measurement;
    let readHref: string | undefined;
    try {
      await read.waitFor({ state: "visible", timeout: STEP_TIMEOUT_MS });
      readVisible = { ms: performance.now() - start };
      readHref = (await read.getAttribute("href")) ?? undefined;
    } catch {
      const chapterList = await chapters;
      readVisible = { note: chapterList.ms === undefined ? "timed out" : "nothing readable shown" };
    }
    return { times: { details: await details, chapters: await chapters, readVisible }, readHref };
  } finally {
    await page.context().close();
  }
}

async function openReader(browser: Browser, url: string, token: string, href: string): Promise<ReaderTimes> {
  const page = await freshPage(browser, url, token);
  const fileStatuses: number[] = [];
  page.on("response", (r) => {
    if (/\/releases\/[^/]+\/files\//.test(new URL(r.url()).pathname)) fileStatuses.push(r.status());
  });
  try {
    const start = performance.now();
    const content = finished(page, "/content", start);
    await page.goto(href);
    // Text: laid out into pages ("Page 1 of 9"). Images and PDFs: the first page image decoded.
    const shown = page
      .waitForFunction(
        () => {
          const status = document.querySelector('[aria-label="Where I am"]');
          if (status?.textContent?.match(/Page \d+ of \d+/)) return "text";
          const image = document.querySelector<HTMLImageElement>('img[alt^="Page "]');
          if (image?.complete && image.naturalWidth > 0) return "image";
          const alert = document.querySelector('[role="alert"]');
          if (alert?.textContent) return `error: ${alert.textContent}`;
          return false;
        },
        undefined,
        { timeout: STEP_TIMEOUT_MS, polling: 50 },
      )
      .then(async (handle) => ({ ms: performance.now() - start, what: (await handle.jsonValue()) as string }));
    let firstContent: Measurement;
    try {
      const { ms, what } = await shown;
      firstContent = what.startsWith("error") ? { note: what } : { ms };
    } catch {
      const failed = fileStatuses.filter((s) => s >= 400);
      firstContent = {
        note: failed.length
          ? `page images failed (${[...new Set(failed)].join(", ")})`
          : fileStatuses.length
            ? "page image never shown"
            : "timed out",
      };
    }
    return { content: await content, firstContent };
  } finally {
    await page.context().close();
  }
}

async function startServer(dataDir: string): Promise<{ url: string; process: ChildProcess; startMs: number }> {
  const port = await freePort();
  const { GLOBAL_READER_CONTACT: _contact, ...env } = process.env;
  const start = performance.now();
  const child = spawn(process.execPath, launch.args, {
    cwd: repoRoot,
    env: {
      ...env,
      GLOBAL_READER_PASSPHRASE: PASSPHRASE,
      GLOBAL_READER_DATA_DIR: dataDir,
      GLOBAL_READER_STAND_IN: "0",
      HOST: "127.0.0.1",
      PORT: String(port),
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const url = `http://127.0.0.1:${port}`;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`The server stopped (exit ${child.exitCode})`);
    try {
      await fetch(`${url}/api/preferences`);
      return { url, process: child, startMs: performance.now() - start };
    } catch {
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

async function unlock(url: string): Promise<string> {
  const res = await fetch(`${url}/api/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passphrase: PASSPHRASE }),
  });
  return ((await res.json()) as { token: string }).token;
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
    probe.on("error", fail);
  });
}

/** The process's resident set size in MB, where /proc has it (Linux). */
function rssMb(child: ChildProcess): number | undefined {
  try {
    const kb = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))?.[1];
    return kb ? Math.round(Number(kb) / 1024) : undefined;
  } catch {
    return undefined;
  }
}

function git(...gitArgs: string[]): string {
  return execFileSync("git", gitArgs, { cwd: repoRoot, encoding: "utf8" }).trim();
}

function dirty(): boolean {
  return git("status", "--porcelain", "--untracked-files=no").length > 0;
}

function log(step: string, message: string) {
  console.log(`  ${step}: ${message}`);
}
