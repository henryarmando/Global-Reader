// Loads a Title's Chapter List for the Title page, whichever way the page shows it.
import type { ChapterListRow, ScanlationGroup, Title, TitleDetails } from "@global-reader/domain";
import { useEffect, useRef, useState } from "react";
import { getChapterList, type ChapterListAnswer } from "./api";
import type { TitleSnapshot } from "./downloads/downloads";

export type Load<T> = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; value: T };

export type ChapterSort = "oldest" | "newest";

export interface LoadedChapterList {
  list: Load<ChapterListAnswer>;
  /** The last list that loaded stays up while a change of filters fails to load. */
  refreshFailed: boolean;
  /**
   * Every language and group any answer offered. An answer missing a Source
   * offers fewer; the filters keep them all, so a choice is never dropped.
   */
  offered: { languages: string[]; groups: ScanlationGroup[] };
  /** Asks again, e.g. after the preferred group changed. */
  reload: () => void;
}

export function useChapterList(
  titleId: Title["id"],
  {
    languages,
    groupId,
    sort,
    showOfficialLinks,
    first,
  }: {
    languages: string[];
    groupId: string;
    sort: ChapterSort;
    /** Asks again when this changes: the server leaves External Releases out while it is off. */
    showOfficialLinks?: boolean;
    /**
     * The Chapter List as first shown (my languages, all groups, oldest first), already asked
     * for while the Title's details load, so the page doesn't ask for one after the other.
     */
    first?: Promise<ChapterListAnswer>;
  },
  onFail: (e: unknown) => void,
): LoadedChapterList {
  const [list, setList] = useState<Load<ChapterListAnswer>>({ kind: "loading" });
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [offered, setOffered] = useState<LoadedChapterList["offered"]>({ languages: [], groups: [] });
  const [reloads, setReloads] = useState(0);
  const firstAsked = useRef({ answer: first, languages, showOfficialLinks });

  useEffect(() => {
    let live = true;
    const asked = firstAsked.current;
    const isFirst =
      reloads === 0 && groupId === "" && sort === "oldest" && languages === asked.languages && showOfficialLinks === asked.showOfficialLinks;
    // Once the filters change, the first answer is out of date for good.
    if (!isFirst) asked.answer = undefined;
    const answer = (isFirst && asked.answer) || getChapterList(titleId, { languages, scanlationGroupId: groupId || undefined, sort });
    answer.then(
      (value) => {
        if (!live) return;
        setList({ kind: "ready", value });
        setRefreshFailed(false);
        setOffered((before) => ({
          languages: [...new Set([...before.languages, ...value.languages])],
          groups: [...new Map([...before.groups, ...value.scanlationGroups].map((g) => [g.id, g])).values()].sort((a, b) =>
            a.name.localeCompare(b.name),
          ),
        }));
      },
      (e) => {
        onFail(e);
        if (!live) return;
        setList((before) => (before.kind === "ready" ? before : { kind: "failed", message: "The Chapter List couldn't be loaded." }));
        setRefreshFailed(true);
      },
    );
    return () => {
      live = false;
    };
    // onFail is left out on purpose: a new callback is no reason to ask again.
  }, [titleId, languages, groupId, sort, showOfficialLinks, reloads]);

  return { list, refreshFailed, offered, reload: () => setReloads((n) => n + 1) };
}

/** What downloads need to know about the Chapter List as shown, in reading order. */
export function downloadSnapshot(titleId: Title["id"], title: TitleDetails, answer: ChapterListAnswer, sort: ChapterSort): TitleSnapshot {
  const rows = answer.chapters.filter((e): e is ChapterListRow => e.kind === "chapter");
  return { titleId, title, rows: sort === "newest" ? rows.reverse() : rows, sources: answer.sources };
}
