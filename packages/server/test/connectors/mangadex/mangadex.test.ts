// What the MangaDex Connector makes of MangaDex's real answers, beyond the
// shared contract: mapping, crediting, rate limits and the @Home image rules.
import { describe, expect, it } from "vitest";
import { createMangaDexConnector, ExternalReleaseError, ImageNotAllowedError, type Clock } from "../../../src/index";
import { fakeClock } from "../../support/fake-clock";
import { replayFetch, type ReplayOptions } from "./replay";
import { CHAINSAW_MAN, MAGUS_BRIDE, MAGUS_QUERY, SOLO_LEVELING_QUERY } from "./scenario";

const FIRST_EN_CHAPTER = "38188cca-f0bc-43d6-a0bc-3adcebc68d83";
const NODE = "https://cmdxd98sb0x3yprd.mangadex.network";
const HASH = "f75240926871411fb933411dc5128829";
const FIRST_PAGE = `${NODE}/data/${HASH}/x1-cb1a9dcf60a61ca1d3575ff63e99914678c1a906b44033736aefe4a9e30f5c7d.jpg`;

function connect(options: ReplayOptions & { clock?: Clock; excludedGroups?: string[] } = {}) {
  const replay = replayFetch(options);
  const connector = createMangaDexConnector({
    fetch: replay.fetch,
    clock: options.clock,
    excludedGroups: options.excludedGroups,
  });
  return { connector, requests: replay.requests };
}


