// The Reading Position API: where I am in each Title, synced across devices.
import { parseTextLocator, type ReadingLocation, type ReadingPosition } from "@global-reader/domain";
import type { DatabaseSync } from "node:sqlite";
import type { ListingRef } from "./known-titles";

/**
 * Each Title's Reading Position. Like the preferred group, it is stored against
 * every Listing of the Title, and the newest one across them is the Title's.
 */
export class ReadingPositions {
  constructor(private readonly db: DatabaseSync) {}

  get(refs: ListingRef[]): ReadingPosition | undefined {
    const select = this.db.prepare(
      "SELECT position, updated_at FROM reading_positions WHERE source_id = ? AND listing_id = ?",
    );
    let newest: { position: string; updated_at: string } | undefined;
    for (const ref of refs) {
      const row = select.get(ref.sourceId, ref.listingId) as typeof newest;
      if (row && (!newest || row.updated_at > newest.updated_at)) newest = row;
    }
    return newest && (JSON.parse(newest.position) as ReadingPosition);
  }

  set(refs: ListingRef[], position: ReadingPosition): void {
    const upsert = this.db.prepare(
      `INSERT INTO reading_positions (source_id, listing_id, position, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (source_id, listing_id) DO UPDATE SET position = excluded.position, updated_at = excluded.updated_at`,
    );
    for (const ref of refs) upsert.run(ref.sourceId, ref.listingId, JSON.stringify(position), position.updatedAt);
  }
}

/** The Chapters I have read in each Title, by `chapterKey`, stored against every Listing of the Title. */
export class ReadChapters {
  constructor(private readonly db: DatabaseSync) {}

  get(refs: ListingRef[]): Set<string> {
    const select = this.db.prepare("SELECT chapter_key FROM read_chapters WHERE source_id = ? AND listing_id = ?");
    const keys = refs.flatMap((ref) => (select.all(ref.sourceId, ref.listingId) as { chapter_key: string }[]).map((r) => r.chapter_key));
    return new Set(keys);
  }

  add(refs: ListingRef[], key: string): void {
    const insert = this.db.prepare(
      "INSERT INTO read_chapters (source_id, listing_id, chapter_key) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
    );
    for (const ref of refs) insert.run(ref.sourceId, ref.listingId, key);
  }
}

/** Whether a Reading Position is at the end of its Chapter. */
export function isAtEnd(location: ReadingLocation): boolean {
  return location.kind === "page" ? location.index === location.pageCount - 1 : location.atEnd === true;
}

/** What a device sends: the Release it is reading and where in it. The server fills in the Chapter. */
export interface ReadingPositionUpdate {
  sourceId: string;
  releaseId: string;
  location: ReadingLocation;
  updatedAt: string;
}

/** Checks a device's update, or says what is wrong with it. */
export function parseUpdate(body: unknown): ReadingPositionUpdate | string {
  if (typeof body !== "object" || body === null) return "Send a Reading Position";
  const { sourceId, releaseId, location, updatedAt } = body as Record<string, unknown>;
  if (typeof sourceId !== "string" || sourceId === "") return "Give the Release's sourceId";
  if (typeof releaseId !== "string" || releaseId === "") return "Give a releaseId";
  if (typeof updatedAt !== "string" || Number.isNaN(Date.parse(updatedAt))) return "Give updatedAt as an ISO 8601 date-time";
  const parsedLocation = parseLocation(location);
  if (!parsedLocation) return "Give a location: a page index and page count, or a text locator (\"section:offset\")";
  // Normalised so stored times compare as text.
  return { sourceId, releaseId, location: parsedLocation, updatedAt: new Date(updatedAt).toISOString() };
}

function parseLocation(value: unknown): ReadingLocation | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (v.kind === "page") {
    const { index, pageCount } = v;
    if (Number.isInteger(index) && Number.isInteger(pageCount) && (index as number) >= 0 && (index as number) < (pageCount as number)) {
      return { kind: "page", index: index as number, pageCount: pageCount as number };
    }
    return undefined;
  }
  if (v.kind === "text" && typeof v.locator === "string" && parseTextLocator(v.locator)) {
    const { atEnd, progress } = v;
    if (atEnd !== undefined && typeof atEnd !== "boolean") return undefined;
    if (progress !== undefined && !(typeof progress === "number" && progress >= 0 && progress <= 1)) return undefined;
    return {
      kind: "text",
      locator: v.locator,
      ...(atEnd === undefined ? {} : { atEnd }),
      ...(progress === undefined ? {} : { progress }),
    };
  }
  return undefined;
}
