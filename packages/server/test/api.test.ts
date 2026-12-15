// Test point 1: the server API, started with stand-in Connectors.
import { afterEach, describe, expect, it } from "vitest";
import type { Listing } from "@global-reader/domain";
import { createStandInConnector, type StandInCatalogue } from "../src/connectors/stand-in";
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
  it("returns matching Listings from every registered Connector", async () => {
    server = await startTestServer({
      connectors: [
        createStandInConnector({ catalogue: catalogue("shelf-a", [book("a-1", "Moby-Dick", "Herman Melville")]) }),
        createStandInConnector({
          catalogue: catalogue("shelf-b", [
            book("b-1", "Moby Dick; or, The Whale", "Herman Melville"),
            book("b-2", "Persuasion", "Jane Austen"),
          ]),
        }),
      ],
    });
    const token = await server.logIn();

    const res = await server.fetch("/api/search?q=moby%20dick", { token });

    expect(res.status).toBe(200);
    const { listings } = (await res.json()) as { listings: Listing[] };
    expect(listings.map((l) => [l.sourceId, l.id, l.title, l.mediaType, l.authors])).toEqual(
      expect.arrayContaining([
        ["shelf-a", "a-1", "Moby-Dick", "Book", ["Herman Melville"]],
        ["shelf-b", "b-1", "Moby Dick; or, The Whale", "Book", ["Herman Melville"]],
      ]),
    );
    expect(listings).toHaveLength(2);
  });

  it("gives each Listing a cover", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const res = await server.fetch("/api/search?q=pride", { token });
    const { listings } = (await res.json()) as { listings: Listing[] };
    expect(listings).toHaveLength(1);
    expect(listings[0]!.coverUrl).toMatch(/^data:image\/svg\+xml,/);
  });

  it("narrows results to the requested Media Type", async () => {
    server = await startTestServer();
    const token = await server.logIn();
    const res = await server.fetch("/api/search?q=magus&mediaType=Light%20Novel", { token });
    const { listings } = (await res.json()) as { listings: Listing[] };
    expect(listings.map((l) => l.title)).toEqual(["The Ancient Magus' Bride: The Silver Yarn"]);
  });
});

function catalogue(id: string, listings: StandInCatalogue["listings"]): StandInCatalogue {
  return {
    source: { id, name: id },
    mediaTypes: ["Book"],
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