describe("MangaDex search", () => {
  it("finds Listings with English titles, authors, cover, Media Type, Content Rating, status and the languages of their chapters", async () => {
    const { connector } = connect();
    const [magus] = await connector.search({ text: MAGUS_QUERY });
    expect(magus).toEqual({
      id: MAGUS_BRIDE,
      sourceId: "mangadex",
      title: "The Ancient Magus' Bride",
      mediaType: "Manga",
      authors: ["Yamazaki Kore"],
      coverUrl: `https://uploads.mangadex.org/covers/${MAGUS_BRIDE}/2247a839-758e-4fd5-b179-cbea596044fb.jpg.512.jpg`,
      contentRating: "Safe",
      alternateTitles: expect.arrayContaining(["魔法使いの嫁", "Mahou Tsukai no Yome", "The Magician's Bride"]),
      status: "Ongoing",
      // Every language with a chapter, official-platform ones too: search can only rule others out.
      languages: ["es-la", "es", "pt-br", "en", "ru", "tr", "hu", "ja"],
    });
    expect(magus!.alternateTitles).not.toContain(magus!.title);
    expect(magus!.latestChapter).toBeUndefined();
  });

  it("uses an English alternate title when the main title is romanized, and Korean works are Manhwa", async () => {
    const { connector } = connect();
    const listings = await connector.search({
      text: SOLO_LEVELING_QUERY,
      mediaTypes: ["Manhwa"],
      contentRatings: ["Safe"],
    });
    expect(listings[0]).toMatchObject({ title: "Solo Leveling", mediaType: "Manhwa" });
    expect(listings[0]!.authors).toContain("Chugong (추공)");
  });

  it("asks MangaDex only for the Content Ratings wanted, and asks nothing for Media Types it lacks", async () => {
    const { connector, requests } = connect();
    await connector.search({ text: MAGUS_QUERY, contentRatings: ["Safe"] });
    expect(requests[0]!.url).toContain("contentRating%5B%5D=safe&includes");
    expect(await connector.search({ text: MAGUS_QUERY, mediaTypes: ["Book"] })).toEqual([]);
    expect(requests).toHaveLength(1);
  });

  it("sends its own User-Agent and no credentials", async () => {
    const { connector, requests } = connect();
    await connector.search({ text: MAGUS_QUERY });
    expect(requests[0]!.headers["user-agent"]).toMatch(/^GlobalReader\//);
    expect(requests[0]!.headers.authorization).toBeUndefined();
    expect(requests[0]!.headers.via).toBeUndefined();
  });
});

describe("MangaDex Listing details", () => {
  it("gives alternate titles in every language, description, Genres and status", async () => {
    const { connector } = connect();
    const details = await connector.getListingDetails(MAGUS_BRIDE);
    expect(details.alternateTitles).toEqual(
      expect.arrayContaining(["魔法使いの嫁", "Mahou Tsukai no Yome", "The Magician's Bride", "마법사의 신부"]),
    );
    expect(details.alternateTitles).not.toContain(details.title);
    expect(details.description).toMatch(/^With her mother dead and father long gone, Chise Hatori/);
    expect(details.genres).toEqual(["Romance", "Drama", "Fantasy", "Slice of Life"]);
    expect(details.status).toBe("Ongoing");
  });
});

describe("MangaDex Releases", () => {
  it("credits each Release's Scanlation Group, with Chapter and Volume numbers and dates", async () => {
    const { connector } = connect();
    const releases = await connector.getReleases(MAGUS_BRIDE, { languages: ["en"] });
    expect(releases).toHaveLength(127);
    expect(releases[0]).toEqual({
      id: FIRST_EN_CHAPTER,
      sourceId: "mangadex",
      listingId: MAGUS_BRIDE,
      chapter: { number: 1, volume: 1, title: "April Showers Bring May Flowers" },
      language: "en",
      scanlationGroup: { id: "8ec7a994-8050-42b3-be93-4269ef544b62", name: "Maigo" },
      publishedAt: "2018-02-02T18:42:34+00:00",
    });
    // Another group's Release of the same Chapter is kept, with its title trimmed.
    expect(releases[1]).toMatchObject({
      chapter: { number: 1, title: "April Showers Bring May Flowers" },
      scanlationGroup: { name: "Sense Scans" },
    });
  });

  it("credits every group of a joint Release, and leaves out the group when there is none", async () => {
    const { connector } = connect();
    const releases = await connector.getReleases(MAGUS_BRIDE, { languages: ["en"] });
    const names = new Set(releases.map((r) => r.scanlationGroup?.name));
    expect(names).toContain("Duranki & Durga");
    expect(names).toContain(undefined);
  });

  it("asks MangaDex to leave out Scanlation Groups that asked for removal", async () => {
    const empty = () => Response.json({ result: "ok", data: [], limit: 500, offset: 0, total: 0 });
    const { connector, requests } = connect({
      excludedGroups: ["8ec7a994-8050-42b3-be93-4269ef544b62"],
      override: (r) => (r.url.includes("/feed?") ? empty() : undefined),
    });
    await connector.getReleases(MAGUS_BRIDE, { languages: ["en"] });
    expect(requests[0]!.url).toContain("excludedGroups%5B%5D=8ec7a994-8050-42b3-be93-4269ef544b62");
  });
});

describe("MangaDex Chapter List speed", () => {
  /** The saved English feed of The Ancient Magus' Bride, as if MangaDex had `total` chapters over several pages. */
  function longFeed(total: number) {
    const feedOf = (url: string) => new URL(url).searchParams;
    const saved = replayFetch();
    return async (url: string): Promise<{ offset: number; body: { data: { id: string }[] } & Record<string, unknown> }> => {
      const offset = Number(feedOf(url).get("offset"));
      const first = (await (await saved.fetch(url.replace(/offset=\d+/, "offset=0"))).json()) as {
        data: { id: string }[];
      };
      // Each later page holds one saved chapter, so the order the pages are put together in shows.
      const data = offset === 0 ? first.data : [first.data[offset / 500]!];
      return { offset, body: { ...first, data, offset, total } };
    };
  }

  it("asks for the remaining feed pages together once the first page gives the total, keeping their order", async () => {
    const page = longFeed(1500);
    const events: string[] = [];
    let thirdStarted!: () => void;
    const third = new Promise<void>((resolve) => (thirdStarted = resolve));
    const connector = createMangaDexConnector({
      clock: fakeClock(),
      fetch: async (url) => {
        const { offset, body } = await page(url);
        events.push(`start ${offset}`);
        if (offset === 1000) thirdStarted();
        // The second page is slow: it answers only once the third has been asked for.
        if (offset === 500) await Promise.race([third, new Promise((resolve) => setTimeout(resolve, 200))]);
        events.push(`finish ${offset}`);
        return Response.json(body);
      },
    });
    const releases = await connector.getReleases(MAGUS_BRIDE, { languages: ["en"] });
    expect(events).toEqual(["start 0", "finish 0", "start 500", "start 1000", "finish 1000", "finish 500"]);
    // The first page's Releases, then the second page's chapter, then the third's.
    expect(releases).toHaveLength(129);
    expect(releases.slice(-2).map((r) => r.id)).toEqual([releases[1]!.id, releases[2]!.id]);
  });

  it("keeps the feed pages within 5 requests a second", async () => {
    const page = longFeed(4000);
    const clock = fakeClock();
    const started: number[] = [];
    const connector = createMangaDexConnector({
      clock,
      fetch: async (url) => {
        started.push(clock.now());
        return Response.json((await page(url)).body);
      },
    });
    await connector.getReleases(MAGUS_BRIDE, { languages: ["en"] });
    expect(started).toHaveLength(8);
    for (let i = 5; i < started.length; i++) expect(started[i]! - started[i - 5]!).toBeGreaterThanOrEqual(1000);
  });
});

describe("MangaDex External Releases", () => {
  // Chainsaw Man's first English Chapter on MangaDex: a link to MANGA Plus, and one to VIZ.
  const MANGA_PLUS_CHAPTER = "a59b7d15-50f0-4534-b7e1-e8f1e0db8695";
  const VIZ_CHAPTER = "6f2b5712-2461-48fd-a519-c2c9cb93f0b1";

  it("lists a chapter that links out to an official platform as an External Release, crediting the platform and the group", async () => {
    const { connector } = connect();
    const releases = await connector.getReleases(CHAINSAW_MAN, { languages: ["en"] });
    expect(releases.find((r) => r.id === MANGA_PLUS_CHAPTER)).toEqual({
      id: MANGA_PLUS_CHAPTER,
      sourceId: "mangadex",
      listingId: CHAINSAW_MAN,
      chapter: { number: 1, volume: 1, title: "Dog & Chainsaw" },
      language: "en",
      scanlationGroup: { id: expect.any(String), name: "MangaPlus" },
      publishedAt: expect.any(String),
      external: { platform: "MANGA Plus", url: "https://mangaplus.shueisha.co.jp/viewer/1001249" },
    });
    expect(releases.find((r) => r.id === VIZ_CHAPTER)?.external).toEqual({
      platform: "VIZ",
      url: "https://viz.com/shonenjump/-/chapter/17489",
    });
    // Chapters with pages on MangaDex stay ordinary Releases.
    expect(releases.some((r) => r.chapter.number === 1 && !r.external)).toBe(true);
  });

  it("doesn't ask MangaDex to leave out chapters with an external URL (which have no pages)", async () => {
    const { connector, requests } = connect();
    await connector.getReleases(CHAINSAW_MAN, { languages: ["en"] });
    expect(requests[0]!.url).not.toContain("includeExternalUrl");
    expect(requests[0]!.url).not.toContain("includeEmptyPages");
  });

  it("says an External Release is read on its platform instead of giving pages", async () => {
    const { connector } = connect();
    const error = await connector.getReleaseContent(MANGA_PLUS_CHAPTER).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ExternalReleaseError);
    expect((error as ExternalReleaseError).external).toEqual({
      platform: "MANGA Plus",
      url: "https://mangaplus.shueisha.co.jp/viewer/1001249",
    });
  });
});

