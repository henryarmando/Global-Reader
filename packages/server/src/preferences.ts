// The reader's preferences, stored on the server so every device shares them.
// Each preference is one row, so adding a preference needs only a default in
// the domain package and a check below, never a schema change.
import {
  DEFAULT_PREFERENCES,
  IMAGE_LAYOUTS,
  PAGE_FITS,
  READING_DIRECTIONS,
  type Preferences,
} from "@global-reader/domain";

const oneOf =
  <T extends string>(values: readonly T[]) =>
  (v: unknown): v is T =>
    (values as readonly unknown[]).includes(v);
import type { DatabaseSync } from "node:sqlite";

/** How to tell a valid value for each preference. */
const VALID: { [K in keyof Preferences]: (value: unknown) => value is Preferences[K] } = {
  showAdultContent: (v): v is boolean => typeof v === "boolean",
  languages: (v): v is string[] => Array.isArray(v) && v.every((l) => typeof l === "string" && l.trim() !== ""),
  imageLayout: oneOf(IMAGE_LAYOUTS),
  pageFit: oneOf(PAGE_FITS),
  spreadInLandscape: (v): v is boolean => typeof v === "boolean",
  readingDirections: (v): v is Preferences["readingDirections"] =>
    typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every(oneOf(READING_DIRECTIONS)),
};

export class InvalidPreferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPreferenceError";
  }
}

export class PreferenceStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  get(): Preferences {
    const rows = this.#db.prepare("SELECT key, value FROM preferences").all() as { key: string; value: string }[];
    const stored = Object.fromEntries(
      rows.filter((r) => r.key in VALID).map((r) => [r.key, JSON.parse(r.value) as unknown]),
    );
    return { ...DEFAULT_PREFERENCES, ...stored };
  }

  /** Changes the given preferences, leaving the rest; all or nothing. */
  update(changes: unknown): Preferences {
    if (typeof changes !== "object" || changes === null || Array.isArray(changes)) {
      throw new InvalidPreferenceError("Send an object of preferences to change.");
    }
    const entries = Object.entries(changes);
    for (const [key, value] of entries) {
      const valid = VALID[key as keyof Preferences];
      if (!valid) throw new InvalidPreferenceError(`There is no preference called "${key}".`);
      if (!valid(value)) throw new InvalidPreferenceError(`"${key}" can't be set to ${JSON.stringify(value)}.`);
    }
    const upsert = this.#db.prepare(
      "INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    this.#db.exec("BEGIN");
    try {
      for (const [key, value] of entries) upsert.run(key, JSON.stringify(value));
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    return this.get();
  }
}
