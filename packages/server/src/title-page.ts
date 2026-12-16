// The Title page API: a Title's merged details and its Chapter List.
// A Title is addressed by the id search gave it (see known-titles.ts).
import { buildChapterList, chapterKey, chaptersByLanguage, isExternal, languageCode, type ListingDetails, type ReadingPosition, type Release, type Source, type TitleDetails } from "@global-reader/domain";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyReply } from "fastify";
import { ListingNotFoundError, type Connector } from "./connectors/connector";
import type { ConnectorRegistry } from "./connectors/registry";
import type { FileUrls } from "./file-urls";
import type { PreferenceStore } from "./preferences";
import { Library, librarySnapshot } from "./library";
import { isAtEnd, parseUpdate, ReadChapters, ReadingPositions } from "./reading-position";
import type { KnownTitles, ListingRef } from "./known-titles";
import type { ReleaseCache } from "./release-cache";
import type { DetailsCache } from "./details-cache";

export class TitleNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TitleNotFoundError";
  }
}

/** Reaches the Sources of one Title's Listings. */
export class TitleSources {
  readonly #releaseCache: ReleaseCache;
  readonly #detailsCache: DetailsCache;

  /** `caches` are the server's own, shared by every route, so whatever one route asked for, the others reuse. */
  constructor(
    private readonly registry: ConnectorRegistry,
    private readonly titles: KnownTitles,
    caches: { releaseCache: ReleaseCache; detailsCache: DetailsCache },
  ) {
    this.#releaseCache = caches.releaseCache;
    this.#detailsCache = caches.detailsCache;
  }

  /** The Listings of a Title; throws TitleNotFoundError for an id search never gave out. */
  refs(titleId: string): ListingRef[] {
    const refs = this.titles.listingsOf(titleId);
    if (!refs || refs.length === 0) throw new TitleNotFoundError(`no Title ${titleId}`);
    return refs;
  }

