// Test point 1: the server API, started with stand-in Connectors.
import { afterEach, describe, expect, it } from "vitest";
import type { Title } from "@global-reader/domain";
import type { Connector } from "../src/index";
import { createStandInConnector, type StandInCatalogue } from "../src/index";
import { readSearch } from "./support/search-stream";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe("passphrase protection", () => {
  it("refuses API calls without a device token", async () => {
    server = await startTestServer();
    const res = await server.fetch("/api/search?q=magus");
    expect(res.status).toBe(401);
  });

  it("refuses API calls with an unknown device token", async () => {
    server = await startTestServer();
    const res = await server.fetch("/api/search?q=magus", { token: "not-a-real-token" });
    expect(res.status).toBe(401);
  });

  it("refuses a wrong passphrase", async () => {
    server = await startTestServer({ passphrase: "correct horse" });
    const res = await server.fetch("/api/session", {
      method: "POST",
      json: { passphrase: "wrong horse" },
    });
    expect(res.status).toBe(401);
  });

  it("issues a device token for the right passphrase that unlocks the API", async () => {
    server = await startTestServer({ passphrase: "correct horse" });
    const res = await server.fetch("/api/session", {
      method: "POST",
      json: { passphrase: "correct horse" },
    });
    expect(res.status).toBe(201);
    const { token } = (await res.json()) as { token: string };
    expect(token).toEqual(expect.any(String));

    const search = await server.fetch("/api/search?q=magus", { token });
    expect(search.status).toBe(200);
  });

  it("keeps device tokens valid after the server restarts", async () => {
    server = await startTestServer({ passphrase: "correct horse" });
    const token = await server.logIn();
    const restarted = await server.restart();
    server = restarted;
    const res = await server.fetch("/api/search?q=magus", { token });
    expect(res.status).toBe(200);
  });
});

describe("search", () => {
  it("streams Title results from every registered Source and finishes", async () => {
    server = await startTestServer({
      connectors: [
        createStandInConnector({ catalogue: catalogue("shelf-a", [book("a-1", "Moby-Dick", "Herman Melville")]) }),
        createStandInConnector({ catalogue: catalogue("shelf-b", [book("b-2", "Persuasion", "Jane Austen")]) }),
      ],
    });
    const token = await server.logIn();

    const res = await server.fetch("/api/search?q=moby", { token });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/x-ndjson/);
    const final = await readSearch(res).final();
    expect(final.done).toBe(true);
    expect(final.sources.map((s) => [s.source.id, s.state])).toEqual([
      ["shelf-a", "answered"],
      ["shelf-b", "answered"],
    ]);
    expect(final.titles.map((t) => [t.title, t.mediaType, t.authors, sources(t)])).toEqual([
      ["Moby-Dick", "Book", ["Herman Melville"], ["shelf-a"]],
    ]);
  });

  it("shows each Source's results as soon as it answers, without waiting for slow ones", async () => {
    const slow = heldBack(
      createStandInConnector({ catalogue: catalogue("slow", [book("s-1", "Persuasion", "Jane Austen")]) }),
    );
    server = await startTestServer({
      connectors: [
        slow.connector,
        createStandInConnector({ catalogue: catalogue("fast", [book("f-1", "Emma", "Jane Austen")]) }),
      ],
    });
    const token = await server.logIn();

    const search = readSearch(await server.fetch("/api/search?q=austen", { token }));

    const early = await search.until((p) => p.titles.length > 0);
    expect(early.done).toBe(false);
    expect(early.titles.map((t) => t.title)).toEqual(["Emma"]);
    expect(early.sources.find((s) => s.source.id === "slow")?.state).toBe("searching");

    slow.release();
    const final = await search.final();
    expect(final.done).toBe(true);
    expect(final.titles.map((t) => t.title).sort()).toEqual(["Emma", "Persuasion"]);
  });

  it("marks a Source that takes too long as still searching, and adds its results when they arrive", async () => {
    const slow = heldBack(
      createStandInConnector({ catalogue: catalogue("slow", [book("s-1", "Persuasion", "Jane Austen")]) }),
    );
    server = await startTestServer({ connectors: [slow.connector], stillSearchingAfterMs: 20 });
    const token = await server.logIn();

    const search = readSearch(await server.fetch("/api/search?q=austen", { token }));

    const waiting = await search.until((p) => p.sources[0]?.state !== "searching");
    expect(waiting.sources[0]?.state).toBe("still-searching");
    expect(waiting.done).toBe(false);

    slow.release();
    const final = await search.final();
    expect(final.sources[0]?.state).toBe("answered");
    expect(final.titles.map((t) => t.title)).toEqual(["Persuasion"]);
  });

  it("shows a failing Source as unavailable while the others still answer", async () => {
    const broken = heldBack(createStandInConnector({ catalogue: catalogue("broken", []) }));
    broken.fail(new Error("Source is down"));
    server = await startTestServer({
      connectors: [
        broken.connector,
        createStandInConnector({ catalogue: catalogue("working", [book("w-1", "Emma", "Jane Austen")]) }),
      ],
    });
    const token = await server.logIn();

    const final = await readSearch(await server.fetch("/api/search?q=emma", { token })).final();

    expect(final.done).toBe(true);
    expect(final.sources.map((s) => [s.source.id, s.state])).toEqual([
      ["broken", "unavailable"],
      ["working", "answered"],
    ]);
    expect(final.titles.map((t) => t.title)).toEqual(["Emma"]);
  });
});

