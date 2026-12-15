// The Library API: the Titles I keep, with their Reading Status, synced across devices.
import {
  MEDIA_TYPES,
  READING_STATUSES,
  type LibraryEntry,
  type LibraryTitle,
  type MediaType,
  type ReadingStatus,
} from "@global-reader/domain";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import type { ConnectorRegistry } from "./connectors/registry";
import type { FileUrls } from "./file-urls";
import { ReadingPositions } from "./reading-position";
import type { KnownTitles } from "./known-titles";
import { answer, mergeTitleDetails, TitleSources } from "./title-page";

interface Row {
  title_id: string;
  status: ReadingStatus;
  added_at: string;
  title: string;
}

/** The Library's entries, keyed by Title id. */
export class Library {
  constructor(private readonly db: DatabaseSync) {}

  all(): Omit<LibraryEntry, "position">[] {
    const rows = this.db.prepare("SELECT * FROM library ORDER BY added_at DESC, title_id").all() as unknown as Row[];
    return rows.map(toEntry);
  }

  get(titleId: string): Omit<LibraryEntry, "position"> | undefined {
    const row = this.db.prepare("SELECT * FROM library WHERE title_id = ?").get(titleId) as Row | undefined;
    return row && toEntry(row);
  }

  add(titleId: string, title: LibraryTitle, status: ReadingStatus): void {
    this.db
      .prepare("INSERT INTO library (title_id, status, added_at, title) VALUES (?, ?, ?, ?)")
      .run(titleId, status, new Date().toISOString(), JSON.stringify(title));
  }

  setStatus(titleId: string, status: ReadingStatus): void {
    this.db.prepare("UPDATE library SET status = ? WHERE title_id = ?").run(status, titleId);
  }

  remove(titleId: string): void {
    this.db.prepare("DELETE FROM library WHERE title_id = ?").run(titleId);
  }

  /** One Title joined another: its entry moves over, unless the other is already in the Library. */
  join(from: string, into: string): void {
    if (this.get(into)) this.remove(from);
    else this.db.prepare("UPDATE library SET title_id = ? WHERE title_id = ?").run(into, from);
  }
}

function toEntry(row: Row): Omit<LibraryEntry, "position"> {
  return { titleId: row.title_id, status: row.status, addedAt: row.added_at, title: JSON.parse(row.title) as LibraryTitle };
}

const isStatus = (v: unknown): v is ReadingStatus => (READING_STATUSES as readonly unknown[]).includes(v);
const isMediaType = (v: unknown): v is MediaType => (MEDIA_TYPES as readonly unknown[]).includes(v);

export async function registerLibraryRoutes(
  api: FastifyInstance,
  deps: { registry: ConnectorRegistry; db: DatabaseSync; fileUrls: FileUrls; titles: KnownTitles },
): Promise<void> {
  const library = new Library(deps.db);
  deps.titles.onJoin((from, into) => library.join(from, into));
  const positions = new ReadingPositions(deps.db);
  const sources = new TitleSources(deps.registry, deps.titles);
  const withPosition = (entry: Omit<LibraryEntry, "position">): LibraryEntry => ({
    ...entry,
    position: positions.get(deps.titles.listingsOf(entry.titleId) ?? []) ?? null,
  });
  /** The id a Title is known by now; an id that has joined another Title names that one. */
  const current = (titleId: string) => deps.titles.resolve(titleId) ?? titleId;

  /** The Library, optionally narrowed to some Media Types and Reading Statuses (each repeatable). */
  api.get<{ Querystring: { mediaType?: string | string[]; status?: string | string[] } }>(
    "/library",
    async (req, reply) => {
      const mediaTypes = req.query.mediaType === undefined ? undefined : [req.query.mediaType].flat();
      const statuses = req.query.status === undefined ? undefined : [req.query.status].flat();
      if (mediaTypes && !mediaTypes.every(isMediaType)) return reply.code(400).send({ error: "Unknown Media Type" });
      if (statuses && !statuses.every(isStatus)) return reply.code(400).send({ error: "Unknown Reading Status" });
      const entries = library
        .all()
        .filter((e) => !mediaTypes || mediaTypes.includes(e.title.mediaType))
        .filter((e) => !statuses || statuses.includes(e.status))
        .map(withPosition);
      return { entries };
    },
  );

  api.get<{ Params: { titleId: string } }>("/library/:titleId", async (req) => {
    const entry = library.get(current(req.params.titleId));
    return { entry: entry ? withPosition(entry) : null };
  });

  /** Adds a Title (Plan to Read unless a status is given), or changes its Reading Status. */
  api.put<{ Params: { titleId: string }; Body: { status?: unknown } | undefined }>(
    "/library/:titleId",
    async (req, reply) =>
      answer(reply, async () => {
        const titleId = current(req.params.titleId);
        const status = req.body?.status;
        if (status !== undefined && !isStatus(status)) {
          return reply.code(400).send({ error: `Give a Reading Status: ${READING_STATUSES.join(", ")}` });
        }
        if (library.get(titleId)) {
          if (status) library.setStatus(titleId, status);
        } else {
          const details = mergeTitleDetails(await sources.details(sources.refs(titleId), deps.fileUrls));
          const { title, mediaType, authors, coverUrl } = details;
          library.add(titleId, { title, mediaType, authors, coverUrl }, status ?? "Plan to Read");
        }
        return { entry: withPosition(library.get(titleId)!) };
      }),
  );

  api.delete<{ Params: { titleId: string } }>("/library/:titleId", async (req, reply) => {
    library.remove(current(req.params.titleId));
    return reply.code(204).send();
  });
}
