// Files from a Source, served so the app never calls a Source directly. Release
// content's file URLs and Listing covers are rewritten to signed server URLs
// (see file-urls.ts); the server fetches each file itself and passes it through
// the file safety gate before sending it on.
import { contentFiles, type ExternalLink, type ReleaseContent } from "@global-reader/domain";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ComicArchives, Download } from "./comic-archives";
import {
  ExternalReleaseError,
  ImageNotAllowedError,
  ReleaseNotFoundError,
  type Connector,
  type SourceReleaseContent,
} from "./connectors/connector";
import type { ConnectorRegistry } from "./connectors/registry";
import type { FileUrls } from "./file-urls";
import { checkFile, tooLarge, type ExpectedFile, type FileLimits } from "./file-safety";

interface ReleaseParams {
  sourceId: string;
  releaseId: string;
}

async function loadContent(
  registry: ConnectorRegistry,
  params: ReleaseParams,
): Promise<
  | { connector: Connector; content: SourceReleaseContent; external: undefined }
  | { external: ExternalLink; content: undefined }
  | undefined
> {
  const connector = registry.get(params.sourceId);
  if (!connector) return undefined;
  try {
    return { connector, content: await connector.getReleaseContent(params.releaseId), external: undefined };
  } catch (err) {
    if (err instanceof ReleaseNotFoundError) return undefined;
    if (err instanceof ExternalReleaseError) return { external: err.external, content: undefined };
    throw err;
  }
}

/** The answer for an External Release, whose content lives only on its official platform. */
function externalAnswer(reply: FastifyReply, external: ExternalLink) {
  return reply
    .code(409)
    .send({ error: `This Release is read on ${external.platform}, not in Global Reader.`, external });
}

/** The Release content route; it needs a device token, so register it on the protected API. */
export function releaseContentRoute(registry: ConnectorRegistry, urls: FileUrls, comics: ComicArchives) {
  return async (api: FastifyInstance) => {
    api.get<{ Params: ReleaseParams }>("/sources/:sourceId/releases/:releaseId/content", async (req, reply) => {
      const found = await loadContent(registry, req.params);
      if (!found) return reply.code(404).send({ error: "No such Release" });
      if (found.external) return externalAnswer(reply, found.external);
      let content: ReleaseContent;
      if (found.content.kind === "archive") {
        // A comic book archive reaches the app as ordinary pages.
        const unpacked = await comics.pages(found.connector, req.params.releaseId, found.content.url);
        if (!unpacked.ok) return reply.code(unpacked.status).send({ error: unpacked.reason });
        content = { kind: "image", pages: unpacked.pages.map(() => ({ url: "" })) };
      } else {
        content = found.content;
      }
      return urls.content(req.params.sourceId, req.params.releaseId, content);
    });
  };
}

/** The file routes. Their signed URLs are the permission, so an <img> can load them without a token. */
export function sourceFileRoutes(
  registry: ConnectorRegistry,
  urls: FileUrls,
  limits: FileLimits,
  comics: ComicArchives,
) {
  return async (api: FastifyInstance) => {
    api.get<{ Params: ReleaseParams & { index: string }; Querystring: { sig?: string } }>(
      "/sources/:sourceId/releases/:releaseId/files/:index",
      async (req, reply) => {
        const { sourceId, releaseId } = req.params;
        const index = Number(req.params.index);
        if (!Number.isInteger(index) || !urls.isReleaseFile(sourceId, releaseId, index, req.query.sig)) {
          return reply.code(403).send({ error: "Not a file URL this server handed out" });
        }
        const found = await loadContent(registry, req.params);
        if (!found) return reply.code(404).send({ error: "No such Release" });
        if (found.external) return externalAnswer(reply, found.external);
        const { connector, content } = found;
        if (content.kind === "archive") {
          const page = await comics.page(connector, releaseId, content.url, index);
          if (!page) return reply.code(404).send({ error: "No such file in this Release" });
          return serve(reply, page, "image", limits);
        }
        const url = contentFiles(content)[index];
        if (url === undefined) return reply.code(404).send({ error: "No such file in this Release" });
        const file: { url: string; expected: ExpectedFile } = { url, expected: content.kind === "image" ? "image" : content.format };
        return serve(reply, await download(connector, file.url, file.expected, limits), file.expected, limits);
      },
    );

    api.get<{ Params: { sourceId: string }; Querystring: { url?: string; sig?: string } }>(
      "/sources/:sourceId/covers",
      async (req, reply) => {
        const { url, sig } = req.query;
        const connector = registry.get(req.params.sourceId);
        if (!url || !connector || !urls.isCover(connector.source.id, url, sig)) {
          return reply.code(403).send({ error: "Not a cover URL this server handed out" });
        }
        return serve(reply, await download(connector, url, "image", limits), "image", limits);
      },
    );
  };
}

/** Sends a downloaded file only if it passes the file safety gate. */
function serve(reply: FastifyReply, downloaded: Download, expected: ExpectedFile, limits: FileLimits) {
  if (!downloaded.ok) return reply.code(downloaded.status).send({ error: downloaded.reason });
  const checked = checkFile(downloaded.bytes, expected, limits);
  if (!checked.ok) return reply.code(422).send({ error: `Refused: ${checked.reason}` });
  return reply
    .header("content-type", checked.mimeType)
    .header("x-content-type-options", "nosniff")
    .header("content-security-policy", "sandbox; default-src 'none'")
    .header("cache-control", "private, max-age=86400")
    .send(Buffer.from(checked.bytes.buffer, checked.bytes.byteOffset, checked.bytes.byteLength));
}

/**
 * Downloads a file from a Source: images through the Connector's `fetchImage`
 * when it has one (MangaDex@Home), anything else through `fetchFile` or plain
 * fetch, stopping as soon as it passes the size limit so nothing oversized is held.
 */
export async function download(connector: Connector, url: string, expected: ExpectedFile, limits: FileLimits): Promise<Download> {
  const name = connector.source.name;
  if (expected === "image" && connector.fetchImage) {
    try {
      return { ok: true, bytes: (await connector.fetchImage(url)).body };
    } catch (error) {
      if (error instanceof ImageNotAllowedError) return { ok: false, status: 403, reason: error.message };
      return { ok: false, status: 502, reason: `${name} did not deliver the image` };
    }
  }
  let res: Response;
  try {
    res = connector.fetchFile ? await connector.fetchFile(url) : await fetch(url);
  } catch {
    return { ok: false, status: 502, reason: `${name} could not be reached` };
  }
  if (!res.ok) {
    await res.body?.cancel();
    return { ok: false, status: 502, reason: `${name} answered ${res.status}` };
  }
  const declared = Number(res.headers.get("content-length"));
  if (declared > limits.maxFileBytes) {
    await res.body?.cancel();
    return { ok: false, status: 422, reason: `Refused: ${tooLarge(declared, limits)}` };
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  for (let read = await reader?.read(); reader && read && !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > limits.maxFileBytes) {
      await reader.cancel().catch(() => {});
      return { ok: false, status: 422, reason: `Refused: ${tooLarge(undefined, limits)}` };
    }
    chunks.push(read.value);
  }
  return { ok: true, bytes: Buffer.concat(chunks) };
}
