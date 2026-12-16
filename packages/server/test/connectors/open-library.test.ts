import type { ReleaseContent } from "@global-reader/domain";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { defaultConnectors, ListingNotFoundError, NoOpenFileError, ReleaseNotFoundError } from "../../src/index";
import { createOpenLibraryConnector } from "../../src/connectors/open-library";
import { fakeClock, timedFetch } from "../support/fake-clock";
import { startTestServer, type TestServer } from "../support/test-server";
import { describeConnectorContract } from "./contract";
import { replayFetch, savedJson, type ReplayFetch } from "./open-library/replay";
import { BORROW_ONLY_SCAN, LCP_SCAN, RECORDED_ON, TORONTO_SCAN } from "./open-library/scenarios";

const metadataUrl = (id: string) => `https://archive.org/metadata/${id}`;
const downloadUrl = (id: string, file: string) => `https://archive.org/download/${id}/${file}`;

const connector = (fetch: ReplayFetch = replayFetch(), contact?: string) =>
  createOpenLibraryConnector({ fetch, clock: fakeClock(), now: () => RECORDED_ON, contact });

/** A saved /metadata record, changed by `edit`: a variant of a real record, served at its URL. */
function variantOf(id: string, edit: (item: { metadata: Record<string, unknown>; files: Record<string, unknown>[] }) => void) {
  const index = savedJson<Record<string, { file: string }>>("index.json");
  const item = savedJson<{ metadata: Record<string, unknown>; files: Record<string, unknown>[] }>(index[metadataUrl(id)]!.file);
  edit(item);
  return { [metadataUrl(id)]: { body: JSON.stringify(item), contentType: "application/json" } };
}

// Saved real responses: Open Library searches and work records, archive.org scan searches and /metadata records.
describeConnectorContract("Open Library", {
  connector: () => connector(),
  query: "dracula",
  expectedListingId: "OL85892W",
  mediaType: "Book",
  releases: { listingId: "OL85892W", language: "en" },
});

