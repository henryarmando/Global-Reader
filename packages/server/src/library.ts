// The Library API: the Titles I keep, with their Reading Status, synced across devices.
import {
  MEDIA_TYPES,
  READING_STATUSES,
  type LibraryItem,
  type LibraryTitle,
  type MediaType,
  type ReadingStatus,
  type TitleDetails,
} from "@global-reader/domain";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import type { ConnectorRegistry } from "./connectors/registry";
import type { FileUrls } from "./file-urls";
import { ReadingPositions } from "./reading-position";
import type { KnownTitles } from "./known-titles";
import type { DetailsCache } from "./details-cache";
import type { ReleaseCache } from "./release-cache";
import { answer, mergeTitleDetails, TitleSources } from "./title-page";

interface Row {
  title_id: string;
  status: ReadingStatus;
  added_at: string;
  title: string;
}

/** The Library's items, keyed by Title id. */
export class Library {
  constructor(private readonly db: DatabaseSync) {}

  all(): Omit<LibraryItem, "position">[] {
    const rows = this.db.prepare("SELECT * FROM library ORDER BY added_at DESC, title_id").all() as unknown as Row[];
    return rows.map(toItem);
  }

  get(titleId: string): Omit<LibraryItem, "position"> | undefined {
    const row = this.db.prepare("SELECT * FROM library WHERE title_id = ?").get(titleId) as Row | undefined;
    return row && toItem(row);
  }

  add(titleId: string, title: LibraryTitle, status: ReadingStatus): void {
    this.db
      .prepare("INSERT INTO library (title_id, status, added_at, title) VALUES (?, ?, ?, ?)")
      .run(titleId, status, new Date().toISOString(), JSON.stringify(title));
  }

  /** Brings an item's snapshot up to date with what the Title page shows; nothing for a Title not in the Library. */
  refresh(titleId: string, title: LibraryTitle): void {
    this.db.prepare("UPDATE library SET title = ? WHERE title_id = ?").run(JSON.stringify(title), titleId);
  }

  setStatus(titleId: string, status: ReadingStatus): void {
    this.db.prepare("UPDATE library SET status = ? WHERE title_id = ?").run(status, titleId);
  }

  remove(titleId: string): void {
    this.db.prepare("DELETE FROM library WHERE title_id = ?").run(titleId);
  }

  /** One Title joined another: its item moves over, unless the other is already in the Library. */
  join(from: string, into: string): void {
    if (this.get(into)) this.remove(from);
    else this.db.prepare("UPDATE library SET title_id = ? WHERE title_id = ?").run(into, from);
  }
}

/** What the Library keeps of a Title, as its Title page shows it. */
export function librarySnapshot({ title, mediaType, authors, coverUrl }: TitleDetails): LibraryTitle {
  return { title, mediaType, authors, coverUrl };
}

function toItem(row: Row): Omit<LibraryItem, "position"> {
  return { titleId: row.title_id, status: row.status, addedAt: row.added_at, title: JSON.parse(row.title) as LibraryTitle };
}

const isStatus = (v: unknown): v is ReadingStatus => (READING_STATUSES as readonly unknown[]).includes(v);
const isMediaType = (v: unknown): v is MediaType => (MEDIA_TYPES as readonly unknown[]).includes(v);

export async function registerLibraryRoutes(
  api: FastifyInstance,
  deps: {
    registry: ConnectorRegistry;
    db: DatabaseSync;
    fileUrls: FileUrls;
    titles: KnownTitles;
    releaseCache: ReleaseCache;
    detailsCache: DetailsCache;
  },
): Promise<void> {
  const library = new Library(deps.db);
  deps.titles.onJoin((from, into) => library.join(from, into));
  const positions = new ReadingPositions(deps.db);
  // The Title page's kept details, so adding a Title I just looked at asks no Source.
  const sources = new TitleSources(deps.registry, deps.titles, deps);
  const withPosition = (item: Omit<LibraryItem, "position">): LibraryItem => ({
    ...item,
    position: positions.get(deps.titles.listingsOf(item.titleId) ?? []) ?? null,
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
      const items = library
        .all()
        .filter((e) => !mediaTypes || mediaTypes.includes(e.title.mediaType))
        .filter((e) => !statuses || statuses.includes(e.status))
        .map(withPosition);
      return { items };
    },
  );

  api.get<{ Params: { titleId: string } }>("/library/:titleId", async (req) => {
    const item = library.get(current(req.params.titleId));
    return { item: item ? withPosition(item) : null };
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
          library.add(titleId, librarySnapshot(details), status ?? "Plan to Read");
        }
        return { item: withPosition(library.get(titleId)!) };
      }),
  );

  api.delete<{ Params: { titleId: string } }>("/library/:titleId", async (req, reply) => {
    library.remove(current(req.params.titleId));
    return reply.code(204).send();
  });
}
