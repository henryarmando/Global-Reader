import { existsSync } from "node:fs";
import { join } from "node:path";
import fastifyCompress from "@fastify/compress";
import fastifyStatic from "@fastify/static";
import { PassThrough } from "node:stream";
import {
  ADULT_CONTENT_RATINGS,
  CONTENT_RATINGS,
  MEDIA_TYPES,
  type MediaType,
  type SearchProgress,
} from "@global-reader/domain";
import Fastify, { type FastifyInstance } from "fastify";
import { DeviceTokens } from "./auth";
import type { Connector } from "./connectors/connector";
import { ConnectorRegistry } from "./connectors/registry";
import { openDatabase } from "./database";
import { DEFAULT_FILE_LIMITS, type FileLimits } from "./file-safety";
import { FileUrls } from "./file-urls";
import { download, releaseContentRoute, sourceFileRoutes } from "./source-files";
import { ComicArchives, DEFAULT_COMIC_CACHE_BYTES } from "./comic-archives";
import { InvalidPreferenceError, PreferenceStore } from "./preferences";
import { searchAllSources, type SearchTiming } from "./search/aggregator";
import { readableFirst } from "./search/readable";
import { registerLibraryRoutes } from "./library";
import { registerTitleRoutes } from "./title-page";
import { DEFAULT_RELEASE_CACHE_TIMING, ReleaseCache, type ReleaseCacheTiming } from "./release-cache";
import { DEFAULT_DETAILS_CACHE_TIMING, DetailsCache, type DetailsCacheTiming } from "./details-cache";
import { ReleaseContents } from "./release-contents";
import type { Clock } from "./connectors/rate-limiter";
import { KnownTitles } from "./known-titles";

export interface ServerOptions {
  /** The passphrase that issues device tokens. */
  passphrase: string;
  /** Directory for the SQLite database. */
  dataDir: string;
  connectors: Connector[];
  /** Built app to serve at "/", if any. */
  appDir?: string;
  logger?: boolean;
  /** Limits for the file safety gate; defaults to DEFAULT_FILE_LIMITS. */
  fileLimits?: Partial<FileLimits>;
  /** Most bytes of unpacked comic book archive pages kept in the data directory; defaults to 1 GiB. */
  comicCacheBytes?: number;
  /** How long Sources get to answer a search. */
  search?: SearchTiming;
  /** The time, for how long a Listing's Releases and details, and a Release's content, are kept; the system clock unless a test gives one. */
  clock?: Clock;
  /** How long a Listing's Releases are kept; defaults to DEFAULT_RELEASE_CACHE_TIMING. */
  releaseCache?: Partial<ReleaseCacheTiming>;
  /** How long a Listing's details are kept; defaults to DEFAULT_DETAILS_CACHE_TIMING. */
  detailsCache?: Partial<DetailsCacheTiming>;
}