describe("Open Library Connector", () => {
  it("lists a public-domain work as a Safe, completed Book with its author, first year's cover and Open Library cover", async () => {
    const listings = await connector().search({ text: "dracula" });
    expect(listings.find((l) => l.id === "OL85892W")).toEqual({
      id: "OL85892W",
      sourceId: "open-library",
      title: "Dracula",
      alternateTitles: [],
      mediaType: "Book",
      authors: ["Bram Stoker"],
      coverUrl: "https://covers.openlibrary.org/b/id/12216503-M.jpg",
      contentRating: "Safe",
      status: "Completed",
    });
  });

  it("asks Open Library only for public e-books, with the user's words and nothing read as query syntax", async () => {
    const fetch = replayFetch();
    await connector(fetch).search({ text: "dracula" });
    const q = new URL(fetch.requests[0]!.url).searchParams.get("q");
    expect(q).toBe("dracula ebook_access:public");
  });

  it("lists only works with a readable Internet Archive scan, leaving Gutenberg and Standard Ebooks editions to their own Sources", async () => {
    const dracula = (await connector().search({ text: "dracula" })).map((l) => l.id);
    expect(dracula).toContain("OL46717222W");
    expect(dracula).not.toContain("OL35956226W"); // Gutenberg's Dracula only.
    // Frankenstein's main work is public on Open Library through Standard Ebooks' edition, with no open scan.
    const frankenstein = (await connector().search({ text: "frankenstein" })).map((l) => l.id);
    expect(frankenstein).toContain("OL41706747W");
    expect(frankenstein).not.toContain("OL450063W");
  });

  it("lists only works first published long enough ago to be in the public domain", async () => {
    // Open Library calls a 2008 Frankenstein edition and 1990s books "public"; they are left out.
    const ids = (await connector().search({ text: "frankenstein" })).map((l) => l.id);
    for (const recent of ["OL45991980W", "OL6037333W", "OL22670145W", "OL17597290W"]) expect(ids).not.toContain(recent);
  });

  it("finds nothing for words no public book has", async () => {
    expect(await connector().search({ text: "qwxzvbnm" })).toEqual([]);
  });

  it("offers only Books, rated Safe", async () => {
    const fetch = replayFetch();
    expect(await connector(fetch).search({ text: "dracula", mediaTypes: ["Manga"] })).toEqual([]);
    expect(await connector(fetch).search({ text: "dracula", contentRatings: ["Suggestive"] })).toEqual([]);
    expect(fetch.requests).toEqual([]);
  });

  it("gives a work's description and its subjects as Genres", async () => {
    const details = await connector().getListingDetails("OL85892W");
    expect(details.description).toMatch(/^In the story, a couple and their friends are tormented by Count Dracula/);
    expect(details.genres).toEqual(expect.arrayContaining(["Horror", "Thriller", "Psychological"]));
    expect(details.genres).not.toContain("Romance");
  });

  it("knows no Listing for an id that isn't an Open Library work, without asking", async () => {
    const fetch = replayFetch();
    await expect(connector(fetch).getListingDetails("../authors/OL31727A")).rejects.toBeInstanceOf(ListingNotFoundError);
    expect(fetch.requests).toEqual([]);
  });

  it("offers each public scan of a work as a whole-book Chapter 1, dated by its year of publication", async () => {
    const releases = await connector().getReleases("OL85892W");
    expect(releases.map((r) => r.id).sort()).toEqual(["dracula00stok", TORONTO_SCAN]);
    expect(releases.find((r) => r.id === TORONTO_SCAN)).toEqual({
      id: TORONTO_SCAN,
      sourceId: "open-library",
      listingId: "OL85892W",
      chapter: { number: 1, title: "Dracula" },
      language: "en",
      publishedAt: "1897-01-01T00:00:00.000Z",
    });
    expect(await connector().getReleases("OL85892W", { languages: ["fr"] })).toEqual([]);
  });

  it("lists a work's Releases from one archive.org search, without looking up each scan's files", async () => {
    const fetch = replayFetch();
    expect(await connector(fetch).getReleases("OL85892W")).toHaveLength(2);
    expect(fetch.requests.map((r) => new URL(r.url).pathname)).toEqual(["/advancedsearch.php"]);
  });

  it("reads a scan from its EPUB first", async () => {
    expect(await connector().getReleaseContent(TORONTO_SCAN)).toEqual({
      kind: "text",
      format: "epub",
      url: downloadUrl(TORONTO_SCAN, `${TORONTO_SCAN}.epub`),
    });
  });

  it("never picks an LCP-encrypted file", async () => {
    // The scan has an open EPUB and an "LCP Encrypted EPUB"; without the open one, the PDF.
    expect(await connector().getReleaseContent(LCP_SCAN)).toMatchObject({ format: "epub", url: downloadUrl(LCP_SCAN, `${LCP_SCAN}.epub`) });
    const fetch = replayFetch(variantOf(LCP_SCAN, (item) => (item.files = item.files.filter((f) => f.name !== `${LCP_SCAN}.epub`))));
    expect(await connector(fetch).getReleaseContent(LCP_SCAN)).toMatchObject({ format: "pdf", url: downloadUrl(LCP_SCAN, `${LCP_SCAN}.pdf`) });
  });

  it("never offers a borrow-only scan, nor its DRM files when its open ones are private", async () => {
    await expect(connector().getReleaseContent(BORROW_ONLY_SCAN)).rejects.toBeInstanceOf(ReleaseNotFoundError);
    // Even with the lending-library marks gone, its files are private or encrypted (LCP, ACS): nothing to read.
    const unmarked = variantOf(BORROW_ONLY_SCAN, (item) => {
      delete item.metadata["access-restricted-item"];
      item.metadata.collection = ["internetarchivebooks"];
      item.metadata.openlibrary_work = "OL85892W";
      item.metadata.date = "1897";
    });
    await expect(connector(replayFetch(unmarked)).getReleaseContent(BORROW_ONLY_SCAN)).rejects.toBeInstanceOf(ReleaseNotFoundError);
  });

  it("says an open scan with no file it may read has no open file, so another edition can be chosen", async () => {
    const unmarked = variantOf(BORROW_ONLY_SCAN, (item) => {
      delete item.metadata["access-restricted-item"];
      item.metadata.collection = ["internetarchivebooks"];
      item.metadata.openlibrary_work = "OL85892W";
      item.metadata.date = "1897";
    });
    await expect(connector(replayFetch(unmarked)).getReleaseContent(BORROW_ONLY_SCAN)).rejects.toBeInstanceOf(NoOpenFileError);
    // A lent scan is simply not a Release here.
    await expect(connector().getReleaseContent(BORROW_ONLY_SCAN)).rejects.not.toBeInstanceOf(NoOpenFileError);
  });

  it("never offers a scan published too recently to be in the public domain", async () => {
    const recent = variantOf(TORONTO_SCAN, (item) => {
      item.metadata.date = "1931";
      delete item.metadata["possible-copyright-status"];
    });
    await expect(connector(replayFetch(recent)).getReleaseContent(TORONTO_SCAN)).rejects.toBeInstanceOf(ReleaseNotFoundError);
  });

  it("falls back to the PDF, then the OCR text, skipping files bigger than the file safety gate takes", async () => {
    const withoutEpub = variantOf(TORONTO_SCAN, (item) => {
      item.files = item.files.filter((f) => f.name !== `${TORONTO_SCAN}.epub`);
    });
    expect(await connector(replayFetch(withoutEpub)).getReleaseContent(TORONTO_SCAN)).toMatchObject({ format: "pdf" });
    const hugePdf = variantOf(TORONTO_SCAN, (item) => {
      item.files = item.files.filter((f) => f.name !== `${TORONTO_SCAN}.epub`);
      for (const f of item.files) if (f.name === `${TORONTO_SCAN}.pdf`) f.size = String(150 * 1024 * 1024);
    });
    expect(await connector(replayFetch(hugePdf)).getReleaseContent(TORONTO_SCAN)).toEqual({
      kind: "text",
      format: "text",
      url: downloadUrl(TORONTO_SCAN, `${TORONTO_SCAN}_djvu.txt`),
    });
  });

  it("sends a generic User-Agent, with a contact only when one is set", async () => {
    const plain = replayFetch();
    await connector(plain).search({ text: "dracula" });
    for (const { userAgent } of plain.requests) expect(userAgent).toBe("GlobalReader/0.1 (personal reading app)");
    const withContact = replayFetch();
    await connector(withContact, "https://example.org/me").search({ text: "dracula" });
    expect(withContact.requests.length).toBeGreaterThan(1);
    for (const { userAgent } of withContact.requests) expect(userAgent).toBe("GlobalReader/0.1 (personal reading app; https://example.org/me)");
  });

  it("makes at most one request a second to openlibrary.org and to archive.org", async () => {
    // One site at a time: the fake clock is shared, so another site's wait would move it too.
    const gaps = async (calls: (c: ReturnType<typeof connector>) => Promise<unknown>[]) => {
      const clock = fakeClock();
      const fetch = timedFetch(clock, replayFetch());
      await Promise.all(calls(createOpenLibraryConnector({ fetch, clock, now: () => RECORDED_ON })));
      expect(fetch.started.length).toBeGreaterThan(2);
      for (let i = 1; i < fetch.started.length; i++) expect(fetch.started[i]! - fetch.started[i - 1]!).toBeGreaterThanOrEqual(1000);
    };
    await gaps((c) => [c.getListingDetails("OL85892W"), c.getListingDetails("OL46717222W")]); // openlibrary.org
    // archive.org: listing Releases and opening them.
    await gaps((c) => [c.getReleases("OL85892W"), c.getReleaseContent(TORONTO_SCAN), c.getReleases("OL46717222W"), c.getReleaseContent(LCP_SCAN)]);
  });

  it("fetches covers by id at once, not queued behind the one-a-second limit (Open Library doesn't limit them)", async () => {
    const covers = [12216503, 12216504, 12216505].map((id) => `https://covers.openlibrary.org/b/id/${id}-M.jpg`);
    const jpeg = { body: new Uint8Array([0xff, 0xd8, 0xff]), contentType: "image/jpeg" };
    const clock = fakeClock();
    const fetch = timedFetch(clock, replayFetch(Object.fromEntries(covers.map((url) => [url, jpeg]))));
    const c = createOpenLibraryConnector({ fetch, clock, now: () => RECORDED_ON });
    const answers = await Promise.all(covers.map((url) => c.fetchFile!(url)));
    expect(answers.every((r) => r.ok)).toBe(true);
    expect(new Set(fetch.started).size).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  it("fetches only its own covers and archive.org files", async () => {
    const cover = "https://covers.openlibrary.org/b/id/12216503-M.jpg";
    const fetch = replayFetch({ [cover]: { body: new Uint8Array([0xff, 0xd8, 0xff]), contentType: "image/jpeg" } });
    expect((await connector(fetch).fetchFile!(cover)).ok).toBe(true);
    expect(() => connector(fetch).fetchFile!("https://example.org/file.epub")).toThrow();
  });

  it("opens a work a search just found asking Open Library only for its description, and archive.org nothing", async () => {
    const fetch = replayFetch();
    const c = connector(fetch);
    await c.search({ text: "dracula" });
    const searched = fetch.requests.length;
    const details = await c.getListingDetails("OL85892W");
    const releases = [...(await c.getReleases("OL85892W")), ...(await c.getReleases("OL46717222W"))];
    expect(fetch.requests.slice(searched).map((r) => r.url)).toEqual(["https://openlibrary.org/works/OL85892W.json"]);
    // The same as asking afresh.
    expect(details).toEqual(await connector().getListingDetails("OL85892W"));
    const fresh = connector();
    expect(releases).toEqual([...(await fresh.getReleases("OL85892W")), ...(await fresh.getReleases("OL46717222W"))]);
  });

  it("asks again once what a search found is ten minutes old", async () => {
    const fetch = replayFetch();
    const clock = fakeClock();
    const c = createOpenLibraryConnector({ fetch, clock, now: () => RECORDED_ON });
    await c.search({ text: "dracula" });
    await clock.sleep(10 * 60_000);
    const searched = fetch.requests.length;
    await c.getReleases("OL85892W");
    expect(fetch.requests.slice(searched).map((r) => new URL(r.url).pathname)).toEqual(["/advancedsearch.php"]);
  });

  it("asks archive.org once for the scans of works whose Releases are asked for together, as a Title's Listings are", async () => {
    const fetch = replayFetch();
    const c = connector(fetch);
    const [stoker, other] = await Promise.all([c.getReleases("OL85892W"), c.getReleases("OL46717222W")]);
    expect(fetch.requests.map((r) => new URL(r.url).pathname)).toEqual(["/advancedsearch.php"]);
    expect(stoker).toEqual(await connector().getReleases("OL85892W"));
    expect(other).toEqual(await connector().getReleases("OL46717222W"));
  });

  it("is registered by default and can be switched off", () => {
    const ids = (env: NodeJS.ProcessEnv) => defaultConnectors(env).map((c) => c.source.id);
    expect(ids({})).toContain("open-library");
    expect(ids({ GLOBAL_READER_OPEN_LIBRARY: "0" })).not.toContain("open-library");
  });
});

// archive.org's file downloads redirect to storage nodes this environment can't reach, so the
// files here are small generated ones served at the URLs the recorded metadata names.
describe("Open Library books through the server", () => {
  let server: TestServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  async function serve(fetch: ReplayFetch, maxFileBytes?: number) {
    server = await startTestServer({ connectors: [connector(fetch)], fileLimits: maxFileBytes ? { maxFileBytes } : {} });
    const token = await server.logIn();
    const res = await server.fetch(`/api/sources/open-library/releases/${TORONTO_SCAN}/content`, { token });
    expect(res.status).toBe(200);
    const content = (await res.json()) as ReleaseContent;
    return server.fetch(content.kind === "text" ? content.url : "");
  }

  it("serves a scan's EPUB through the file safety gate", async () => {
    const epub = zipSync({
      mimetype: [strToU8("application/epub+zip"), { level: 0 }],
      "META-INF/container.xml": strToU8(
        '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      ),
      "OEBPS/content.opf": strToU8('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"></package>'),
    });
    const fetch = replayFetch({ [downloadUrl(TORONTO_SCAN, `${TORONTO_SCAN}.epub`)]: { body: epub, contentType: "application/epub+zip" } });
    const file = await serve(fetch);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/epub+zip");
    // The file is chosen and checked once per open: the content and file routes share one /metadata lookup.
    expect(fetch.requests.map((r) => r.url)).toEqual([metadataUrl(TORONTO_SCAN), downloadUrl(TORONTO_SCAN, `${TORONTO_SCAN}.epub`)]);
  });

  it("serves a scan's PDF, and says plainly when it is too big for the file safety gate", async () => {
    const withoutEpub = variantOf(TORONTO_SCAN, (item) => {
      item.files = item.files.filter((f) => f.name !== `${TORONTO_SCAN}.epub`);
    });
    const pdf = strToU8(`%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n${" ".repeat(2048)}\n%%EOF\n`);
    const pdfAt = { [downloadUrl(TORONTO_SCAN, `${TORONTO_SCAN}.pdf`)]: { body: pdf, contentType: "application/pdf" } };
    const file = await serve(replayFetch({ ...withoutEpub, ...pdfAt }));
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    await server!.close();

    const tooBig = await serve(replayFetch({ ...withoutEpub, ...pdfAt }), 1024);
    expect(tooBig.status).toBe(422);
    expect(await tooBig.text()).toMatch(/larger than the 1 KB limit/);
  });
});
