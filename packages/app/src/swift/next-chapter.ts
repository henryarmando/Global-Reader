// Where Swift Reading goes when a Chapter ends: the next row of the Chapter
// List, in the Release that row shows, when it is a Text Chapter with text.
import type { ChapterListRow, Release, Title } from "@global-reader/domain";
import { getChapterList, getReleaseContent } from "../api";
import { openTextDocument, UnreadableTextError, type TextDocument } from "../text/text-document";
import { chapterName } from "../TitlePage";

/** One Chapter as Swift Reading reads it. */
export interface SwiftChapter {
  release: Pick<Release, "sourceId" | "id">;
  /** The Chapter's name, such as "Chapter 2: Fog". */
  name: string;
  text: TextDocument;
}

/** True when a Text Chapter has words to read: never offer Swift Reading on one without (a PDF of scanned pages). */
export function hasText(text: TextDocument): boolean {
  return text.sections.some((s) => s.text.trim() !== "");
}

const sameRelease = (a: Pick<Release, "sourceId" | "id">, b: Pick<Release, "sourceId" | "id">) =>
  a.sourceId === b.sourceId && a.id === b.id;

/** The Chapter after a Release's, opened for Swift Reading; null when there is none or it has no text. The caller disposes it. */
export async function loadChapterAfter(
  titleId: Title["id"],
  release: Pick<Release, "sourceId" | "id">,
): Promise<SwiftChapter | null> {
  const list = await getChapterList(titleId, { sort: "oldest" });
  const rows = list.entries.filter((e): e is ChapterListRow => e.kind === "chapter");
  const at = rows.findIndex((r) => [r.chosen, ...r.alternatives].some((x) => sameRelease(x, release)));
  const next = at >= 0 ? rows[at + 1] : undefined;
  if (!next) return null;
  const content = await getReleaseContent(next.chosen.sourceId, next.chosen.id);
  if (content.kind !== "text") return null;
  const file = await fetch(content.url);
  if (!file.ok) return null;
  let text: TextDocument;
  try {
    text = openTextDocument(new Uint8Array(await file.arrayBuffer()), content.format);
  } catch (e) {
    if (e instanceof UnreadableTextError) return null;
    throw e;
  }
  if (!hasText(text)) {
    text.dispose();
    return null;
  }
  return { release: next.chosen, name: chapterName(next), text };
}
