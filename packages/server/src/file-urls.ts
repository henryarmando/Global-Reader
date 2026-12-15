// Every file a Source offers (covers, page images, text documents) reaches the
// app only through the server, at a signed server URL. The signature is the
// permission, because an <img> cannot send the device token; only a token
// holder is ever handed one (in search results or Release content), and it
// keeps the file routes from being an open proxy.
//
//   Release files: /api/sources/:sourceId/releases/:releaseId/files/:index?sig=
//     The server asks the Connector for the Release's content again when the
//     file is fetched, so short-lived Source URLs are never handed out.
//   Covers:        /api/sources/:sourceId/covers?url=<Source URL>&sig=
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Listing, ReleaseContent } from "@global-reader/domain";
import type { Connector } from "./connectors/connector";

export class FileUrls {
  readonly #key: Buffer;

  constructor(passphrase: string) {
    this.#key = createHmac("sha256", passphrase).update("global-reader file urls").digest();
  }

  releaseFile(sourceId: string, releaseId: string, index: number): string {
    const sig = this.#sign(releaseFileSubject(sourceId, releaseId, index));
    return `${releasePath(sourceId, releaseId)}/files/${index}?${new URLSearchParams({ sig })}`;
  }

  cover(sourceId: string, url: string): string {
    const params = new URLSearchParams({ url, sig: this.#sign(coverSubject(sourceId, url)) });
    return `/api/sources/${encodeURIComponent(sourceId)}/covers?${params}`;
  }

  isReleaseFile(sourceId: string, releaseId: string, index: number, sig: string | undefined): boolean {
    return this.#verify(releaseFileSubject(sourceId, releaseId, index), sig);
  }

  isCover(sourceId: string, url: string, sig: string | undefined): boolean {
    return this.#verify(coverSubject(sourceId, url), sig);
  }

  /** A Listing with its Source-hosted cover swapped for a server URL. Inline (data:) covers stay. */
  listing<L extends Listing>(connector: Connector, listing: L): L {
    if (!isRemote(listing.coverUrl)) return listing;
    return { ...listing, coverUrl: this.cover(connector.source.id, listing.coverUrl!) };
  }

  /** Release content with every file URL swapped for a server URL. */
  content(sourceId: string, releaseId: string, content: ReleaseContent): ReleaseContent {
    return content.kind === "image"
      ? { kind: "image", pages: content.pages.map((page, i) => ({ ...page, url: this.releaseFile(sourceId, releaseId, i) })) }
      : { ...content, url: this.releaseFile(sourceId, releaseId, 0) };
  }

  #sign(subject: string): string {
    return createHmac("sha256", this.#key).update(subject).digest("base64url");
  }

  #verify(subject: string, sig: string | undefined): boolean {
    if (!sig) return false;
    const expected = Buffer.from(this.#sign(subject));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}

function releasePath(sourceId: string, releaseId: string): string {
  return `/api/sources/${encodeURIComponent(sourceId)}/releases/${encodeURIComponent(releaseId)}`;
}

const releaseFileSubject = (sourceId: string, releaseId: string, index: number) =>
  `release-file\n${sourceId}\n${releaseId}\n${index}`;
const coverSubject = (sourceId: string, url: string) => `cover\n${sourceId}\n${url}`;

function isRemote(url: string | undefined): boolean {
  return url !== undefined && /^https?:\/\//.test(url);
}