  /** Each Listing's details, from the Sources that answer. Details are kept for a while (see DetailsCache). */
  async details(
    refs: ListingRef[],
    fileUrls: FileUrls,
  ): Promise<{ found: { source: Source; listing: ListingDetails }[]; unavailable: Source[] }> {
    const { answers, unavailable } = await this.fromEach(refs, (connector, ref) => this.#detailsCache.details(connector, ref.listingId));
    return {
      found: answers.map(({ connector, value }) => ({ source: connector.source, listing: fileUrls.listing(connector, value) })),
      unavailable,
    };
  }

  /**
   * Every Release of the Title's Listings, from the Sources that answer. Releases
   * are kept for a while (see ReleaseCache), so filtering them asks no Source.
   */
  async releases(refs: ListingRef[]): Promise<{ sources: Source[]; releases: Release[]; unavailable: Source[] }> {
    const { answers, unavailable } = await this.fromEach(refs, (connector, ref) => this.#releaseCache.releases(connector, ref.listingId));
    const sources = [...new Map(answers.map((a) => [a.connector.source.id, a.connector.source])).values()];
    // Every Source's way of writing a language becomes one (see languageCode), so my languages match them all.
    const releases = answers.flatMap((a) => a.value.map((r) => ({ ...r, language: languageCode(r.language) })));
    return { sources, releases, unavailable };
  }

  /**
   * Asks the Source of each Listing at once. A Source that fails is reported as
   * unavailable while the others' answers are used; when none answers, the
   * Title can't be shown at all.
   */
  private async fromEach<T>(
    refs: ListingRef[],
    work: (connector: Connector, ref: ListingRef) => Promise<T>,
  ): Promise<{ answers: { connector: Connector; value: T }[]; unavailable: Source[] }> {
    if (refs.length === 0) throw new TitleNotFoundError("no Listings given");
    const settled = await Promise.all(
      refs.map(async (ref) => {
        const connector = this.registry.get(ref.sourceId);
        if (!connector) return { ref, error: new TitleNotFoundError(`no Source "${ref.sourceId}"`) };
        try {
          return { ref, connector, value: await work(connector, ref) };
        } catch (error) {
          return { ref, connector, error };
        }
      }),
    );
    const answers = settled.flatMap((s) => ("value" in s ? [{ connector: s.connector!, value: s.value as T }] : []));
    const failed = settled.filter((s) => "error" in s);
    if (answers.length === 0) {
      const gone = failed.every((f) => f.error instanceof ListingNotFoundError || f.error instanceof TitleNotFoundError);
      throw gone ? new TitleNotFoundError("no Source has this Title any more") : new SourcesUnavailableError();
    }
    const unavailable = failed.map((f) => f.connector?.source ?? { id: f.ref.sourceId, name: f.ref.sourceId });
    return { answers, unavailable: [...new Map(unavailable.map((u) => [u.id, u])).values()] };
  }
}

/** None of a Title's Sources answered. */
export class SourcesUnavailableError extends Error {
  constructor() {
    super("No Source of this Title answered; try again later");
    this.name = "SourcesUnavailableError";
  }
}

/**
 * Each Title's preferred Scanlation Group. Stored against every Listing of the
 * Title, so the preference survives the Title gaining or losing a Listing.
 */
export class PreferredGroups {
  constructor(private readonly db: DatabaseSync) {}

  get(refs: ListingRef[]): string | undefined {
    let newest: { group_id: string; updated_at: string } | undefined;
    const select = this.db.prepare(
      "SELECT group_id, updated_at FROM preferred_groups WHERE source_id = ? AND listing_id = ?",
    );
    for (const ref of refs) {
      const row = select.get(ref.sourceId, ref.listingId) as typeof newest;
      if (row && (!newest || row.updated_at > newest.updated_at)) newest = row;
    }
    return newest?.group_id;
  }

  /** I picked this group myself: it stays until I pick another. */
  pick(refs: ListingRef[], groupId: string): void {
    this.set(refs, groupId, true);
  }

  /** I read a Release of this group: it becomes preferred unless I have picked one myself. */
  followReading(refs: ListingRef[], groupId: string): void {
    const picked = this.db.prepare("SELECT 1 FROM preferred_groups WHERE source_id = ? AND listing_id = ? AND picked = 1");
    if (refs.some((ref) => picked.get(ref.sourceId, ref.listingId))) return;
    this.set(refs, groupId, false);
  }

  private set(refs: ListingRef[], groupId: string, picked: boolean): void {
    const upsert = this.db.prepare(
      `INSERT INTO preferred_groups (source_id, listing_id, group_id, updated_at, picked) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (source_id, listing_id) DO UPDATE SET
         group_id = excluded.group_id, updated_at = excluded.updated_at, picked = excluded.picked`,
    );
    const now = new Date().toISOString();
    for (const ref of refs) upsert.run(ref.sourceId, ref.listingId, groupId, now, picked ? 1 : 0);
  }
}

const RATING_ORDER = ["Safe", "Suggestive", "Erotica", "Pornographic"] as const;

/** Combines the details of every Listing of one Title. The first Listing leads. */
export function mergeTitleDetails({
  found,
  unavailable,
}: {
  found: { source: Source; listing: ListingDetails }[];
  unavailable: Source[];
}): TitleDetails {
  const listings = found.map((f) => f.listing);
  const lead = listings[0]!;
  const union = <T extends string>(pick: (l: ListingDetails) => T[]) => [...new Set(listings.flatMap(pick))];
  return {
    title: lead.title,
    mediaType: lead.mediaType,
    coverUrl: listings.find((l) => l.coverUrl)?.coverUrl,
    description: listings.find((l) => l.description)?.description,
    authors: union((l) => l.authors),
    alternateTitles: union((l) => l.alternateTitles),
    genres: union((l) => l.genres),
    status: listings.find((l) => l.status !== "Unknown")?.status ?? "Unknown",
    // The most mature rating any Source gives wins.
    contentRating: listings
      .map((l) => l.contentRating)
      .reduce((a, b) => (RATING_ORDER.indexOf(b) > RATING_ORDER.indexOf(a) ? b : a)),
    sources: found.map((f) => ({ source: f.source, listingId: f.listing.id })),
    unavailableSources: unavailable,
  };
}

export async function registerTitleRoutes(
  api: FastifyInstance,
  deps: {
    registry: ConnectorRegistry;
    db: DatabaseSync;
    preferences: PreferenceStore;
    fileUrls: FileUrls;
    titles: KnownTitles;
    releaseCache: ReleaseCache;
    detailsCache: DetailsCache;
  },
): Promise<void> {
  const sources = new TitleSources(deps.registry, deps.titles, deps);
  const refsOf = (titleId: string) => sources.refs(titleId);
  const preferredGroups = new PreferredGroups(deps.db);
  const positions = new ReadingPositions(deps.db);
  const readChapters = new ReadChapters(deps.db);
  const library = new Library(deps.db);

  /**
   * The id each given Title id names now (ADR 0005): itself, or the Title it joined; null for an
   * id never given out. Lets a device follow joins for what it keeps by Title id, such as downloads.
   */
  api.get<{ Querystring: { id?: string | string[] } }>("/title-ids", async (req) => {
    const ids = req.query.id === undefined ? [] : [req.query.id].flat();
    return { titleIds: Object.fromEntries(ids.map((id) => [id, deps.titles.resolve(id) ?? null])) };
  });

  api.get<{ Params: { titleId: string } }>("/titles/:titleId", async (req, reply) =>
    answer(reply, async () => {
      const details = mergeTitleDetails(await sources.details(refsOf(req.params.titleId), deps.fileUrls));
      // A Library item shows the Title as its page does, even if the Title changed since it was added;
      // not from a partial answer, which may lack the cover or the leading Listing.
      if (details.unavailableSources.length === 0) {
        library.refresh(deps.titles.resolve(req.params.titleId)!, librarySnapshot(details));
      }
      return details;
    }),
  );

  api.get<{
    Params: { titleId: string };
    Querystring: {
      language?: string | string[];
      scanlationGroup?: string;
      sort?: string;
    };
  }>("/titles/:titleId/chapters", async (req, reply) =>
    answer(reply, async () => {
      const { query } = req;
      const refs = refsOf(req.params.titleId);
      const { sources: credited, releases: all, unavailable } = await sources.releases(refs);
      const preferences = deps.preferences.get();
      const languages = query.language === undefined ? preferences.languages : [query.language].flat();
      // External Releases are hidden unless I ask for official links (ADR 0007).
      const showExternal = preferences.showOfficialLinks;
      const releases = showExternal ? all : all.filter((r) => !isExternal(r));
      // Given every Release, so a Gap only on an official platform can say so.
      const chapters = buildChapterList(all, {
        showExternal,
        languages,
        preferredGroupId: preferredGroups.get(refs),
        scanlationGroupId: query.scanlationGroup || undefined,
        sort: query.sort === "newest" ? "newest" : "oldest",
        readChapters: readChapters.get(refs),
      });
      const groups = new Map(releases.flatMap((r) => (r.scanlationGroup ? [[r.scanlationGroup.id, r.scanlationGroup]] : [])));
      return {
        chapters,
        sources: credited,
        /** Sources of the Title that didn't answer just now; their Releases are missing. */
        unavailableSources: unavailable,
        /** Every language and Scanlation Group the Title has Releases in, to filter by. */
        languages: [...new Set(releases.map((r) => r.language))].sort(),
        scanlationGroups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
        /**
         * Chapters readable in each language, whatever the list is filtered by, and the Official
         * Platforms of each even while official links are hidden (ADR 0008): what the Chapter List
         * offers when nothing is readable in my languages.
         */
        chaptersByLanguage: chaptersByLanguage(all, { showExternal }),
      };
    }),
  );

  /** Makes a Scanlation Group the Title's preferred group, as when I pick one of its Releases. */
  api.put<{ Params: { titleId: string }; Body: { scanlationGroupId?: unknown } }>(
    "/titles/:titleId/preferred-group",
    async (req, reply) =>
      answer(reply, async () => {
        const refs = refsOf(req.params.titleId);
        const groupId = req.body?.scanlationGroupId;
        if (typeof groupId !== "string" || groupId === "") {
          return reply.code(400).send({ error: "Give a scanlationGroupId" });
        }
        preferredGroups.pick(refs, groupId);
        return reply.code(204).send();
      }),
  );

  async function findRelease(refs: ListingRef[], sourceId: string, releaseId: string) {
    const { releases, unavailable } = await sources.releases(refs);
    const found = releases.find((r) => r.sourceId === sourceId && r.id === releaseId);
    // Can't tell whether the Release exists while its Source is down.
    if (!found && unavailable.some((s) => s.id === sourceId)) throw new SourcesUnavailableError();
    return found;
  }

  api.get<{ Params: { titleId: string } }>("/titles/:titleId/reading-position", async (req, reply) =>
    answer(reply, async () => ({
      position: positions.get(refsOf(req.params.titleId)) ?? null,
      // So a reader opened cold turns pages the right way before the Title's details answer.
      mediaType: deps.titles.mediaTypeOf(req.params.titleId),
    })),
  );

  /** Saves where I am. The newest update wins when devices disagree; the answer is the position that stands. */
  api.put<{ Params: { titleId: string }; Body: unknown }>("/titles/:titleId/reading-position", async (req, reply) =>
    answer(reply, async () => {
      const refs = refsOf(req.params.titleId);
      const update = parseUpdate(req.body);
      if (typeof update === "string") return reply.code(400).send({ error: update });
      const current = positions.get(refs);
      const sameRelease = current?.sourceId === update.sourceId && current.releaseId === update.releaseId;
      // Turning a page keeps the Release, so only a new Release needs asking its Source about.
      const read = sameRelease ? undefined : await findRelease(refs, update.sourceId, update.releaseId);
      if (!sameRelease && !read) return reply.code(404).send({ error: "This Title has no such Release" });
      const position: ReadingPosition = { ...update, chapter: read?.chapter ?? current!.chapter };
      // Finishing a Chapter counts even when another device has read further since.
      if (isAtEnd(position.location)) readChapters.add(refs, chapterKey({ ...position, id: position.releaseId }));
      if (current && current.updatedAt > position.updatedAt) return { position: current };
      positions.set(refs, position);
      // The preferred group follows the last Release I read, until I pick one myself.
      if (read?.scanlationGroup && !isExternal(read)) preferredGroups.followReading(refs, read.scanlationGroup.id);
      return { position };
    }),
  );
}

export async function answer<T>(reply: FastifyReply, work: () => Promise<T>) {
  try {
    return await work();
  } catch (e) {
    if (e instanceof TitleNotFoundError) return reply.code(404).send({ error: e.message });
    if (e instanceof SourcesUnavailableError) return reply.code(502).send({ error: e.message });
    throw e;
  }
}
