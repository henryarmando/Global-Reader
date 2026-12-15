import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Schema changes, applied in order. Append new ones; never edit an applied one. */
const MIGRATIONS: string[] = [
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
];

/** Opens (creating if needed) the server's SQLite database in `dataDir`. */
export function openDatabase(dataDir: string): DatabaseSync {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "global-reader.sqlite"));
  db.exec("PRAGMA journal_mode = WAL");
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec("BEGIN");
    db.exec(MIGRATIONS[i]!);
    db.exec(`PRAGMA user_version = ${i + 1}`);
    db.exec("COMMIT");
  }
  return db;
}
