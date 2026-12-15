import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import { MEDIA_TYPES, type Listing, type MediaType } from "@global-reader/domain";
import Fastify, { type FastifyInstance } from "fastify";
import { DeviceTokens } from "./auth";
import type { Connector } from "./connectors/connector";
import { ConnectorRegistry } from "./connectors/registry";
import { openDatabase } from "./database";
import { DEFAULT_FILE_LIMITS, type FileLimits } from "./file-safety";
import { releaseContentRoutes } from "./release-content";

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
}

export async function createServer(options: ServerOptions): Promise<FastifyInstance> {
  const db = openDatabase(options.dataDir);
  const tokens = new DeviceTokens(db, options.passphrase);
  const registry = new ConnectorRegistry(options.connectors);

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
          async (req) => {
            const text = req.query.q?.trim() ?? "";
            const mediaTypes = parseMediaTypes(req.query.mediaType);
            if (!text) return { listings: [] };
            const answers = await Promise.allSettled(
              registry.all().map((c) => c.search({ text, mediaTypes })),
            );
            const listings: Listing[] = answers.flatMap((a) => (a.status === "fulfilled" ? a.value : []));
            return { listings };
          },
        );

        await protectedApi.register(
          releaseContentRoutes(registry, { ...DEFAULT_FILE_LIMITS, ...options.fileLimits }),
        );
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
  return values.filter((v): v is MediaType => (MEDIA_TYPES as readonly string[]).includes(v));
}
