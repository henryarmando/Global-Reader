// The app's only way to reach the server. Holds this device's token.
import type { ChapterList, Listing, MediaType, ScanlationGroup, Source, TitleDetails } from "@global-reader/domain";

const TOKEN_KEY = "global-reader.device-token";

export class UnauthorizedError extends Error {
  constructor() {
    super("This device needs to be unlocked with the passphrase.");
    this.name = "UnauthorizedError";
  }
}

export function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function forgetToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage unavailable: nothing to forget.
  }
}

/** Exchanges the passphrase for a device token and remembers it. */
export async function unlock(passphrase: string): Promise<string> {
  const res = await fetch("/api/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passphrase }),
  });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  const { token } = (await res.json()) as { token: string };
  localStorage.setItem(TOKEN_KEY, token);
  return token;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = storedToken();
  const res = await fetch(path, {
    ...init,
    headers: { ...init.headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 401) {
    forgetToken();
    throw new UnauthorizedError();
  }
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function search(text: string, mediaTypes: MediaType[] = []): Promise<Listing[]> {
  const params = new URLSearchParams({ q: text });
  for (const type of mediaTypes) params.append("mediaType", type);
  const { listings } = await call<{ listings: Listing[] }>(`/api/search?${params}`);
  return listings;
}

/** A Title is addressed by its Listings, each as "<sourceId>:<listingId>". */
export type ListingRef = `${string}:${string}`;

export function listingRef(listing: Pick<Listing, "sourceId" | "id">): ListingRef {
  return `${listing.sourceId}:${listing.id}`;
}

function listingParams(listings: ListingRef[]): URLSearchParams {
  const params = new URLSearchParams();
  for (const ref of listings) params.append("listing", ref);
  return params;
}

export function getTitle(listings: ListingRef[]): Promise<TitleDetails> {
  return call<TitleDetails>(`/api/title?${listingParams(listings)}`);
}

export interface ChapterListQuery {
  /** Omitted means my languages. */
  languages?: string[];
  scanlationGroupId?: string;
  sort: "oldest" | "newest";
}

export interface ChapterListAnswer {
  entries: ChapterList;
  sources: Source[];
  /** Every language and Scanlation Group the Title has Releases in. */
  languages: string[];
  scanlationGroups: ScanlationGroup[];
}

export function getChapterList(listings: ListingRef[], query: ChapterListQuery): Promise<ChapterListAnswer> {
  const params = listingParams(listings);
  for (const language of query.languages ?? []) params.append("language", language);
  if (query.scanlationGroupId) params.set("scanlationGroup", query.scanlationGroupId);
  params.set("sort", query.sort);
  return call<ChapterListAnswer>(`/api/title/chapters?${params}`);
}

export async function setPreferredGroup(listings: ListingRef[], scanlationGroupId: string): Promise<void> {
  await call<unknown>(`/api/title/preferred-group?${listingParams(listings)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scanlationGroupId }),
  });
}

export interface Preferences {
  languages: string[];
}

export function getPreferences(): Promise<Preferences> {
  return call<Preferences>("/api/preferences");
}

export function updatePreferences(changes: Partial<Preferences>): Promise<Preferences> {
  return call<Preferences>("/api/preferences", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
}
