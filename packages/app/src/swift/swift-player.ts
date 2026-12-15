// The Swift Reading clock: steps through a Chapter's words one word or one
// sentence at a time, each shown for its time at my pace. Each step schedules
// the next one straight away, so the pace never depends on when the screen
// redraws.
import type { SwiftReadingSettings } from "@global-reader/domain";
import { showFor, type SwiftText } from "./swift-text";

export interface SwiftPlayerState {
  /** The first word showing; the Chapter's word count once it has all been shown. */
  index: number;
  /** One past the last word showing. */
  to: number;
  playing: boolean;
}

export class SwiftPlayer {
  #text: SwiftText;
  #index: number;
  #playing = true;
  #settings: SwiftReadingSettings;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #onChange: () => void;
  readonly #onChapterEnd: () => void;

  constructor(options: {
    text: SwiftText;
    index: number;
    settings: SwiftReadingSettings;
    /** Something showing changed. */
    onChange: () => void;
    /** Every word of the Chapter has been shown, or I skipped past its last sentence. */
    onChapterEnd: () => void;
  }) {
    this.#text = options.text;
    this.#index = Math.min(options.index, options.text.words.length);
    this.#settings = options.settings;
    this.#onChange = options.onChange;
    this.#onChapterEnd = options.onChapterEnd;
    this.#schedule();
  }

  get state(): SwiftPlayerState {
    return { index: this.#index, to: this.#unitEnd(), playing: this.#playing };
  }

  get atEnd(): boolean {
    return this.#index >= this.#text.words.length;
  }

  setPlaying(playing: boolean): void {
    this.#playing = playing;
    this.#schedule();
    this.#onChange();
  }

  setSettings(settings: SwiftReadingSettings): void {
    this.#settings = settings;
    this.#schedule();
    this.#onChange();
  }

  /** Goes on with another Chapter's text. */
  setText(text: SwiftText, index: number): void {
    this.#text = text;
    this.#moveTo(index);
  }

  /** Back to the start of the sentence showing; at its start already, to the start of the one before. */
  back(): void {
    const { words, sentenceStarts } = this.#text;
    if (words.length === 0) return;
    const current = words[Math.min(this.#index, words.length - 1)]!;
    const start = sentenceStarts[current.sentence]!;
    this.#moveTo(this.#index > start ? start : sentenceStarts[Math.max(0, current.sentence - 1)]!);
  }

  /** On to the start of the next sentence. */
  skip(): void {
    if (this.atEnd) return;
    const next = this.#text.sentenceStarts[this.#text.words[this.#index]!.sentence + 1];
    this.#moveTo(next ?? this.#text.words.length);
    if (this.atEnd) this.#onChapterEnd();
  }

  dispose(): void {
    clearTimeout(this.#timer);
  }

  #moveTo(index: number): void {
    this.#index = Math.min(index, this.#text.words.length);
    this.#schedule();
    this.#onChange();
  }

  #unitEnd(): number {
    const { words, sentenceStarts } = this.#text;
    if (this.atEnd) return this.#index;
    if (this.#settings.mode === "word") return this.#index + 1;
    return sentenceStarts[words[this.#index]!.sentence + 1] ?? words.length;
  }

  #schedule(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#playing || this.atEnd) return;
    const to = this.#unitEnd();
    const last = this.#text.words[to - 1]!;
    this.#timer = setTimeout(
      () => {
        this.#moveTo(to);
        if (this.atEnd) this.#onChapterEnd();
      },
      showFor(to - this.#index, last.endsSentence, this.#settings.wordsPerMinute),
    );
  }
}
