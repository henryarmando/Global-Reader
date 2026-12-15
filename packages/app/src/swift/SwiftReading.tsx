// Swift Reading: flashes a Text Chapter one word or one whole sentence at a
// time, at my pace, in a zoomed panel over the blurred reader. Silent: it
// shows text and nothing else (no audio, and its text is not a live region).
// It starts at my Reading Position, carries on into the next Chapter, and
// hands back where I stopped so the reader can pick up there.
import {
  formatTextLocator,
  SWIFT_READING_MODES,
  SWIFT_READING_PACE,
  type SwiftReadingMode,
  type SwiftReadingSettings,
  type TextLocator,
  type Title,
  type ReleaseRef,
} from "@global-reader/domain";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isOffline, saveReadingPosition, setPreferences, UnauthorizedError } from "../api";
import { navigate, readerHref } from "../router";
import type { TextDocument } from "../text/text-document";
import { loadChapterAfter, type SwiftChapter } from "./next-chapter";
import { SwiftPlayer, type SwiftPlayerState } from "./swift-player";
import { focusLetter, readSwiftText, wordAt, type SwiftText } from "./swift-text";

/** Where Swift Reading stopped. */
export interface SwiftStop {
  release: ReleaseRef;
  locator: TextLocator;
  /** True when it read to the end of the Chapter (and there was no next one to go on to). */
  atEnd: boolean;
}

const MODE_NAMES: Record<SwiftReadingMode, string> = { word: "Word", sentence: "Sentence" };

/** Opens the reader where Swift Reading stopped in a later Chapter than the one I started in. */
export function openWhereStopped(titleId: Title["id"], stop: SwiftStop, onLocked: () => void): void {
  const location = { kind: "text" as const, locator: formatTextLocator(stop.locator), atEnd: stop.atEnd };
  saveReadingPosition(titleId, stop.release, location).then(
    () => navigate(readerHref(titleId, stop.release)),
    (e) => {
      if (e instanceof UnauthorizedError) onLocked();
      // With no connection the position is kept to send later, and the reader opens there from it.
      else if (isOffline(e)) navigate(readerHref(titleId, stop.release));
    },
  );
}

/** The spot just after a Chapter's last character. */
function endOf(text: TextDocument): TextLocator {
  const section = Math.max(0, text.sections.length - 1);
  return { section, offset: text.sections[section]?.text.length ?? 0 };
}

