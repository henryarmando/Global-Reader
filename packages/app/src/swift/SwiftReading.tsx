// Swift Reading: flashes a Text Chapter one word or one whole sentence at a
// time, at my pace, in a zoomed panel over the blurred reader. Silent: it
// shows text and nothing else (no audio, and its text is not a live region).
// It starts at my Reading Position, carries on into the next Chapter, and
// hands back where I stopped so the reader can pick up there.
import {
  formatTextLocator,
  SWIFT_READING_MODES,
  SWIFT_READING_PACE,
  type Release,
  type SwiftReadingMode,
  type SwiftReadingSettings,
  type TextLocator,
  type Title,
} from "@global-reader/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { saveReadingPosition, setPreferences, UnauthorizedError } from "../api";
import type { TextDocument } from "../text/text-document";
import { loadChapterAfter, type SwiftChapter } from "./next-chapter";
import { focusLetter, readSwiftText, showFor, wordAt, type SwiftText } from "./swift-text";

/** Where Swift Reading stopped. */
export interface SwiftStop {
  release: Pick<Release, "sourceId" | "id">;
  locator: TextLocator;
  /** True when it read to the end of the Chapter (and there was no next one to go on to). */
  atEnd: boolean;
}

const MODE_NAMES: Record<SwiftReadingMode, string> = { word: "Word", sentence: "Sentence" };

/** The spot just after a Chapter's last character. */
function endOf(text: TextDocument): TextLocator {
  const section = Math.max(0, text.sections.length - 1);
  return { section, offset: text.sections[section]?.text.length ?? 0 };
}

/** The words shown together starting at a word: just it, or the rest of its sentence. */
function unitAt(text: SwiftText, index: number, mode: SwiftReadingMode): { from: number; to: number } {
  if (mode === "word") return { from: index, to: index + 1 };
  const next = text.sentenceStarts[text.words[index]!.sentence + 1];
  return { from: index, to: next ?? text.words.length };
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
  const [chapter, setChapter] = useState(first);
  const words = useMemo(() => readSwiftText(chapter.text.sections), [chapter]);
  const [index, setIndex] = useState(() => wordAt(words, start));
  const [playing, setPlaying] = useState(true);
  const [settings, setSettings] = useState(initialSettings);
  /** Fetching the next Chapter, or there is none ("finished"). */
  const [ending, setEnding] = useState<"loading" | "finished" | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);

  const failed = useCallback(
    (e: unknown) => {
      if (e instanceof UnauthorizedError) onLocked();
    },
    [onLocked],
  );

  // Chapters opened here are disposed of here; the first belongs to the reader.
  const opened = useRef<SwiftChapter[]>([]);
  useEffect(() => () => opened.current.forEach((c) => c.text.dispose()), []);

  useEffect(() => panel.current?.focus(), []);

  const chapterEnded = useCallback(() => {
    if (ending) return;
    setEnding("loading");
    setIndex(words.words.length);
    // The Chapter is read to its end: that marks it read.
    saveReadingPosition(titleId, chapter.release, { kind: "text", locator: formatTextLocator(endOf(chapter.text)), atEnd: true }).catch(failed);
    loadChapterAfter(titleId, chapter.release).then(
      (next) => {
        if (!next) {
          setEnding("finished");
          setPlaying(false);
          return;
        }
        opened.current.push(next);
        setChapter(next);
        setIndex(0);
        setEnding(undefined);
      },
      (e) => {
        failed(e);
        setEnding("finished");
        setPlaying(false);
      },
    );
  }, [ending, words, titleId, chapter, failed]);

  const atWord = index < words.words.length;
  const unit = atWord ? unitAt(words, index, settings.mode) : undefined;

  // The clock: each word or sentence stays for its time, then the next comes.
  useEffect(() => {
    if (!playing || ending || !unit) return;
    const last = words.words[unit.to - 1]!;
    const timer = setTimeout(
      () => (unit.to < words.words.length ? setIndex(unit.to) : chapterEnded()),
      showFor(unit.to - unit.from, last.endsSentence, settings.wordsPerMinute),
    );
    return () => clearTimeout(timer);
  }, [playing, ending, unit?.from, unit?.to, words, settings.wordsPerMinute, chapterEnded]);

  const back = () => {
    if (ending === "loading" || words.words.length === 0) return;
    const current = words.words[Math.min(index, words.words.length - 1)]!;
    const sentenceStart = words.sentenceStarts[current.sentence]!;
    setIndex(index > sentenceStart ? sentenceStart : words.sentenceStarts[Math.max(0, current.sentence - 1)]!);
    if (ending === "finished") setEnding(undefined);
  };

  const skip = () => {
    if (!atWord || ending) return;
    const next = words.sentenceStarts[words.words[index]!.sentence + 1];
    if (next === undefined) chapterEnded();
    else setIndex(next);
  };

  const stop = () => {
    const finished = ending === "finished";
    onStop({
      release: chapter.release,
      locator: atWord ? words.words[index]!.at : endOf(chapter.text),
      atEnd: finished || !atWord,
    });
  };

  const change = (next: SwiftReadingSettings) => {
    setSettings(next);
    onSettingsChange(next);
    setPreferences({ swiftReading: next }).catch(failed);
  };

  const keys = useRef({ back, skip, stop, toggle: () => setPlaying((p) => !p) });
  keys.current = { back, skip, stop, toggle: () => setPlaying((p) => !p) };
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
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shownWords = unit ? words.words.slice(unit.from, unit.to).map((w) => w.text) : [];

  return (
    <div className="swift-reading" role="dialog" aria-modal="true" aria-label="Swift Reading">
      <div className="swift-panel" ref={panel} tabIndex={-1}>
        <p className="swift-chapter">{chapter.name}</p>
        <div role="marquee" aria-label="Now showing" className={`swift-shown ${settings.mode}`}>
          {settings.mode === "word" && shownWords[0] !== undefined ? (
            <FocusedWord word={shownWords[0]} />
          ) : (
            <span>{shownWords.join(" ")}</span>
          )}
        </div>
        <p className="swift-note">
          {ending === "finished" ? "That was the last Chapter so far." : ending === "loading" ? "Opening the next Chapter…" : ""}
        </p>
        <div className="swift-controls">
          <button type="button" onClick={back}>
            Back a sentence
          </button>
          <button type="button" onClick={() => setPlaying((p) => !p)} disabled={ending === "finished"}>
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
