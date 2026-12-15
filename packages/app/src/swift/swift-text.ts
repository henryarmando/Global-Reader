// Swift Reading's view of a Text Chapter: its words in reading order, each
// knowing its sentence and where it is in the text (a locator offset counts
// characters of a section's `text`, like the text reader's), plus how long
// each word or sentence stays on screen at a pace.
import type { TextLocator } from "@global-reader/domain";
import type { TextSection } from "../text/text-document";

export interface SwiftWord {
  text: string;
  /** Where the word starts. */
  at: TextLocator;
  /** Index of its sentence in the Chapter. */
  sentence: number;
  /** True for a sentence's last word. */
  endsSentence: boolean;
}

export interface SwiftText {
  words: SwiftWord[];
  /** Index of each sentence's first word. */
  sentenceStarts: number[];
}

/** Elements that start a new line of text; a sentence never runs across one (a heading has no full stop). */
const BLOCKS = new Set(
  "address article aside blockquote br dd div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table td th tr ul".split(
    " ",
  ),
);

/** A word that ends a sentence: a full stop, question or exclamation mark, then perhaps closing quotes or brackets. */
const SENTENCE_END = /[.!?…]["'”’»)\]]*$/;
/** Words ending in a full stop that don't end a sentence. */
const ABBREVIATIONS = new Set(["mr.", "mrs.", "ms.", "dr.", "st.", "mt.", "e.g.", "i.e.", "vs."]);

/** Splits a Text Chapter's sections into words and sentences. */
export function readSwiftText(sections: readonly TextSection[]): SwiftText {
  const words: SwiftWord[] = [];
  const sentenceStarts: number[] = [];
  let sentence = 0;

  const endSentence = () => {
    const last = words.at(-1);
    if (last && !last.endsSentence) {
      last.endsSentence = true;
      sentence++;
    }
  };

  sections.forEach((section, sectionIndex) => {
    let pending: { text: string; offset: number } | undefined;
    const flush = () => {
      if (!pending) return;
      if (words.length === 0 || words.at(-1)!.endsSentence) sentenceStarts.push(words.length);
      const endsSentence = SENTENCE_END.test(pending.text) && !ABBREVIATIONS.has(pending.text.toLowerCase());
      words.push({ text: pending.text, at: { section: sectionIndex, offset: pending.offset }, sentence, endsSentence });
      if (endsSentence) sentence++;
      pending = undefined;
    };

    let offset = 0;
    let block: Element | undefined;
    const walker = section.content.ownerDocument.createTreeWalker(section.content, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const nodeBlock = blockOf(node, section.content);
      if (block !== undefined && nodeBlock !== block) {
        flush();
        endSentence();
      }
      block = nodeBlock;
      const data = node.data;
      for (let i = 0; i < data.length; i++) {
        const ch = data[i]!;
        if (/\s/.test(ch)) flush();
        else if (pending) pending.text += ch;
        else pending = { text: ch, offset: offset + i };
      }
      offset += data.length;
    }
    flush();
    endSentence();
  });
  return { words, sentenceStarts };
}

function blockOf(node: Node, root: Element): Element {
  for (let e = node.parentElement; e && e !== root; e = e.parentElement) {
    if (BLOCKS.has(e.localName)) return e;
  }
  return root;
}

/** The first word at or after a spot in the text (the word the spot falls in, if any). */
export function wordAt(text: SwiftText, at: TextLocator): number {
  const index = text.words.findIndex(
    (w) => w.at.section > at.section || (w.at.section === at.section && w.at.offset + w.text.length > at.offset),
  );
  return index < 0 ? text.words.length : index;
}

/** The letter my eyes should land on: slightly left of the word's centre, ignoring punctuation around it. */
export function focusLetter(word: string): number {
  const lead = /^[^\p{L}\p{N}]*/u.exec(word)![0].length;
  const trail = /[^\p{L}\p{N}]*$/u.exec(word.slice(lead))![0].length;
  const length = word.length - lead - trail;
  if (length <= 0) return Math.floor((word.length - 1) / 2);
  return lead + Math.floor((length - 1) * 0.4);
}

/** How much longer than a word the end of a sentence stays on screen. */
export const SENTENCE_END_PAUSE_IN_WORDS = 1;

/** How long a run of words stays on screen at a pace; the end of a sentence stays a little longer. */
export function showFor(wordCount: number, endsSentence: boolean, wordsPerMinute: number): number {
  const word = 60_000 / wordsPerMinute;
  return word * wordCount + (endsSentence ? word * SENTENCE_END_PAUSE_IN_WORDS : 0);
}
