import { existsSync } from "node:fs";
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
import {
  ImageNotAllowedError,
  ReleaseNotFoundError,
  type Connector,
} from "./connectors/connector";
import { ConnectorRegistry } from "./connectors/registry";
import { openDatabase } from "./database";
import { InvalidPreferenceError, PreferenceStore } from "./preferences";
import { searchAllSources, type SearchTiming } from "./search/aggregator";
import { ImageUrls } from "./images";
import { registerTitleRoutes } from "./title-page";

export interface ServerOptions {
  /** The passphrase that issues device tokens. */
  passphrase: string;
  /** Directory for the SQLite database. */
  dataDir: string;
  connectors: Connector[];
  /** Built app to serve at "/", if any. */
  appDir?: string;
  logger?: boolean;
  /** How long Sources get to answer a search. */
  search?: SearchTiming;
}

export async function createServer(options: ServerOptions): Promise<FastifyInstance> {
  const db = openDatabase(options.dataDir);
  const tokens = new DeviceTokens(db, options.passphrase);
  const registry = new ConnectorRegistry(options.connectors);
  const preferences = new PreferenceStore(db);
  const imageUrls = new ImageUrls(options.passphrase);

  const app = Fastify({ logger: options.logger ?? false });
  app.addHook("onClose", async () => db.close());

  await app.register(
    async (api) => {
      api.post<{ Body: { passphrase?: unknown } }>("/session", async (req, reply) => {
        const passphrase = req.body?.passphrase;
        const token = typeof passphrase === "string" ? tokens.issue(passphrase) : undefined;
        if (!token) return reply.code(401).send({ error: "Wrong passphrase" });
        return reply.code(201).send({ token });
      });

      // A Source's image, passed through. The signed URL is the permission (see images.ts).
      api.get<{ Params: { sourceId: string }; Querystring: { url?: string; sig?: string } }>(
        "/images/:sourceId",
        async (req, reply) => {
          const { url, sig } = req.query;
          const connector = registry.get(req.params.sourceId);
          if (!url || !sig || !connector?.fetchImage || !imageUrls.isSigned(connector.source.id, url, sig)) {
            return reply.code(403).send({ error: "Not an image URL this server handed out" });
          }
          try {
            const image = await connector.fetchImage(url);
            return reply
              .header("content-type", image.contentType)
              .header("cache-control", "private, max-age=86400")
              .send(Buffer.from(image.body));
          } catch (error) {
            if (error instanceof ImageNotAllowedError) return reply.code(403).send({ error: error.message });
            req.log.warn({ err: error, url }, "image fetch failed");
            return reply.code(502).send({ error: `${connector.source.name} did not deliver the image` });
          }
        },
      );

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
              const contentRatings = preferences.get().showAdultContent
                ? undefined
                : CONTENT_RATINGS.filter((r) => !ADULT_CONTENT_RATINGS.includes(r));
              await searchAllSources(registry.all(), { text, mediaTypes, contentRatings }, write, {
                ...options.search,
                signal: cancel.signal,
                prepareListing: (connector, listing) => imageUrls.listing(connector, listing),
              });
            }
            stream.end();
            return reply;
          },
        );

        protectedApi.get("/preferences", async () => preferences.get());

        protectedApi.patch<{ Body: unknown }>("/preferences", async (req, reply) => {
          try {
            return preferences.update(req.body);
          } catch (error) {
            if (error instanceof InvalidPreferenceError) return reply.code(400).send({ error: error.message });
            throw error;
          }
        });

        protectedApi.get<{ Params: { sourceId: string; releaseId: string } }>(
          "/sources/:sourceId/releases/:releaseId/content",
          async (req, reply) => {
            const connector = registry.get(req.params.sourceId);
            if (!connector) return reply.code(404).send({ error: "No such Source" });
            try {
              return imageUrls.content(connector, await connector.getReleaseContent(req.params.releaseId));
            } catch (error) {
              if (error instanceof ReleaseNotFoundError) return reply.code(404).send({ error: error.message });
              throw error;
            }
          },
        );

        await registerTitleRoutes(protectedApi, { registry, db, preferences, imageUrls });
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
