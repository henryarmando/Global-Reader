// Image Chapters a Connector delivers as one comic book archive (CBZ). The
// server fetches the archive once, checks it through the file safety gate and
// unpacks its pages into the data directory, one page in memory at a time;
// the pages are then served like any other Release's pages. The unpacked
// archives are kept up to a size cap, least recently used dropped first, and
// an archive dropped from the cache is simply fetched again when next read.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Connector } from "./connectors/connector";
import { checkComicArchive, type FileLimits } from "./file-safety";

/** A file fetched from a Source, or why it could not be (an HTTP status and a reason). */
export type Download = { ok: true; bytes: Uint8Array } | { ok: false; status: number; reason: string };

export type FetchArchive = (connector: Connector, url: string) => Promise<Download>;

/** An unpacked archive's pages, in reading order. */
export type UnpackedComic = { ok: true; pages: { mimeType: string }[] } | { ok: false; status: number; reason: string };

/** 1 GiB of unpacked pages: a few dozen typical comic issues. */
export const DEFAULT_COMIC_CACHE_BYTES = 1024 * 1024 * 1024;

interface Manifest {
  pages: { mimeType: string }[];
  bytes: number;
}

export class ComicArchives {
  readonly #unpacking = new Map<string, Promise<UnpackedComic>>();

  constructor(
    private readonly dir: string,
    private readonly limits: FileLimits,
    private readonly fetchArchive: FetchArchive,
    private readonly maxCacheBytes = DEFAULT_COMIC_CACHE_BYTES,
  ) {
    // Archives left half unpacked when the server last stopped.
    if (existsSync(dir)) {
      for (const name of readdirSync(dir)) {
        if (name.includes(".partial-")) rmSync(join(dir, name), { recursive: true, force: true });
      }
    }
  }

  /** The archive's pages: from the cache, else fetched, checked and unpacked (once, however many ask). */
  pages(connector: Connector, releaseId: string, url: string): Promise<UnpackedComic> {
    const key = cacheKey(connector.source.id, releaseId, url);
    const kept = this.#read(key);
    if (kept) return Promise.resolve({ ok: true, pages: kept.pages });
    const unpacking = this.#unpacking.get(key);
    if (unpacking) return unpacking;
    const unpack = this.#unpack(connector, key, url).finally(() => this.#unpacking.delete(key));
    this.#unpacking.set(key, unpack);
    return unpack;
  }

  /** One page's bytes, unpacking the archive first if it is not cached. */
  async page(
    connector: Connector,
    releaseId: string,
    url: string,
    index: number,
    retried = false,
  ): Promise<Download | undefined> {
    const unpacked = await this.pages(connector, releaseId, url);
    if (!unpacked.ok) return unpacked;
    if (!Number.isInteger(index) || index < 0 || index >= unpacked.pages.length) return undefined;
    const key = cacheKey(connector.source.id, releaseId, url);
    try {
      return { ok: true, bytes: readFileSync(join(this.dir, key, String(index))) };
    } catch (error) {
      if (retried) throw error;
      // Dropped from the cache since: unpack it again.
      rmSync(join(this.dir, key), { recursive: true, force: true });
      return this.page(connector, releaseId, url, index, true);
    }
  }

  #read(key: string): Manifest | undefined {
    const manifest = join(this.dir, key, "manifest.json");
    try {
      const kept = JSON.parse(readFileSync(manifest, "utf8")) as Manifest;
      const now = new Date();
      utimesSync(manifest, now, now); // recently used
      return kept;
    } catch {
      return undefined;
    }
  }

  async #unpack(connector: Connector, key: string, url: string): Promise<UnpackedComic> {
    const downloaded = await this.fetchArchive(connector, url);
    if (!downloaded.ok) return downloaded;
    mkdirSync(this.dir, { recursive: true });
    const partial = join(this.dir, `${key}.partial-${randomBytes(4).toString("hex")}`);
    mkdirSync(partial);
    const pages: { mimeType: string }[] = [];
    let bytes = 0;
    try {
      const checked = checkComicArchive(downloaded.bytes, this.limits, (page) => {
        writeFileSync(join(partial, String(pages.length)), page.data);
        pages.push({ mimeType: page.mimeType });
        bytes += page.data.byteLength;
      });
      if (!checked.ok) {
        rmSync(partial, { recursive: true, force: true });
        return { ok: false, status: 422, reason: `Refused: ${checked.reason}` };
      }
      writeFileSync(join(partial, "manifest.json"), JSON.stringify({ pages, bytes } satisfies Manifest));
      const final = join(this.dir, key);
      rmSync(final, { recursive: true, force: true });
      renameSync(partial, final);
    } catch (error) {
      rmSync(partial, { recursive: true, force: true });
      throw error;
    }
    this.#evict(key);
    return { ok: true, pages };
  }

  /** Drops least recently used archives until the cache fits its cap; never the one just unpacked. */
  #evict(keep: string): void {
    const kept = readdirSync(this.dir)
      .filter((name) => /^[0-9a-f]{64}$/.test(name))
      .flatMap((name) => {
        const manifest = join(this.dir, name, "manifest.json");
        if (!existsSync(manifest)) return [];
        try {
          const { bytes } = JSON.parse(readFileSync(manifest, "utf8")) as Manifest;
          return [{ name, bytes, usedAt: statSync(manifest).mtimeMs }];
        } catch {
          return [];
        }
      })
      .sort((a, b) => a.usedAt - b.usedAt);
    let total = kept.reduce((sum, archive) => sum + archive.bytes, 0);
    for (const archive of kept) {
      if (total <= this.maxCacheBytes) break;
      if (archive.name === keep) continue;
      rmSync(join(this.dir, archive.name), { recursive: true, force: true });
      total -= archive.bytes;
    }
  }
}

function cacheKey(sourceId: string, releaseId: string, url: string): string {
  return createHash("sha256").update(`${sourceId}\n${releaseId}\n${url}`).digest("hex");
}
