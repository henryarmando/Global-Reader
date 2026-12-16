// The app's only way to reach the server. Holds this device's token.
import {
  DEFAULT_PREFERENCES,
  type ChapterList,
  type ExternalLink,
  type LanguageChapters,
  type LibraryItem,
  type MediaType,
  type Preferences,
  type ReadingLocation,
  type ReadingPosition,
  type ReadingStatus,
  type Release,
  type ReleaseContent,
  type ScanlationGroup,
  type SearchProgress,
  type Source,
  type Title,
  type TitleDetails,
  type ReleaseRef,
} from "@global-reader/domain";

const TOKEN_KEY = "global-reader.device-token";

/** The server's answer for an External Release: it is read only on its official platform. */
export class ExternalReleaseError extends Error {
  constructor(readonly external: ExternalLink) {
    super(`This Chapter is read on ${external.platform}.`);
    this.name = "ExternalReleaseError";
  }
}

/** The Release's edition has no file that may be read here; another edition may have one. */
export class NoOpenFileError extends Error {
  constructor() {
    super("This edition has no open file to read.");
    this.name = "NoOpenFileError";
  }
}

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

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const token = storedToken();
  const res = await fetch(path, {
    ...init,
    headers: { ...init.headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 401) {
    forgetToken();
    throw new UnauthorizedError();
  }
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { external?: ExternalLink };
    if (body.external) throw new ExternalReleaseError(body.external);
  }
  if (res.status === 404) {
    const body = (await res.clone().json().catch(() => ({}))) as { noOpenFile?: boolean };
    if (body.noOpenFile) throw new NoOpenFileError();
  }
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  return res;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  return (await (await send(path, init)).json()) as T;
}

/**
 * Searches every Source, calling `onProgress` with each snapshot as Sources
 * answer. Resolves when the search is done; abort `signal` to stop early.
 */
export async function search(
  text: string,
  mediaTypes: MediaType[],
  onProgress: (progress: SearchProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const params = new URLSearchParams({ q: text });
  for (const type of mediaTypes) params.append("mediaType", type);
  const res = await send(`/api/search?${params}`, { signal });
  if (!res.body) throw new Error("The server sent no results.");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffered += value;
    const lines = buffered.split("\n");
    buffered = lines.pop()!;
    for (const line of lines) if (line.trim()) onProgress(JSON.parse(line) as SearchProgress);
  }
  if (buffered.trim()) onProgress(JSON.parse(buffered) as SearchProgress);
}

const PREFERENCES_KEY = "global-reader.preferences";

/** The preferences last heard from the server, kept so readers can open with no connection. */
function keepPreferences(preferences: Preferences): Preferences {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Storage unavailable: nothing kept.
  }
  return preferences;
}

function keptPreferences(): Preferences {
  try {
    const kept = localStorage.getItem(PREFERENCES_KEY);
    if (kept) return { ...DEFAULT_PREFERENCES, ...(JSON.parse(kept) as Partial<Preferences>) };
  } catch {
    // Storage unavailable or unreadable: use the defaults.
  }
  return DEFAULT_PREFERENCES;
}

/** True when a request failed because the server couldn't be reached (fetch rejects with a TypeError). */
export function isOffline(e: unknown): boolean {
  return e instanceof TypeError;
}

/** My preferences; with no connection, the ones last heard from the server. */
export async function getPreferences(): Promise<Preferences> {
  try {
    return keepPreferences(await call<Preferences>("/api/preferences"));
  } catch (e) {
    if (isOffline(e)) return keptPreferences();
    throw e;
  }
}

export async function setPreferences(changes: Partial<Preferences>): Promise<Preferences> {
  return keepPreferences(
    await call<Preferences>("/api/preferences", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(changes),
    }),
  );
}

function titlePath(titleId: Title["id"]): string {
  return `/api/titles/${encodeURIComponent(titleId)}`;
}

