// The text reader: one Text Chapter shown in a sandboxed frame with scripts
// disabled, reflowed as pages or one scrolling column with my text settings.
// My Reading Position is a reflow-proof text locator, shown as a page number
// for the current layout and saved as I read.
import {
  DEFAULT_SWIFT_READING_SETTINGS,
  DEFAULT_TEXT_READER_SETTINGS,
  formatTextLocator,
  parseTextLocator,
  type ReadingPosition,
  type Release,
  type SwiftReadingSettings,
  type TextChapterContent,
  type TextLocator,
  type TextReaderSettings,
  type Title,
} from "@global-reader/domain";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { getPreferences, saveReadingPosition, setPreferences, UnauthorizedError } from "./api";
import { navigate, readerHref } from "./router";
import { hasText } from "./swift/next-chapter";
import { SwiftReading, type SwiftStop } from "./swift/SwiftReading";
import { openTextDocument, UnreadableTextError, type TextDocument } from "./text/text-document";
import { FRAME_SKELETON, TextView, THEME_PAPER, type TextWhere } from "./text/text-view";
import { TextSettingsPanel } from "./TextSettingsPanel";

/** How long scrolling must pause before the new spot is saved. */
const SCROLL_SAVE_DELAY_MS = 400;

type State =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; text: TextDocument; settings: TextReaderSettings; swiftReading: SwiftReadingSettings };

async function load(
  content: TextChapterContent,
): Promise<{ text: TextDocument; settings: TextReaderSettings; swiftReading: SwiftReadingSettings } | string> {
  if (content.format === "pdf") return "PDF Chapters can't be shown yet.";
  const [file, preferences] = await Promise.all([fetch(content.url), getPreferences()]);
  if (!file.ok) {
    const reason = ((await file.json().catch(() => ({}))) as { error?: string }).error;
    return reason ?? "This Chapter's text couldn't be downloaded.";
  }
  try {
    const text = openTextDocument(new Uint8Array(await file.arrayBuffer()), content.format);
    return {
      text,
      settings: preferences.textReader ?? DEFAULT_TEXT_READER_SETTINGS,
      swiftReading: preferences.swiftReading ?? DEFAULT_SWIFT_READING_SETTINGS,
    };
  } catch (e) {
    if (e instanceof UnreadableTextError) return e.message;
    throw e;
  }
}

/** Where to open: my Reading Position when it is in this Release, else the start. */
function startingLocator(position: ReadingPosition | null, release: Pick<Release, "sourceId" | "id">): TextLocator {
  const start = { section: 0, offset: 0 };
  if (!position || position.location.kind !== "text") return start;
  if (position.sourceId !== release.sourceId || position.releaseId !== release.id) return start;
  return parseTextLocator(position.location.locator) ?? start;
}

export function TextReader({
  titleId,
  release,
  content,
  position,
  chapterName,
  header,
  chapterEnd,
  onLocked,
}: {
  titleId: Title["id"];
  release: Pick<Release, "sourceId" | "id">;
  content: TextChapterContent;
  position: ReadingPosition | null;
  /** The Chapter's name, such as "Chapter 1: Spring Tides". */
  chapterName: string;
  /** The Chapter's name and credit. */
  header: ReactNode;
  /** What to offer once I reach the end: the next Chapter. */
  chapterEnd: ReactNode;
  onLocked: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    let opened: TextDocument | undefined;
    load(content).then(
      (value) => {
        if (typeof value !== "string") opened = value.text;
        if (!live) return opened?.dispose();
        setState(typeof value === "string" ? { kind: "failed", message: value } : { kind: "ready", ...value });
      },
      (e) => {
        if (e instanceof UnauthorizedError) onLocked();
        if (live) setState({ kind: "failed", message: "This Chapter's text couldn't be loaded." });
      },
    );
    return () => {
      live = false;
      opened?.dispose();
    };
  }, []);

  return (
    <section className="text-reader" aria-label="Reader">
      <header className="reader-header">{header}</header>
      {state.kind === "loading" && <p className="status">Loading…</p>}
      {state.kind === "failed" && (
        <p role="alert" className="error">
          {state.message}
        </p>
      )}
      {state.kind === "ready" && (
        <TextPages
          titleId={titleId}
          release={release}
          text={state.text}
          initialSettings={state.settings}
          swiftReading={state.swiftReading}
          chapterName={chapterName}
          start={startingLocator(position, release)}
          chapterEnd={chapterEnd}
          onLocked={onLocked}
        />
      )}
    </section>
  );
}

