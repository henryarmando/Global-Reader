import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { matchKeys, sameTitle, type ListingNames, type MatchKeys } from "./search/titles";

/** Schema changes, applied in order. Append new ones; never edit an applied one. */
const MIGRATIONS: (string | ((db: DatabaseSync) => void))[] = [
  `CREATE TABLE device_tokens (
     token_hash TEXT PRIMARY KEY,
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE preferences (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  `CREATE TABLE preferred_groups (
     source_id TEXT NOT NULL,
     listing_id TEXT NOT NULL,
     group_id TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     PRIMARY KEY (source_id, listing_id)
   )`,
  `CREATE TABLE reading_positions (
     source_id TEXT NOT NULL,
     listing_id TEXT NOT NULL,
     position TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     PRIMARY KEY (source_id, listing_id)
   )`,
  `CREATE TABLE read_chapters (
     source_id TEXT NOT NULL,
     listing_id TEXT NOT NULL,
     chapter_key TEXT NOT NULL,
     PRIMARY KEY (source_id, listing_id, chapter_key)
   )`,
  `CREATE TABLE library (
     title_id TEXT PRIMARY KEY,
     status TEXT NOT NULL,
     added_at TEXT NOT NULL,
     title TEXT NOT NULL
   )`,
  // Known Titles: each Title's stable id and the Listings combined into it.
  // A Title joined into another keeps its row, pointing at the one it joined.
  `CREATE TABLE titles (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     id TEXT NOT NULL UNIQUE,
     joined_into TEXT
   );
   CREATE TABLE title_listings (
     source_id TEXT NOT NULL,
     listing_id TEXT NOT NULL,
     title_id TEXT NOT NULL,
     names TEXT NOT NULL,
     PRIMARY KEY (source_id, listing_id)
   );
   CREATE INDEX title_listings_by_title ON title_listings (title_id)`,
  knowLibraryTitles,
  // A preferred group I picked by hand stays until I pick another; one from reading does not override it.
  `ALTER TABLE preferred_groups ADD COLUMN picked INTEGER NOT NULL DEFAULT 0`,
  splitWronglyJoinedTitles,
];

/** Opens (creating if needed) the server's SQLite database in `dataDir`. */
export function openDatabase(dataDir: string): DatabaseSync {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "global-reader.sqlite"));
  db.exec("PRAGMA journal_mode = WAL");
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec("BEGIN");
    const migration = MIGRATIONS[i]!;
    if (typeof migration === "string") db.exec(migration);
    else migration(db);
    db.exec(`PRAGMA user_version = ${i + 1}`);
    db.exec("COMMIT");
  }
  return db;
}

/**
 * Before Titles were stored, a Title's id named its Listings ("source:listing+…").
 * Library entries keep that id: it becomes a known Title made of those Listings.
 */
function knowLibraryTitles(db: DatabaseSync): void {
  const rows = db.prepare("SELECT title_id, title FROM library").all() as { title_id: string; title: string }[];
  const addTitle = db.prepare("INSERT INTO titles (id) VALUES (?)");
  const addListing = db.prepare(
    "INSERT INTO title_listings (source_id, listing_id, title_id, names) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
  );
  for (const row of rows) {
    const { title, authors, mediaType } = JSON.parse(row.title) as { title: string; authors: string[]; mediaType: string };
    addTitle.run(row.title_id);
    for (const part of row.title_id.split("+")) {
      const [sourceId, listingId] = part.split(":").map(decodeURIComponent);
      if (sourceId && listingId) {
        addListing.run(sourceId, listingId, row.title_id, JSON.stringify({ title, alternateTitles: [], authors, mediaType }));
      }
    }
  }
}

/**
 * Titles were once joined from Listings that are separate works (a series and its one-shot,
 * see search/titles.ts). Each stored Title is split into groups whose Listings all match.
 * The Title's id (and so its Library item) stays with the group that is not a one-shot,
 * else the largest, else the first; the others become new Titles. A Library item whose
 * Title lost its first Listing takes its name from the Listing that now leads, and drops a
 * cover that may be the other work's until the Title page is next opened.
 */
function splitWronglyJoinedTitles(db: DatabaseSync): void {
  const titles = db.prepare("SELECT id FROM titles WHERE joined_into IS NULL ORDER BY seq").all() as { id: string }[];
  const listingsOf = db.prepare(
    "SELECT rowid, source_id, listing_id, names FROM title_listings WHERE title_id = ? ORDER BY rowid",
  );
  const addTitle = db.prepare("INSERT INTO titles (id) VALUES (?)");
  const move = db.prepare("UPDATE title_listings SET title_id = ? WHERE rowid = ?");
  const libraryItem = db.prepare("SELECT title FROM library WHERE title_id = ?");
  const setSnapshot = db.prepare("UPDATE library SET title = ? WHERE title_id = ?");

  for (const { id } of titles) {
    const rows = listingsOf.all(id) as { rowid: number; names: string }[];
    const groups: { rows: typeof rows; keys: MatchKeys[] }[] = [];
    for (const row of rows) {
      const keys = matchKeys(JSON.parse(row.names) as ListingNames);
      const group = groups.find((g) => g.keys.every((k) => sameTitle(k, keys)));
      if (group) group.rows.push(row), group.keys.push(keys);
      else groups.push({ rows: [row], keys: [keys] });
    }
    if (groups.length < 2) continue;

    const rank = (g: (typeof groups)[number]) => (g.keys[0]!.oneShot ? 0 : 1) * 1e6 + g.rows.length;
    const keeper = groups.reduce((best, g) => (rank(g) > rank(best) ? g : best));
    for (const group of groups) {
      if (group === keeper) continue;
      const newId = randomBytes(9).toString("base64url");
      addTitle.run(newId);
      for (const row of group.rows) move.run(newId, row.rowid);
    }

    const item = libraryItem.get(id) as { title: string } | undefined;
    if (item && keeper.rows[0] !== rows[0]) {
      const lead = JSON.parse(keeper.rows[0]!.names) as ListingNames;
      const { coverUrl: _stale, ...kept } = JSON.parse(item.title) as Record<string, unknown>;
      setSnapshot.run(JSON.stringify({ ...kept, title: lead.title, authors: lead.authors, mediaType: lead.mediaType }), id);
    }
  }
}
