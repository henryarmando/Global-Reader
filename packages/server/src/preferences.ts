// Preferences that sync through the server to every device.
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";

export interface Preferences {
  /** The languages I read (BCP 47), used to filter the Chapter List. */
  languages: string[];
}

const DEFAULTS: Preferences = { languages: ["en"] };

/** Checks one preference value; returns undefined when it is not acceptable. */
const VALIDATORS: { [K in keyof Preferences]: (value: unknown) => Preferences[K] | undefined } = {
  languages: (value) =>
    Array.isArray(value) && value.every((v) => typeof v === "string" && v.trim() !== "")
      ? [...new Set(value.map((v: string) => v.trim()))]
      : undefined,
};

export class PreferenceStore {
  constructor(private readonly db: DatabaseSync) {}

  get(): Preferences {
    const rows = this.db.prepare("SELECT key, value FROM preferences").all() as { key: string; value: string }[];
    const stored = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
    return { ...DEFAULTS, ...pick(stored) };
  }

  /** Saves the given preferences; returns false (saving nothing) if any is invalid. */
  update(changes: Record<string, unknown>): boolean {
    const valid = pick(changes);
    if (Object.keys(valid).length !== Object.keys(changes).length) return false;
    const upsert = this.db.prepare(
      "INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    for (const [key, value] of Object.entries(valid)) upsert.run(key, JSON.stringify(value));
    return true;
  }
}

function pick(values: Record<string, unknown>): Partial<Preferences> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const validate = VALIDATORS[key as keyof Preferences];
    const checked = validate?.(value);
    if (checked !== undefined) result[key] = checked;
  }
  return result as Partial<Preferences>;
}

export async function registerPreferenceRoutes(api: FastifyInstance, store: PreferenceStore): Promise<void> {
  api.get("/preferences", async () => store.get());

  api.patch<{ Body: unknown }>("/preferences", async (req, reply) => {
    const body = req.body;
    if (typeof body !== "object" || body === null || Array.isArray(body) || !store.update(body as Record<string, unknown>)) {
      return reply.code(400).send({ error: "Unknown or invalid preference" });
    }
    return store.get();
  });
}
