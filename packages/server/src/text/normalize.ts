// One way of comparing names and search words, so every Source matches alike.

/** Lower case, accents and apostrophes dropped, other punctuation as single spaces. */
export function normalizeName(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’ʼ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The normalized words of a search or a name. */
export function searchWords(text: string): string[] {
  return normalizeName(text).split(" ").filter(Boolean);
}