/**
 * The id each of these Title ids names now: itself, or the Title it has since joined (ADR 0005).
 * Ids the server never gave out are left out.
 */
export async function currentTitleIds(titleIds: Title["id"][]): Promise<Map<Title["id"], Title["id"]>> {
  if (titleIds.length === 0) return new Map();
  const params = new URLSearchParams(titleIds.map((id) => ["id", id]));
  const answer = await call<{ titleIds: Record<Title["id"], Title["id"] | null> }>(`/api/title-ids?${params}`);
  return new Map(Object.entries(answer.titleIds).flatMap(([id, now]) => (now ? [[id, now] as const] : [])));
}

/** The details last answered for each Title this session, so the reader can show them before asking again. */
const answeredTitles = new Map<Title["id"], TitleDetails>();

export async function getTitle(titleId: Title["id"]): Promise<TitleDetails> {
  const details = await call<TitleDetails>(titlePath(titleId));
  answeredTitles.set(titleId, details);
  return details;
}

/** A Title's details as last answered this session, if they were asked for. */
export function knownTitle(titleId: Title["id"]): TitleDetails | undefined {
  return answeredTitles.get(titleId);
}

export interface ChapterListQuery {
  /** Omitted means my languages. */
  languages?: string[];
  scanlationGroupId?: string;
  sort: "oldest" | "newest";
}

export interface ChapterListAnswer {
  chapters: ChapterList;
  sources: Source[];
  /** Sources of the Title that didn't answer just now; their Releases are missing. */
  unavailableSources: Source[];
  /** Every language and Scanlation Group the Title has Releases in. */
  languages: string[];
  scanlationGroups: ScanlationGroup[];
  /**
   * Chapters readable in each language, whatever the list is filtered by, with the
   * Official Platforms of each even while official links are hidden.
   */
  chaptersByLanguage: LanguageChapters[];
}

export function getChapterList(titleId: Title["id"], query: ChapterListQuery): Promise<ChapterListAnswer> {
  const params = new URLSearchParams();
  for (const language of query.languages ?? []) params.append("language", language);
  if (query.scanlationGroupId) params.set("scanlationGroup", query.scanlationGroupId);
  params.set("sort", query.sort);
  return call<ChapterListAnswer>(`${titlePath(titleId)}/chapters?${params}`);
}

/** Makes a Scanlation Group the Title's preferred group, as when I pick one of its Releases. */
export async function setPreferredGroup(titleId: Title["id"], scanlationGroupId: string): Promise<void> {
  await send(`${titlePath(titleId)}/preferred-group`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scanlationGroupId }),
  });
}

/** A Release's pages or text document, with file URLs to use exactly as given. */
export function getReleaseContent(sourceId: Release["sourceId"], releaseId: Release["id"]): Promise<ReleaseContent> {
  return call<ReleaseContent>(
    `/api/sources/${encodeURIComponent(sourceId)}/releases/${encodeURIComponent(releaseId)}/content`,
  );
}

/** Where I am in a Title, synced across my devices; null before I read it. */
export async function getReadingPosition(titleId: Title["id"]): Promise<ReadingPosition | null> {
  return (await getReadingStart(titleId)).position;
}

/**
 * Where I am in a Title, with its Media Type, which the server knows without asking a
 * Source: what the reader needs to turn pages the right way before the details answer.
 */
export function getReadingStart(titleId: Title["id"]): Promise<{ position: ReadingPosition | null; mediaType?: MediaType }> {
  return call(`${titlePath(titleId)}/reading-position`);
}

/** Saves where I am now. Answers with the position that stands: a newer one from another device wins. */
export async function saveReadingPosition(
  titleId: Title["id"],
  release: ReleaseRef,
  location: ReadingLocation,
): Promise<ReadingPosition> {
  const save: PositionSave = { sourceId: release.sourceId, releaseId: release.id, location, updatedAt: new Date().toISOString() };
  try {
    return await putReadingPosition(titleId, save);
  } catch (e) {
    // Reading a download with no connection: send it once I'm back online.
    if (isOffline(e)) keepPendingPosition(titleId, save);
    throw e;
  }
}