export function SwiftReading({
  titleId,
  first,
  start,
  initialSettings,
  onStop,
  onSettingsChange,
  onLocked,
}: {
  titleId: Title["id"];
  /** The Chapter open in the reader; the reader owns its document. */
  first: SwiftChapter;
  /** My Reading Position in it. */
  start: TextLocator;
  initialSettings: SwiftReadingSettings;
  onStop: (stop: SwiftStop) => void;
  /** My new pace or mode, already saved to my preferences. */
  onSettingsChange: (settings: SwiftReadingSettings) => void;
  onLocked: () => void;
}) {
  /** The Chapter being read and the player's state, as last shown. */
  const [shown, setShown] = useState<{ chapter: SwiftChapter; text: SwiftText; state: SwiftPlayerState } | undefined>();
  const [settings, setSettings] = useState(initialSettings);
  /** Opening the next Chapter, or there is none ("finished"). */
  const [ending, setEnding] = useState<"loading" | "finished" | undefined>(undefined);
  const player = useRef<SwiftPlayer | undefined>(undefined);
  const current = useRef<{ chapter: SwiftChapter; text: SwiftText } | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const locked = useRef(onLocked);
  locked.current = onLocked;
  const failed = (e: unknown) => {
    if (e instanceof UnauthorizedError) locked.current();
  };

  // A layout effect, so the panel's first paint already shows the word I'm at:
  // state set here renders before the browser paints, or runs anything else.
  useLayoutEffect(() => {
    let live = true;
    let loading = false;
    /** Chapters opened here are disposed of here; the first belongs to the reader. */
    const opened: SwiftChapter[] = [];
    current.current = { chapter: first, text: readSwiftText(first.text.sections) };
    const show = () => setShown({ ...current.current!, state: p.state });

    const chapterEnded = () => {
      if (loading) return;
      loading = true;
      setEnding("loading");
      const { chapter } = current.current!;
      // The Chapter is read to its end: that marks it read.
      saveReadingPosition(titleId, chapter.release, {
        kind: "text",
        locator: formatTextLocator(endOf(chapter.text)),
        atEnd: true,
      }).catch(failed);
      loadChapterAfter(titleId, chapter.release).then(
        (next) => {
          if (!live) return next?.text.dispose();
          loading = false;
          if (!next) {
            setEnding("finished");
            p.setPlaying(false);
            return;
          }
          opened.push(next);
          current.current = { chapter: next, text: readSwiftText(next.text.sections) };
          setEnding(undefined);
          p.setText(current.current.text, 0);
        },
        (e) => {
          failed(e);
          if (!live) return;
          loading = false;
          setEnding("finished");
          p.setPlaying(false);
        },
      );
    };

    const text = current.current.text;
    const p = new SwiftPlayer({ text, index: wordAt(text, start), settings: initialSettings, onChange: show, onChapterEnd: chapterEnded });
    player.current = p;
    show();
    panel.current?.focus();
    return () => {
      live = false;
      p.dispose();
      opened.forEach((c) => c.text.dispose());
    };
  }, []);

  const toggle = () => {
    const p = player.current;
    if (p && ending !== "finished") p.setPlaying(!p.state.playing);
  };

  const back = () => {
    if (ending === "loading") return;
    player.current?.back();
    if (ending === "finished") setEnding(undefined);
  };

  const skip = () => {
    if (!ending) player.current?.skip();
  };

  const stop = () => {
    const p = player.current;
    const at = current.current;
    if (!p || !at) return;
    const word = at.text.words[p.state.index];
    onStop({ release: at.chapter.release, locator: word ? word.at : endOf(at.chapter.text), atEnd: !word });
  };

  const change = (next: SwiftReadingSettings) => {
    setSettings(next);
    player.current?.setSettings(next);
    onSettingsChange(next);
    setPreferences({ swiftReading: next }).catch(failed);
  };

  const keys = useRef({ back, skip, stop, toggle });
  keys.current = { back, skip, stop, toggle };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const control = event.target instanceof HTMLElement && event.target.closest("input, select, textarea, button");
      if (event.key === "Escape") keys.current.stop();
      else if (control) return;
      else if (event.key === " ") keys.current.toggle();
      else if (event.key === "ArrowLeft") keys.current.back();
      else if (event.key === "ArrowRight") keys.current.skip();
      else return;
      event.preventDefault();
    };
    // Captured before the reader behind sees the key; the dialog keeps its keys from the reader too.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const playing = shown?.state.playing ?? true;
  const shownWords = shown ? shown.text.words.slice(shown.state.index, shown.state.to).map((w) => w.text) : [];

  return (
    <div
      className="swift-reading"
      role="dialog"
      aria-modal="true"
      aria-label="Swift Reading"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="swift-panel" ref={panel} tabIndex={-1}>
        <p className="swift-chapter">{shown?.chapter.name ?? first.name}</p>
        <div role="marquee" aria-label="Now showing" className={`swift-shown ${settings.mode}`}>
          {settings.mode === "word" && shownWords[0] !== undefined ? (
            <FocusedWord word={shownWords[0]} />
          ) : (
            <span>{shownWords.join(" ")}</span>
          )}
        </div>
        <p className="swift-note">
          {ending === "finished" ? "There is no next Chapter to read on into." : ending === "loading" ? "Opening the next Chapter…" : ""}
        </p>
        <div className="swift-controls">
          <button type="button" onClick={back}>
            Back a sentence
          </button>
          <button type="button" onClick={toggle} disabled={ending === "finished"}>
            {playing ? "Pause" : "Resume"}
          </button>
          <button type="button" onClick={skip} disabled={!!ending}>
            Skip ahead
          </button>
          <button type="button" onClick={stop}>
            Stop
          </button>
        </div>
        <div className="swift-settings">
          <fieldset>
            <legend>Show</legend>
            {SWIFT_READING_MODES.map((mode) => (
              <label key={mode}>
                <input
                  type="radio"
                  name="swift-mode"
                  checked={settings.mode === mode}
                  onChange={() => change({ ...settings, mode })}
                />
                {MODE_NAMES[mode]}
              </label>
            ))}
          </fieldset>
          <label className="swift-pace">
            Pace
            <input
              type="range"
              min={SWIFT_READING_PACE.min}
              max={SWIFT_READING_PACE.max}
              step={SWIFT_READING_PACE.step}
              value={settings.wordsPerMinute}
              onChange={(e) => change({ ...settings, wordsPerMinute: Number(e.target.value) })}
            />
            <output>{settings.wordsPerMinute} words per minute</output>
          </label>
        </div>
      </div>
    </div>
  );
}

/** A word laid out so its focus letter sits at the same spot every time. */
function FocusedWord({ word }: { word: string }) {
  const at = focusLetter(word);
  return (
    <span className="swift-word">
      <span className="before">{word.slice(0, at)}</span>
      <mark>{word.charAt(at)}</mark>
      <span className="after">{word.slice(at + 1)}</span>
    </span>
  );
}