describe("narrowing search", () => {
  async function titlesFor(token: string, query: string): Promise<Title[]> {
    return (await readSearch(await server!.fetch(`/api/search?${query}`, { token })).final()).titles;
  }

  it("narrows results to the requested Media Type", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const titles = await titlesFor(token, "q=magus&mediaType=Light%20Novel");
    expect(titles.map((t) => t.title)).toEqual(["The Ancient Magus' Bride: The Silver Yarn"]);
  });

  it("narrows results to Comics, Western comics read left-to-right", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const titles = await titlesFor(token, "q=courier&mediaType=Comic");
    expect(titles.map((t) => [t.title, t.mediaType])).toEqual([["The Clockwork Courier", "Comic"]]);
    expect(await titlesFor(token, "q=courier&mediaType=Manga")).toEqual([]);
  });

  it("gives each result a cover", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const [title] = await titlesFor(token, "q=pride");
    expect(title?.coverUrl).toMatch(/^data:image\/svg\+xml,/);
  });

  it("hides Suggestive, Erotica and Pornographic Titles by default", async () => {
    server = await startTestServer({ connectors: [ratedShelf()] });
    const token = await server.logIn();
    const titles = await titlesFor(token, "q=story");
    expect(titles.map((t) => t.contentRating)).toEqual(["Safe"]);
  });

  it("keeps them hidden even from a Source that ignores the Content Rating it was asked for", async () => {
    const shelf = ratedShelf();
    const careless: Connector = { ...shelf, search: ({ text }, signal) => shelf.search({ text }, signal) };
    server = await startTestServer({ connectors: [careless] });
    const token = await server.logIn();
    const titles = await titlesFor(token, "q=story");
    expect(titles.map((t) => t.contentRating)).toEqual(["Safe"]);
  });

  it("shows them once the preference is on, for every device", async () => {
    server = await startTestServer({ connectors: [ratedShelf()] });
    const phone = await server.logIn();
    const pc = await server.logIn();

    const before = await server.fetch("/api/preferences", { token: pc });
    expect(await before.json()).toMatchObject({ showAdultContent: false });

    const set = await server.fetch("/api/preferences", {
      method: "PATCH",
      token: phone,
      json: { showAdultContent: true },
    });
    expect(set.status).toBe(200);

    server = await server.restart();
    expect(await (await server.fetch("/api/preferences", { token: pc })).json()).toMatchObject({
      showAdultContent: true,
    });
    const titles = await titlesFor(pc, "q=story");
    expect(titles.map((t) => t.contentRating).sort()).toEqual(["Erotica", "Pornographic", "Safe", "Suggestive"]);
  });

  it("refuses a preference value of the wrong kind", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const res = await server.fetch("/api/preferences", {
      method: "PATCH",
      token,
      json: { showAdultContent: "yes please" },
    });
    expect(res.status).toBe(400);
    expect(await (await server.fetch("/api/preferences", { token })).json()).toMatchObject({
      showAdultContent: false,
    });
  });

  it("needs a device token for preferences", async () => {
    server = await startTestServer();
    expect((await server.fetch("/api/preferences")).status).toBe(401);
  });
});

