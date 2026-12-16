// Sources write the same language many ways ("en", "en-US", "eng", "English"). The
// Chapter List matches them all against my languages, whichever Source a Release is from.
import { afterEach, describe, expect, it } from "vitest";
import { createStandInConnector, type Connector, type StandInCatalogue } from "../src/index";
import { findTitle } from "./support/titles";
import { startTestServer, type TestServer } from "./support/test-server";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

/** One Source with one edition of the book, its Release in `language` as the Source writes it. */
function edition(sourceId: string, language: string): Connector {
  const catalogue: StandInCatalogue = {
    source: { id: sourceId, name: `Source ${sourceId}` },
    mediaTypes: ["Book"],
    listings: [
      {
        id: "whale",
        title: "The Grey Whale",
        alternateTitles: [],
        mediaType: "Book",
        authors: ["Hannah Mell"],
        contentRating: "Safe",
        genres: [],
        status: "Completed",
      },
    ],
    releases: [{ id: `${sourceId}-1`, listingId: "whale", chapter: { number: 1 }, language, publishedAt: "1920-01-01T00:00:00.000Z" }],
    contents: {},
  };
  return createStandInConnector({ catalogue });
}

type Answer = { chapters: { chosen: { sourceId: string }; alternatives: { sourceId: string }[] }[] };
const editionsOf = (body: unknown) =>
  (body as Answer).chapters.flatMap((row) => [row.chosen, ...row.alternatives].map((r) => r.sourceId)).sort();

describe("Release languages", () => {
  it("shows every Source's Release when my language is English, however each Source writes it", async () => {
    server = await startTestServer({
      connectors: [edition("a", "en"), edition("b", "en-US"), edition("c", "eng"), edition("d", "English"), edition("e", "en_GB")],
    });
    const token = await server.logIn();
    const title = await findTitle(server, token, "The Grey Whale");
    const path = `/api/titles/${encodeURIComponent(title.id)}/chapters`;

    for (const query of ["?language=en", "", "?language=EN"]) {
      const answer = await (await server.fetch(path + query, { token })).json();
      expect(editionsOf(answer), query).toEqual(["a", "b", "c", "d", "e"]);
    }
    // A regional language asked for by name still keeps to that region.
    const british = await (await server.fetch(`${path}?language=en-GB`, { token })).json();
    expect(editionsOf(british)).toEqual(["e"]);
    // The languages to filter by are written one way.
    const all = (await (await server.fetch(path, { token })).json()) as { languages: string[] };
    expect(all.languages).toEqual(["en", "en-gb", "en-us"]);
  });

  it("matches my languages however they were saved", async () => {
    server = await startTestServer({ connectors: [edition("a", "en")] });
    const token = await server.logIn();
    const saved = await server.fetch("/api/preferences", { method: "PATCH", token, json: { languages: ["eng"] } });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { languages: string[] }).languages).toEqual(["en"]);
    const title = await findTitle(server, token, "The Grey Whale");
    const answer = await (await server.fetch(`/api/titles/${encodeURIComponent(title.id)}/chapters`, { token })).json();
    expect(editionsOf(answer)).toEqual(["a"]);
  });
});