export interface PositionSave {
  sourceId: Release["sourceId"];
  releaseId: Release["id"];
  location: ReadingLocation;
  updatedAt: string;
}

async function putReadingPosition(titleId: Title["id"], save: PositionSave): Promise<ReadingPosition> {
  const answer = await call<{ position: ReadingPosition }>(`${titlePath(titleId)}/reading-position`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(save),
  });
  forgetPendingPosition(titleId, save);
  return answer.position;
}

const PENDING_POSITIONS_KEY = "global-reader.pending-positions";

function pendingPositions(): Record<Title["id"], PositionSave> {
  try {
    return JSON.parse(localStorage.getItem(PENDING_POSITIONS_KEY) ?? "{}") as Record<Title["id"], PositionSave>;
  } catch {
    return {};
  }
}

function writePendingPositions(pending: Record<Title["id"], PositionSave>): void {
  try {
    if (Object.keys(pending).length === 0) localStorage.removeItem(PENDING_POSITIONS_KEY);
    else localStorage.setItem(PENDING_POSITIONS_KEY, JSON.stringify(pending));
  } catch {
    // Storage unavailable: the position is lost, as it would be without this.
  }
}

function keepPendingPosition(titleId: Title["id"], save: PositionSave): void {
  const pending = pendingPositions();
  const kept = pending[titleId];
  if (!kept || kept.updatedAt <= save.updatedAt) writePendingPositions({ ...pending, [titleId]: save });
}

function forgetPendingPosition(titleId: Title["id"], sent: PositionSave): void {
  const pending = pendingPositions();
  if (pending[titleId] && pending[titleId].updatedAt <= sent.updatedAt) {
    delete pending[titleId];
    writePendingPositions(pending);
  }
}

/** The Reading Position saved on this device with no connection and not sent yet, if any. */
export function keptPosition(titleId: Title["id"]): PositionSave | undefined {
  return pendingPositions()[titleId];
}

/** Sends Reading Positions saved with no connection. The server keeps whichever is newest. */
export async function sendPendingPositions(): Promise<void> {
  for (const [titleId, save] of Object.entries(pendingPositions())) {
    try {
      await putReadingPosition(titleId, save);
    } catch (e) {
      if (isOffline(e)) return;
      // Refused (say, a Release that no longer exists): drop it rather than retry forever.
      forgetPendingPosition(titleId, save);
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void sendPendingPositions());
}

export interface LibraryFilter {
  mediaType?: MediaType;
  status?: ReadingStatus;
}

/** The Titles in my Library, newest first, optionally narrowed. */
export async function getLibrary(filter: LibraryFilter = {}): Promise<LibraryItem[]> {
  const params = new URLSearchParams();
  if (filter.mediaType) params.set("mediaType", filter.mediaType);
  if (filter.status) params.set("status", filter.status);
  return (await call<{ items: LibraryItem[] }>(`/api/library?${params}`)).items;
}

function libraryPath(titleId: Title["id"]): string {
  return `/api/library/${encodeURIComponent(titleId)}`;
}

/** The Title's Library item, or null when it isn't in my Library. */
export async function getLibraryItem(titleId: Title["id"]): Promise<LibraryItem | null> {
  return (await call<{ item: LibraryItem | null }>(libraryPath(titleId))).item;
}

/** Adds a Title to my Library (Plan to Read unless a status is given), or sets its Reading Status. */
export async function saveToLibrary(titleId: Title["id"], status?: ReadingStatus): Promise<LibraryItem> {
  const answer = await call<{ item: LibraryItem }>(libraryPath(titleId), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(status ? { status } : {}),
  });
  return answer.item;
}

export async function removeFromLibrary(titleId: Title["id"]): Promise<void> {
  await send(libraryPath(titleId), { method: "DELETE" });
}
