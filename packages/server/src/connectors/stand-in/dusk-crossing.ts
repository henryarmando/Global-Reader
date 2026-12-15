// The made-up plain text of the stand-in Book "Crossing at Dusk", for Swift
// Reading tests: each Chapter opens and closes with fixed sentences, with many
// pages of numbered paragraphs ("[1.7] The ...") between them.

const NOUNS = (
  "ropes lantern harbour tide pilot deck oar mist current shore cabin whistle river channel buoy " +
  "anchor passenger ticket bench railing engine smoke cargo crate mooring wake bridge reed heron willow"
).split(" ");
const VERBS = "watched carried passed crossed held found counted lifted followed".split(" ");

const OPENINGS: Record<number, string> = {
  1: "The ferry left at dawn. Mara counted seven gulls on the rail! Nobody spoke.",
  2: "Fog lay on the water. Mara found her ticket.",
};
const CLOSINGS: Record<number, string> = {
  1: "At last the ferry reached the far bank. The bell rang twice.",
  2: "The lamps went out one by one.",
};

function paragraph(chapter: number, index: number): string {
  const sentences: string[] = [];
  for (let s = 0; s < 5; s++) {
    const k = chapter * 101 + index * 37 + s * 11;
    const [a, b, c, d] = [0, 1, 2, 3].map((i) => NOUNS[(k + i * 7) % NOUNS.length]!);
    sentences.push(`The ${a} ${VERBS[k % VERBS.length]} the ${b} near the ${c} and the ${d}.`);
  }
  return `[${chapter}.${index}] ${sentences.join(" ")}`;
}

/** The text of one Chapter, paragraphs separated by blank lines. */
export function drawDuskCrossingChapter(chapter: number): string {
  const middle = Array.from({ length: 23 }, (_, i) => paragraph(chapter, i + 2));
  return [OPENINGS[chapter] ?? "", ...middle, CLOSINGS[chapter] ?? ""].join("\n\n") + "\n";
}