export async function createServer(options: ServerOptions): Promise<FastifyInstance> {
  const db = openDatabase(options.dataDir);
  const tokens = new DeviceTokens(db, options.passphrase);
  const registry = new ConnectorRegistry(options.connectors);
  const preferences = new PreferenceStore(db);
  const fileUrls = new FileUrls(options.passphrase);
  const titles = new KnownTitles(db);
  // A page order chosen for a Title follows it when it joins another.
  titles.onJoin((from, into) => {
    const { [from]: chosen, ...others } = preferences.get().readingDirections;
    if (chosen) preferences.update({ readingDirections: { [into]: chosen, ...others } });
  });
  const fileLimits = { ...DEFAULT_FILE_LIMITS, ...options.fileLimits };
  const comics = new ComicArchives(
    join(options.dataDir, "comic-archives"),
    fileLimits,
    (connector, url) => download(connector, url, "comic", fileLimits),
    options.comicCacheBytes ?? DEFAULT_COMIC_CACHE_BYTES,
  );
  const releaseContents = new ReleaseContents(options.clock);
  const releaseCache = new ReleaseCache(options.clock, { ...DEFAULT_RELEASE_CACHE_TIMING, ...options.releaseCache });
  const detailsCache = new DetailsCache(options.clock, { ...DEFAULT_DETAILS_CACHE_TIMING, ...options.detailsCache });

  const app = Fastify({ logger: options.logger ?? false });
  app.addHook("onClose", async () => db.close());
  // Closing waits for answers under way, then for their connections. A streamed answer
  // (search, compressed) has told the client to keep its connection, so once the
  // server is closing each finished answer's connection is ended rather than kept.
  let closing = false;
  app.addHook("preClose", async () => {
    closing = true;
  });
  app.addHook("onResponse", async (req) => {
    if (closing) req.raw.socket.end();
  });
  // The app shell and JSON answers go compressed to clients that accept it. The streamed
  // search is compressed too, and flushed each time a snapshot is written, so each Source's
  // results still reach the reader as soon as it answers.
  await app.register(fastifyCompress, {
    flushOnIdle: true,
    customTypes: /^application\/x-ndjson/,
  });

  await app.register(
    async (api) => {
      api.post<{ Body: { passphrase?: unknown } }>("/session", async (req, reply) => {
        const passphrase = req.body?.passphrase;
        const token = typeof passphrase === "string" ? tokens.issue(passphrase) : undefined;
        if (!token) return reply.code(401).send({ error: "Wrong passphrase" });
        return reply.code(201).send({ token });
      });

      // Covers, page images and text documents, through the file safety gate.
      // The signed URL is the permission (see file-urls.ts), so no device token here.
      await api.register(sourceFileRoutes(registry, releaseContents, fileUrls, fileLimits, comics));

      // Everything registered below needs a device token.
      await api.register(async (protectedApi) => {
        protectedApi.addHook("onRequest", async (req, reply) => {
          const match = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
          if (!match || !tokens.isValid(match[1]!)) {
            return reply.code(401).send({ error: "A valid device token is required" });
          }
        });

        protectedApi.get<{ Querystring: { q?: string; mediaType?: string | string[] } }>(
          "/search",
          async (req, reply) => {
            const text = req.query.q?.trim() ?? "";
            const mediaTypes = parseMediaTypes(req.query.mediaType);
            const stream = new PassThrough();
            reply.type("application/x-ndjson").send(stream);
            const write = (progress: SearchProgress) => stream.write(JSON.stringify(progress) + "\n");
            if (!text) {
              write({ sources: [], titles: [], done: true });
            } else {
              const cancel = new AbortController();
              // The reader left (closed the page or started another search) before the end.
              reply.raw.once("close", () => {
                if (!reply.raw.writableFinished) cancel.abort();
              });
              const { languages, showOfficialLinks, showAdultContent } = preferences.get();
              const contentRatings = showAdultContent
                ? undefined
                : CONTENT_RATINGS.filter((r) => !ADULT_CONTENT_RATINGS.includes(r));
              await searchAllSources(registry.all(), { text, mediaTypes, contentRatings }, write, {
                ...options.search,
                signal: cancel.signal,
                // Marked readable or not from what the server already has (see search/readable.ts).
                combine: (listings) =>
                  readableFirst(titles.combine(listings), listings, text, {
                    languages,
                    showExternal: showOfficialLinks,
                    kept: (sourceId, listingId) => releaseCache.kept(sourceId, listingId),
                  }),
                prepareListing: (connector, listing) => fileUrls.listing(connector, listing),
              });
            }
            stream.end();
            return reply;
          },
        );

        await protectedApi.register(releaseContentRoute(registry, releaseContents, fileUrls, comics));
        protectedApi.get("/preferences", async () => preferences.get());

        protectedApi.patch<{ Body: unknown }>("/preferences", async (req, reply) => {
          try {
            return preferences.update(req.body);
          } catch (error) {
            if (error instanceof InvalidPreferenceError) return reply.code(400).send({ error: error.message });
            throw error;
          }
        });

        await registerTitleRoutes(protectedApi, { registry, db, preferences, fileUrls, titles, releaseCache, detailsCache });
        await registerLibraryRoutes(protectedApi, { registry, db, fileUrls, titles, detailsCache });
      });

      api.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "Not found" }));
    },
    { prefix: "/api" },
  );

  if (options.appDir && existsSync(options.appDir)) {
    await app.register(fastifyStatic, { root: options.appDir, wildcard: false });
    // Client-side routes fall back to the app shell.
    app.setNotFoundHandler((_req, reply) => reply.sendFile("index.html"));
  }

  return app;
}

function parseMediaTypes(value: string | string[] | undefined): MediaType[] | undefined {
  if (value === undefined) return undefined;
  const values = Array.isArray(value) ? value : [value];
  const known = values.filter((v): v is MediaType => (MEDIA_TYPES as readonly string[]).includes(v));
  return known.length > 0 ? known : undefined;
}
