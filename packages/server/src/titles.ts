// The Title page API: a Title's merged details and its Chapter List.
// A Title is addressed by its Listings: `?listing=<sourceId>:<listingId>`, repeated.
import { buildChapterList, type ListingDetails, type Release, type Source, type TitleDetails } from "@global-reader/domain";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyReply } from "fastify";
import { ListingNotFoundError } from "./connectors/connector";
import type { ConnectorRegistry } from "./connectors/registry";
import type { PreferenceStore } from "./preferences";

export interface ListingRef {
  sourceId: string;
  listingId: string;
}

export class TitleNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TitleNotFoundError";
  }
}

/** Parses repeated `listing=<sourceId>:<listingId>` query values. */
export function parseListingRefs(value: string | string[] | undefined): ListingRef[] {
  const values = value === undefined ? [] : Array.isArray(value) ? value : [value];
  return values.flatMap((v) => {
    const at = v.indexOf(":");
    if (at <= 0 || at === v.length - 1) return [];
    return [{ sourceId: v.slice(0, at), listingId: v.slice(at + 1) }];
  });
}

/** Reaches the Sources of one Title's Listings. */
export class TitleSources {
  constructor(private readonly registry: ConnectorRegistry) {}

  connector(ref: ListingRef) {
    const connector = this.registry.get(ref.sourceId);
    if (!connector) throw new TitleNotFoundError(`no Source "${ref.sourceId}"`);
    return connector;
  }

  async details(refs: ListingRef[]): Promise<{ source: Source; listing: ListingDetails }[]> {
    if (refs.length === 0) throw new TitleNotFoundError("no Listings given");
    return Promise.all(
      refs.map(async (ref) => {
        const connector = this.connector(ref);
        return { source: connector.source, listing: await notFound(connector.getListingDetails(ref.listingId)) };
      }),
    );
  }

  async releases(refs: ListingRef[]): Promise<{ sources: Source[]; releases: Release[] }> {
    if (refs.length === 0) throw new TitleNotFoundError("no Listings given");
    const answers = await Promise.all(
      refs.map(async (ref) => {
        const connector = this.connector(ref);
        return { source: connector.source, releases: await notFound(connector.getReleases(ref.listingId)) };
      }),
    );
    const sources = [...new Map(answers.map((a) => [a.source.id, a.source])).values()];
    return { sources, releases: answers.flatMap((a) => a.releases) };
  }
}

async function notFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (e) {
    if (e instanceof ListingNotFoundError) throw new TitleNotFoundError(e.message);
    throw e;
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

  set(refs: ListingRef[], groupId: string): void {
    const upsert = this.db.prepare(
      `INSERT INTO preferred_groups (source_id, listing_id, group_id, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (source_id, listing_id) DO UPDATE SET group_id = excluded.group_id, updated_at = excluded.updated_at`,
    );
    const now = new Date().toISOString();
    for (const ref of refs) upsert.run(ref.sourceId, ref.listingId, groupId, now);
  }
}

const RATING_ORDER = ["Safe", "Suggestive", "Erotica", "Pornographic"] as const;

/** Combines the details of every Listing of one Title. The first Listing leads. */
export function mergeTitleDetails(found: { source: Source; listing: ListingDetails }[]): TitleDetails {
  const listings = found.map((f) => f.listing);
  const lead = listings[0]!;
  const union = (pick: (l: ListingDetails) => string[]) => [...new Set(listings.flatMap(pick))];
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
  };
}

export async function registerTitleRoutes(
  api: FastifyInstance,
  deps: { registry: ConnectorRegistry; db: DatabaseSync; preferences: PreferenceStore },
): Promise<void> {
  const sources = new TitleSources(deps.registry);
  const preferredGroups = new PreferredGroups(deps.db);

  api.get<{ Querystring: { listing?: string | string[] } }>("/title", async (req, reply) =>
    answer(reply, async () => mergeTitleDetails(await sources.details(parseListingRefs(req.query.listing)))),
  );

  api.get<{
    Querystring: {
      listing?: string | string[];
      language?: string | string[];
      scanlationGroup?: string;
      sort?: string;
    };
  }>("/title/chapters", async (req, reply) =>
    answer(reply, async () => {
      const { query } = req;
      const refs = parseListingRefs(query.listing);
      const { sources: credited, releases } = await sources.releases(refs);
      const languages = query.language === undefined ? deps.preferences.get().languages : [query.language].flat();
      const entries = buildChapterList(releases, {
        languages,
        preferredGroupId: preferredGroups.get(refs),
        scanlationGroupId: query.scanlationGroup || undefined,
        sort: query.sort === "newest" ? "newest" : "oldest",
      });
      const groups = new Map(releases.flatMap((r) => (r.scanlationGroup ? [[r.scanlationGroup.id, r.scanlationGroup]] : [])));
      return {
        entries,
        sources: credited,
        /** Every language and Scanlation Group the Title has Releases in, to filter by. */
        languages: [...new Set(releases.map((r) => r.language))].sort(),
        scanlationGroups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
      };
    }),
  );

  /** Makes a Scanlation Group the Title's preferred group, as when I pick one of its Releases. */
  api.put<{ Querystring: { listing?: string | string[] }; Body: { scanlationGroupId?: unknown } }>(
    "/title/preferred-group",
    async (req, reply) => {
      const refs = parseListingRefs(req.query.listing);
      const groupId = req.body?.scanlationGroupId;
      if (refs.length === 0 || typeof groupId !== "string" || groupId === "") {
        return reply.code(400).send({ error: "Give the Title's Listings and a scanlationGroupId" });
      }
      preferredGroups.set(refs, groupId);
      return reply.code(204).send();
    },
  );
}

async function answer<T>(reply: FastifyReply, work: () => Promise<T>) {
  try {
    return await work();
  } catch (e) {
    if (e instanceof TitleNotFoundError) return reply.code(404).send({ error: e.message });
    throw e;
  }
}
