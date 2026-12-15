import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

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
