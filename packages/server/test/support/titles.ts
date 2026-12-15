// Finds Titles the way the app does: by searching through the server API.
// Title ids are the server's to hand out; tests never build them.
import type { Title } from "@global-reader/domain";
import { readSearch } from "./search-stream";
import type { TestServer } from "./test-server";

/** The Titles a finished search answers with. */
export async function searchTitles(server: TestServer, token: string, text: string): Promise<Title[]> {
  const res = await server.fetch(`/api/search?q=${encodeURIComponent(text)}`, { token });
  if (res.status !== 200) throw new Error(`search failed: ${res.status}`);
  return (await readSearch(res).final()).titles;
}

/** The one Title a search finds with this name; throws when there is not exactly one. */
export async function findTitle(server: TestServer, token: string, name: string): Promise<Title> {
  const found = (await searchTitles(server, token, name)).filter((t) => t.title === name);
  if (found.length !== 1) throw new Error(`expected one Title "${name}", found ${found.length}`);
  return found[0]!;
}

/** The API path of the one Title a search finds with this name. */
export async function titlePathOf(server: TestServer, token: string, name: string): Promise<string> {
  return `/api/titles/${encodeURIComponent((await findTitle(server, token, name)).id)}`;
}