function TextPages({
  titleId,
  release,
  text,
  initialSettings,
  swiftReading,
  chapterName,
  start,
  chapterEnd,
  onLocked,
}: {
  titleId: Title["id"];
  release: Pick<Release, "sourceId" | "id">;
  text: TextDocument;
  initialSettings: TextReaderSettings;
  swiftReading: SwiftReadingSettings;
  chapterName: string;
  start: TextLocator;
  chapterEnd: ReactNode;
  onLocked: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const view = useRef<TextView | undefined>(undefined);
  const [settings, setSettings] = useState(initialSettings);
  const [where, setWhere] = useState<TextWhere | undefined>(undefined);
  const [showSettings, setShowSettings] = useState(false);
  /** Swift Reading, when it is on: where it starts. */
  const [swift, setSwift] = useState<{ start: TextLocator } | undefined>(undefined);
  const swiftOn = useRef(false);
  swiftOn.current = swift !== undefined;
  const [swiftSettings, setSwiftSettings] = useState(swiftReading);

  const save = useCallback(() => {
    const v = view.current;
    if (!v) return;
    const { atEnd } = v.where();
    saveReadingPosition(titleId, release, { kind: "text", locator: formatTextLocator(v.anchor), atEnd }).catch((e) => {
      if (e instanceof UnauthorizedError) onLocked();
    });
  }, [titleId, release, onLocked]);

  const refresh = useCallback(() => {
    if (view.current) setWhere(view.current.where());
  }, []);

  const turn = useCallback(
    (by: number) => {
      const v = view.current;
      if (!v || v.settings.mode !== "paged") return;
      const before = v.where().page;
      v.turn(by);
      if (v.where().page !== before) {
        refresh();
        save();
      }
    },
    [refresh, save],
  );

  // Sets up the view once the frame's empty document is there.
  const onFrameLoad = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc || view.current) return;
    const v = new TextView(doc, text, initialSettings, start);
    view.current = v;
    refresh();
    save();

    const relayout = () => {
      v.relayout();
      refresh();
    };
    doc.fonts.ready.then(relayout, () => {});
    doc.addEventListener("load", relayout, true); // pictures arriving
    let scrollTimer: ReturnType<typeof setTimeout> | undefined;
    doc.addEventListener("scroll", () => {
      if (!v.scrolled()) return;
      refresh();
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(save, SCROLL_SAVE_DELAY_MS);
    });
    doc.addEventListener("keydown", (event) => onKey(event));
    doc.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target.closest("[data-target]") : null;
      if (target) {
        const id = target.getAttribute("data-target")!;
        const element = doc.getElementById(id);
        if (element) {
          v.goToElement(element);
          refresh();
          save();
        }
        return;
      }
      // Tapping the outer thirds of a page turns it.
      if (v.settings.mode !== "paged" || doc.getSelection()?.toString()) return;
      const width = doc.documentElement.clientWidth;
      if (event.clientX < width / 3) turnRef.current(-1);
      else if (event.clientX > (width * 2) / 3) turnRef.current(1);
    });
  }, []);

  const turnRef = useRef(turn);
  turnRef.current = turn;

  const onKey = (event: KeyboardEvent) => {
    if (swiftOn.current) return; // Swift Reading has the keys.
    if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea")) return;
    if (event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") turnRef.current(1);
    else if (event.key === "ArrowLeft" || event.key === "PageUp") turnRef.current(-1);
    else return;
    if (view.current?.settings.mode === "paged") event.preventDefault();
  };

  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A resized window reflows the text; the view brings my spot back.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      view.current?.relayout();
      refresh();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const changeSettings = (next: TextReaderSettings) => {
    setSettings(next);
    view.current?.setSettings(next);
    refresh();
    setPreferences({ textReader: next }).catch((e) => {
      if (e instanceof UnauthorizedError) onLocked();
    });
  };

  const startSwift = () => {
    const v = view.current;
    if (v) setSwift({ start: v.anchor });
  };

  // Stopping Swift Reading moves my Reading Position to the word it stopped on.
  const stopSwift = (stop: SwiftStop) => {
    setSwift(undefined);
    const v = view.current;
    if (stop.release.sourceId === release.sourceId && stop.release.id === release.id) {
      if (!v) return;
      v.goTo(stop.locator);
      refresh();
      save();
      return;
    }
    // It went on into a later Chapter: open that one there.
    saveReadingPosition(titleId, stop.release, { kind: "text", locator: formatTextLocator(stop.locator), atEnd: stop.atEnd }).then(
      () => navigate(readerHref(titleId, stop.release)),
      (e) => {
        if (e instanceof UnauthorizedError) onLocked();
      },
    );
  };

  const paged = settings.mode === "paged";
  return (
    <>
      <div className="text-reader-tools">
        <button
          type="button"
          aria-expanded={showSettings}
          aria-controls="text-settings"
          onClick={() => setShowSettings((shown) => !shown)}
        >
          Text settings
        </button>
        {hasText(text) && (
          <button type="button" onClick={startSwift}>
            Swift Reading
          </button>
        )}
      </div>
      {showSettings && <TextSettingsPanel id="text-settings" settings={settings} onChange={changeSettings} />}
      <div className={`text-view ${settings.mode}${swift ? " behind-swift" : ""}`} style={{ background: THEME_PAPER(settings.theme) }}>
        <iframe
          ref={frame}
          title="Chapter text"
          sandbox="allow-same-origin"
          srcDoc={FRAME_SKELETON}
          onLoad={onFrameLoad}
        />
      </div>
      <nav className="reader-controls" aria-label="Pages">
        {paged && (
          <button type="button" onClick={() => turn(-1)} disabled={!where || where.page === 1}>
            Previous page
          </button>
        )}
        <span role="status" aria-label="Where I am" className="status">
          {where ? `Page ${where.page} of ${where.pageCount}` : ""}
        </span>
        {paged && (
          <button type="button" onClick={() => turn(1)} disabled={!where || where.atEnd}>
            Next page
          </button>
        )}
      </nav>
      {where?.atEnd && <p className="chapter-end">{chapterEnd}</p>}
      {swift && (
        <SwiftReading
          titleId={titleId}
          first={{ release, name: chapterName, text }}
          start={swift.start}
          initialSettings={swiftSettings}
          onStop={stopSwift}
          onSettingsChange={setSwiftSettings}
          onLocked={onLocked}
        />
      )}
    </>
  );
}