describe("MangaDex Release content through MangaDex@Home", () => {
  it("lists the Chapter's pages in order on the @Home node MangaDex assigned", async () => {
    const { connector } = connect();
    const content = await connector.getReleaseContent(FIRST_EN_CHAPTER);
    if (content.kind !== "image") throw new Error("expected image pages");
    expect(content.pages).toHaveLength(51);
    expect(content.pages[0]!.url).toBe(FIRST_PAGE);
    expect(content.pages[1]!.url).toMatch(new RegExp(`^${NODE}/data/${HASH}/x2-`));
  });

  it("fetches a page from the node without credentials and reports it to MangaDex", async () => {
    const { connector, requests } = connect();
    await connector.getReleaseContent(FIRST_EN_CHAPTER);
    const image = await connector.fetchImage!(FIRST_PAGE);
    expect(image.contentType).toBe("image/jpeg");
    expect(image.body.byteLength).toBe(388077);

    const pageRequest = requests.find((r) => r.url === FIRST_PAGE)!;
    expect(pageRequest.headers.authorization).toBeUndefined();
    const report = requests.find((r) => r.url === "https://api.mangadex.network/report")!;
    expect(report.method).toBe("POST");
    expect(report.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(report.body!)).toEqual({
      url: FIRST_PAGE,
      success: true,
      cached: false,
      bytes: 388077,
      duration: expect.any(Number),
    });
  });

  it("reports a failing node and fetches the page again from a freshly assigned node", async () => {
    let failed = false;
    const { connector, requests } = connect({
      override: (r) => {
        if (r.url === FIRST_PAGE && !failed) {
          failed = true;
          return new Response("Forbidden", { status: 403 });
        }
        return undefined;
      },
    });
    await connector.getReleaseContent(FIRST_EN_CHAPTER);
    const image = await connector.fetchImage!(FIRST_PAGE);
    expect(image.body.byteLength).toBe(388077);

    const reports = requests.filter((r) => r.url.endsWith("/report")).map((r) => JSON.parse(r.body!));
    expect(reports[0]).toMatchObject({ url: FIRST_PAGE, success: false, bytes: 0 });
    expect(reports[1]).toMatchObject({ url: FIRST_PAGE, success: true });
    expect(requests.filter((r) => r.url.includes("/at-home/server/"))).toHaveLength(2);
  });

  it("reuses the node it was assigned instead of asking again for every page", async () => {
    const { connector, requests } = connect();
    await connector.getReleaseContent(FIRST_EN_CHAPTER);
    await connector.getReleaseContent(FIRST_EN_CHAPTER);
    expect(requests.filter((r) => r.url.includes("/at-home/server/"))).toHaveLength(1);
  });

  it("asks for a Chapter's node once when its pages are asked for together", async () => {
    const { connector, requests } = connect();
    await Promise.all([connector.getReleaseContent(FIRST_EN_CHAPTER), connector.getReleaseContent(FIRST_EN_CHAPTER)]);
    expect(requests.filter((r) => r.url.includes("/at-home/server/"))).toHaveLength(1);
  });

  it("asks for a fresh node once when several pages fail on the same node together", async () => {
    const tried = new Set<string>();
    const { connector, requests } = connect({
      override: (r) => {
        if (!r.url.startsWith(NODE)) return undefined;
        // Each page fails on its first try; the saved first page stands in for every page after that.
        if (!tried.has(r.url)) {
          tried.add(r.url);
          return new Response("Bad Gateway", { status: 502 });
        }
        return r.url === FIRST_PAGE ? undefined : new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { "content-type": "image/jpeg" } });
      },
    });
    const content = await connector.getReleaseContent(FIRST_EN_CHAPTER);
    if (content.kind !== "image") throw new Error("expected image pages");
    await Promise.all(content.pages.slice(0, 3).map((page) => connector.fetchImage!(page.url)));
    expect(requests.filter((r) => r.url.includes("/at-home/server/"))).toHaveLength(2);
  });

  it("refuses to fetch images from anywhere but MangaDex's image hosts", async () => {
    const { connector, requests } = connect();
    for (const url of [
      "https://example.com/data/abc/1.jpg",
      "http://uploads.mangadex.org/covers/x/y.jpg",
      "https://api.mangadex.network/report",
      "https://mangadex.network.example.com/data/abc/1.jpg",
    ]) {
      await expect(connector.fetchImage!(url)).rejects.toBeInstanceOf(ImageNotAllowedError);
    }
    expect(requests).toHaveLength(0);
  });
});

