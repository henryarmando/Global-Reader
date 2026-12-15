// Source images (covers, pages) reach the app only through the server.
// A Connector hands out the Source's own image URLs; the server swaps each for
// a signed /api/images URL. The signature is the permission, because an <img>
// cannot send the device token, and it keeps the route from being an open proxy.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Listing, ReleaseContent } from "@global-reader/domain";
import type { Connector } from "./connectors/connector";

export class ImageUrls {
  readonly #key: Buffer;

  constructor(passphrase: string) {
    this.#key = createHmac("sha256", passphrase).update("global-reader image urls").digest();
  }

  /** The server URL for one of a Source's images. */
  serverUrl(sourceId: string, url: string): string {
    const params = new URLSearchParams({ url, sig: this.#sign(sourceId, url) });
    return `/api/images/${encodeURIComponent(sourceId)}?${params}`;
  }

  isSigned(sourceId: string, url: string, sig: string): boolean {
    const expected = Buffer.from(this.#sign(sourceId, url));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  listing<L extends Listing>(connector: Connector, listing: L): L {
    if (!connector.fetchImage || !isRemote(listing.coverUrl)) return listing;
    return { ...listing, coverUrl: this.serverUrl(connector.source.id, listing.coverUrl!) };
  }

  content(connector: Connector, content: ReleaseContent): ReleaseContent {
    if (!connector.fetchImage || content.kind !== "image") return content;
    return {
      ...content,
      pages: content.pages.map((page) =>
        isRemote(page.url) ? { ...page, url: this.serverUrl(connector.source.id, page.url) } : page,
      ),
    };
  }

  #sign(sourceId: string, url: string): string {
    return createHmac("sha256", this.#key).update(`${sourceId}\n${url}`).digest("base64url");
  }
}

function isRemote(url: string | undefined): boolean {
  return url !== undefined && /^https?:\/\//.test(url);
}