function ratedShelf(): Connector {
  const ratings = ["Safe", "Suggestive", "Erotica", "Pornographic"] as const;
  return createStandInConnector({
    catalogue: catalogue(
      "rated",
      ratings.map((rating) => ({ ...book(rating, `A ${rating} story`, "Some Author"), contentRating: rating })),
    ),
  });
}

describe("combining Listings into Titles", () => {
  it("lists the Source with the most recent Chapter first", async () => {
    const manga = (id: string) => ({ ...book(id, "Frieren", "Kanehito Yamada"), mediaType: "Manga" as const });
    const release = (listingId: string, number: number, publishedAt: string) => ({
      id: `${listingId}-${number}`,
      listingId,
      chapter: { number },
      language: "en",
      publishedAt,
    });
    const behind = { ...catalogue("behind", [manga("x")]), releases: [release("x", 40, "2025-06-01T00:00:00Z")] };
    const ahead = {
      ...catalogue("ahead", [manga("y")]),
      releases: [release("y", 38, "2025-01-01T00:00:00Z"), release("y", 41, "2024-01-01T00:00:00Z")],
    };
    const titles = await searchAcross("frieren", behind, ahead);
    expect(titles.map(sources)).toEqual([["ahead", "behind"]]);
    expect(titles[0]?.latestChapter?.number).toBe(41);
  });

  it("gives each Title its publication status, from the first Source that knows it", async () => {
    const titles = await searchAcross(
      "pride",
      catalogue("shelf-a", [{ ...book("a-1", "Pride and Prejudice", "Jane Austen"), status: "Unknown" }]),
      catalogue("shelf-b", [book("b-1", "Pride and Prejudice", "Jane Austen")]),
    );
    expect(titles.map((t) => t.status)).toEqual(["Completed"]);
  });

  async function searchAcross(query: string, ...shelves: StandInCatalogue[]): Promise<Title[]> {
    server = await startTestServer({
      connectors: shelves.map((shelf) => createStandInConnector({ catalogue: shelf })),
    });
    const token = await server.logIn();
    const res = await server.fetch(`/api/search?q=${encodeURIComponent(query)}`, { token });
    return (await readSearch(res).final()).titles;
  }

  it("combines Listings whose title, author and Media Type agree, ignoring case, punctuation and name order", async () => {
    const titles = await searchAcross(
      "pride",
      catalogue("shelf-a", [book("a-1", "Pride and Prejudice", "Jane Austen")]),
      catalogue("shelf-b", [book("b-1", "PRIDE AND PREJUDICE.", "Austen, Jane")]),
    );
    expect(titles.map((t) => [t.title, sources(t)])).toEqual([["Pride and Prejudice", ["shelf-a", "shelf-b"]]]);
  });

  it("combines Listings when one's title is the other's alternate title", async () => {
    const titles = await searchAcross(
      "yamazaki",
      catalogue("shelf-a", [
        { ...book("a-1", "The Ancient Magus' Bride", "Kore Yamazaki"), mediaType: "Manga", alternateTitles: ["Mahou Tsukai no Yome"] },
      ]),
      catalogue("shelf-b", [{ ...book("b-1", "Mahou Tsukai no Yome", "Kore Yamazaki"), mediaType: "Manga" }]),
    );
    expect(titles.map((t) => [t.mediaType, sources(t)])).toEqual([["Manga", ["shelf-a", "shelf-b"]]]);
  });

  it("keeps Listings with the same title but different authors apart", async () => {
    const titles = await searchAcross(
      "poems",
      catalogue("shelf-a", [book("a-1", "Poems", "Emily Dickinson")]),
      catalogue("shelf-b", [book("b-1", "Poems", "Wilfred Owen")]),
    );
    expect(titles.map((t) => [t.title, t.authors, sources(t)])).toEqual(
      expect.arrayContaining([
        ["Poems", ["Emily Dickinson"], ["shelf-a"]],
        ["Poems", ["Wilfred Owen"], ["shelf-b"]],
      ]),
    );
    expect(titles).toHaveLength(2);
  });

  it("combines Listings whose authors differ only by a middle name one Source leaves out or shortens", async () => {
    for (const other of ["Mary Wollstonecraft Shelley", "Shelley, Mary Wollstonecraft", "Mary W. Shelley"]) {
      const titles = await searchAcross(
        "frankenstein",
        catalogue("shelf-a", [book("a-1", "Frankenstein", "Mary Shelley")]),
        catalogue("shelf-b", [book("b-1", "Frankenstein", other)]),
      );
      expect(titles.map((t) => sources(t).sort()), other).toEqual([["shelf-a", "shelf-b"]]);
      await server?.close();
      server = undefined;
    }
  });

  it("keeps Listings apart when their authors share only a surname, or a first name is just an initial", async () => {
    for (const [a, b] of [
      ["Mary Shelley", "Percy Bysshe Shelley"],
      ["Mary Wollstonecraft Shelley", "Mary Godwin Shelley"],
      ["Mary Shelley", "M. Shelley"],
      ["Mary Shelley", "Mary Smith"],
      ["Shelley", "Mary Shelley"],
    ] as const) {
      const titles = await searchAcross(
        "frankenstein",
        catalogue("shelf-a", [book("a-1", "Frankenstein", a)]),
        catalogue("shelf-b", [book("b-1", "Frankenstein", b)]),
      );
      expect(titles, `${a} / ${b}`).toHaveLength(2);
      await server?.close();
      server = undefined;
    }
  });

  it("keeps Listings apart when neither names an author, since they can't share one", async () => {
    const titles = await searchAcross(
      "poems",
      catalogue("shelf-a", [{ ...book("a-1", "Poems", "x"), authors: [] }]),
      catalogue("shelf-b", [{ ...book("b-1", "Poems", "x"), authors: [] }]),
    );
    expect(titles.map(sources)).toEqual(expect.arrayContaining([["shelf-a"], ["shelf-b"]]));
    expect(titles).toHaveLength(2);
  });

  it("joins a Listing to a Title only when it matches every Listing in it, not through a third", async () => {
    // b shares a title with a and an author with c; a and c share nothing.
    const titles = await searchAcross(
      "lantern",
      catalogue("shelf-a", [{ ...book("a-1", "Lantern", "Ana Ito"), alternateTitles: [] }]),
      catalogue("shelf-b", [{ ...book("b-1", "Lantern", "Ana Ito"), alternateTitles: ["Lantern Song"], authors: ["Ana Ito", "Ben Ode"] }]),
      catalogue("shelf-c", [{ ...book("c-1", "Lantern Song", "Ben Ode") }]),
    );
    expect(titles.map(sources)).toEqual([["shelf-a", "shelf-b"], ["shelf-c"]]);
  });

  it("keeps a light novel and its manga adaptation as separate Titles", async () => {
    const titles = await searchAcross(
      "yamazaki",
      catalogue("shelf-a", [{ ...book("a-1", "The Ancient Magus' Bride", "Kore Yamazaki"), mediaType: "Manga" }]),
      catalogue("shelf-b", [{ ...book("b-1", "The Ancient Magus' Bride", "Kore Yamazaki"), mediaType: "Light Novel" }]),
    );
    expect(titles.map((t) => [t.mediaType, sources(t)])).toEqual(
      expect.arrayContaining([
        ["Manga", ["shelf-a"]],
        ["Light Novel", ["shelf-b"]],
      ]),
    );
    expect(titles).toHaveLength(2);
  });
});

/** A Connector whose search answers only when the test says so. */
function heldBack(connector: Connector) {
  let release!: () => void;
  let fail!: (error: Error) => void;
  const gate = new Promise<void>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  gate.catch(() => {}); // A test may fail the gate before anyone searches.
  const held: Connector = {
    ...connector,
    async search(query, signal) {
      await gate;
      return connector.search(query, signal);
    },
  };
  return { connector: held, release, fail };
}

function sources(title: Title): string[] {
  return title.listings.map((l) => l.sourceId);
}

function catalogue(id: string, listings: StandInCatalogue["listings"]): StandInCatalogue {
  return {
    source: { id, name: id },
    mediaTypes: [...new Set(listings.map((l) => l.mediaType))],
    listings,
    releases: [],
    contents: {},
  };
}

function book(id: string, title: string, author: string): StandInCatalogue["listings"][number] {
  return {
    id,
    title,
    alternateTitles: [],
    mediaType: "Book",
    authors: [author],
    contentRating: "Safe",
    genres: [],
    status: "Completed",
  };
}