describe("MangaDex rate limits", () => {
  it("starts at most 5 API requests per second", async () => {
    const clock = fakeClock();
    const started: number[] = [];
    const connector = createMangaDexConnector({
      clock,
      fetch: async (url, init) => {
        started.push(clock.now());
        return replayFetch().fetch(url, init);
      },
    });
    await Promise.all(Array.from({ length: 12 }, () => connector.search({ text: MAGUS_QUERY })));
    expect(started).toHaveLength(12);
    for (let i = 5; i < started.length; i++) expect(started[i]! - started[i - 5]!).toBeGreaterThanOrEqual(1000);
    expect(started.at(-1)! - started[0]!).toBeLessThan(3000);
  });

  it("stops calling MangaDex after a 429 until the time it gives", async () => {
    const clock = fakeClock();
    const retryAt = Math.ceil(clock.now() / 1000) + 30;
    let limited = true;
    const { connector } = connect({
      clock,
      override: () => {
        if (!limited) return undefined;
        limited = false;
        return new Response("{}", { status: 429, headers: { "x-ratelimit-retry-after": String(retryAt) } });
      },
    });
    await expect(connector.search({ text: MAGUS_QUERY })).rejects.toThrow(/429/);
    await connector.search({ text: MAGUS_QUERY });
    expect(clock.now()).toBeGreaterThanOrEqual(retryAt * 1000);
  });
});
