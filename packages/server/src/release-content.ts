// Release content, served so the app never calls a Source directly: the
// content's file URLs are rewritten to point at the server, and every file is
// fetched by the server and passed through the file safety gate.
import type { ReleaseContent } from "@global-reader/domain";
import type { FastifyInstance } from "fastify";
import { ReleaseNotFoundError, type Connector } from "./connectors/connector";
import type { ConnectorRegistry } from "./connectors/registry";
import { checkFile, tooLarge, type ExpectedFile, type FileLimits } from "./file-safety";

interface ReleaseParams {
  sourceId: string;
  releaseId: string;
}

export function releaseContentRoutes(registry: ConnectorRegistry, limits: FileLimits) {
  return async (api: FastifyInstance) => {
    const load = async (params: ReleaseParams) => {
      const connector = registry.get(params.sourceId);
      if (!connector) return undefined;
      try {
        return { connector, content: await connector.getReleaseContent(params.releaseId) };
      } catch (err) {
        if (err instanceof ReleaseNotFoundError) return undefined;
        throw err;
      }
    };

    api.get<{ Params: ReleaseParams }>("/sources/:sourceId/releases/:releaseId/content", async (req, reply) => {
      const found = await load(req.params);
      if (!found) return reply.code(404).send({ error: "No such Release" });
      const fileUrl = (index: number) =>
        `/api/sources/${encodeURIComponent(req.params.sourceId)}/releases/` +
        `${encodeURIComponent(req.params.releaseId)}/files/${index}`;
      const { content } = found;
      const served: ReleaseContent =
        content.kind === "image"
          ? { kind: "image", pages: content.pages.map((page, i) => ({ ...page, url: fileUrl(i) })) }
          : { ...content, url: fileUrl(0) };
      return served;
    });

    api.get<{ Params: ReleaseParams & { index: string } }>(
      "/sources/:sourceId/releases/:releaseId/files/:index",
      async (req, reply) => {
        const found = await load(req.params);
        if (!found) return reply.code(404).send({ error: "No such Release" });
        const { connector, content } = found;
        const index = Number(req.params.index);
        const file: { url: string; expected: ExpectedFile } | undefined =
          content.kind === "image"
            ? content.pages[index] && { url: content.pages[index].url, expected: "image" }
            : index === 0
              ? { url: content.url, expected: content.format }
              : undefined;
        if (!file) return reply.code(404).send({ error: "No such file in this Release" });

        const downloaded = await download(connector, file.url, limits);
        if (!downloaded.ok) return reply.code(downloaded.status).send({ error: downloaded.reason });
        const checked = checkFile(downloaded.bytes, file.expected, limits);
        if (!checked.ok) return reply.code(422).send({ error: `Refused: ${checked.reason}` });

        return reply
          .header("content-type", checked.mimeType)
          .header("x-content-type-options", "nosniff")
          .header("content-security-policy", "sandbox; default-src 'none'")
          .send(Buffer.from(checked.bytes.buffer, checked.bytes.byteOffset, checked.bytes.byteLength));
      },
    );
  };
}

type Download = { ok: true; bytes: Uint8Array } | { ok: false; status: number; reason: string };

/** Downloads a file, stopping as soon as it passes the size limit so nothing oversized is held. */
async function download(connector: Connector, url: string, limits: FileLimits): Promise<Download> {
  let res: Response;
  try {
    res = connector.fetchFile ? await connector.fetchFile(url) : await fetch(url);
  } catch {
    return { ok: false, status: 502, reason: `${connector.source.name} could not be reached` };
  }
  if (!res.ok) {
    await res.body?.cancel();
    return { ok: false, status: 502, reason: `${connector.source.name} answered ${res.status}` };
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
