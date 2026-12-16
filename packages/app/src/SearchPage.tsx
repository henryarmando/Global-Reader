import {
  MEDIA_TYPES,
  type LatestChapter,
  type MediaType,
  type SearchProgress,
  type Source,
  type SourceSearchState,
  type Title,
} from "@global-reader/domain";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getLibrary, getPreferences, search, setPreferences, UnauthorizedError } from "./api";
import { languageName } from "./language-filter";
import { LibraryToggle } from "./library-controls";
import { followLink, titleHref } from "./router";

type State =
  | { kind: "idle" }
  | { kind: "searching"; progress?: SearchProgress }
  | { kind: "failed"; message: string };

const STATE_LABELS: Record<SourceSearchState, string> = {
  searching: "searching…",
  "still-searching": "still searching…",
  answered: "done",
  unavailable: "unavailable",
};

export function SearchPage({ onLocked }: { onLocked: () => void }) {
  const [text, setText] = useState("");
  const [mediaType, setMediaType] = useState<MediaType | "">("");
  const [showAdult, setShowAdult] = useState<boolean | undefined>(undefined);
  /** My languages, to name in a Title's "nothing readable" mark. */
  const [languages, setLanguages] = useState<string[]>([]);
  const [state, setState] = useState<State>({ kind: "idle" });
  const running = useRef<AbortController | null>(null);
  /** Ids of the Titles in my Library; undefined until known. */
  const [library, setLibrary] = useState<Set<Title["id"]> | undefined>(undefined);

  const handle = (e: unknown, message: string) => {
    if (e instanceof UnauthorizedError) return onLocked();
    if (e instanceof DOMException && e.name === "AbortError") return;
    setState({ kind: "failed", message });
  };

  useEffect(() => {
    getPreferences()
      .then((p) => {
        setShowAdult(p.showAdultContent);
        setLanguages(p.languages);
      })
      .catch((e: unknown) => {
        if (e instanceof UnauthorizedError) onLocked();
      });
    getLibrary()
      .then((items) => setLibrary(new Set(items.map((e) => e.titleId))))
      .catch((e: unknown) => {
        if (e instanceof UnauthorizedError) onLocked();
      });
    return () => running.current?.abort();
  }, [onLocked]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setState({ kind: "searching" });
    try {
      await search(
        text,
        mediaType ? [mediaType] : [],
        (progress) => {
          if (!controller.signal.aborted) setState({ kind: "searching", progress });
        },
        controller.signal,
      );
    } catch (e) {
      if (!controller.signal.aborted) handle(e, "Search failed. Check your connection and try again.");
    }
  }

  async function changeShowAdult(show: boolean) {
    setShowAdult(show);
    try {
      setShowAdult((await setPreferences({ showAdultContent: show })).showAdultContent);
    } catch (e) {
      setShowAdult(!show);
      handle(e, "Couldn't save that setting. Check your connection and try again.");
    }
  }

  const progress = state.kind === "searching" ? state.progress : undefined;
  const sourceNames = new Map(progress?.sources.map((s) => [s.source.id, s.source.name]));

  return (
    <section>
      <form role="search" className="search" onSubmit={submit}>
        <input
          type="search"
          aria-label="Search"
          placeholder="Search books, manga, novels…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <select aria-label="Media Type" value={mediaType} onChange={(e) => setMediaType(e.target.value as MediaType | "")}>
          <option value="">All types</option>
          {MEDIA_TYPES.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>
        <button type="submit">Search</button>
      </form>
      <label className="setting">
        <input
          type="checkbox"
          checked={showAdult ?? false}
          disabled={showAdult === undefined}
          onChange={(e) => changeShowAdult(e.target.checked)}
        />
        Show Suggestive, Erotica and Pornographic Titles
      </label>
      {state.kind === "searching" && !progress && <p className="status">Searching…</p>}
      {state.kind === "failed" && (
        <p role="alert" className="error">
          {state.message}
        </p>
      )}
      {progress && (
        <>
          <SourceStates sources={progress.sources} />
          {progress.titles.length === 0 ? (
            progress.done && <p className="status">Nothing found.</p>
          ) : (
            <ul className="title-cards" aria-label="Titles found">
              {progress.titles.map((title) => (
                <TitleCard
                  key={title.id}
                  title={title}
                  sourceNames={sourceNames}
                  languages={languages}
                  inLibrary={library?.has(title.id)}
                  onLibraryChange={(inLibrary) =>
                    setLibrary((ids) => {
                      const next = new Set(ids);
                      if (inLibrary) next.add(title.id);
                      else next.delete(title.id);
                      return next;
                    })
                  }
                  onFail={(e) => handle(e, "Couldn't change your Library. Check your connection and try again.")}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function SourceStates({ sources }: { sources: { source: Source; state: SourceSearchState }[] }) {
  if (sources.length === 0) return null;
  return (
    <ul role="status" className="source-states" aria-label="Sources">
      {sources.map(({ source, state }) => (
        <li key={source.id} className={`source-state source-state-${state}`}>
          {source.name}: {STATE_LABELS[state]}
        </li>
      ))}
    </ul>
  );
}

function TitleCard({
  title,
  sourceNames,
  languages,
  inLibrary,
  onLibraryChange,
  onFail,
}: {
  title: Title;
  sourceNames: Map<string, string>;
  languages: string[];
  inLibrary: boolean | undefined;
  onLibraryChange: (inLibrary: boolean) => void;
  onFail: (e: unknown) => void;
}) {
  return (
    <li className="title-card">
      {title.coverUrl ? (
        <img className="cover" src={title.coverUrl} alt={`Cover of ${title.title}`} loading="lazy" />
      ) : (
        <div className="cover cover-missing" aria-hidden="true" />
      )}
      <div className="title-card-text">
        <h2 className="title-name">
          <a href={titleHref(title.id)} onClick={followLink}>
            {title.title}
          </a>
        </h2>
        <p className="meta">
          <span className="media-type">{title.mediaType}</span>
          {title.authors.length > 0 && <span> · {title.authors.join(", ")}</span>}
          {title.status !== "Unknown" && <span className="publication-status"> · {title.status}</span>}
        </p>
        {title.latestChapter && (
          <p className="meta">
            Latest: {chapterLabel(title.latestChapter)} on {sourceNames.get(title.listings[0]!.sourceId) ?? title.listings[0]!.sourceId}
          </p>
        )}
        {title.readableInMyLanguages === false && (
          <p className="meta not-readable">{nothingReadable(languages)}</p>
        )}
        <p className="meta sources">
          {[...new Set(title.listings.map((l) => sourceNames.get(l.sourceId) ?? l.sourceId))].join(" · ")}
        </p>
        <LibraryToggle
          titleId={title.id}
          inLibrary={inLibrary}
          onChange={(item) => onLibraryChange(item !== null)}
          onFail={onFail}
        />
      </div>
    </li>
  );
}

/** The mark on a Title with nothing readable in my languages, worded as on its Chapter List. */
function nothingReadable(languages: string[]): string {
  const names = [...new Set(languages)].map(languageName).join(" or ");
  return names ? `No ${names} Chapters readable here` : "No Chapters readable here";
}

function chapterLabel(latest: LatestChapter): string {
  return latest.number === undefined ? "a new Chapter" : `Chapter ${latest.number}`;
}
