// What differs between Wikisource's language editions: the names of their
// maintenance categories, their header template and their genre categories.
// Adding a language means adding an Edition here (and its saved responses);
// the API, the quality badges and ws-export are the same everywhere.
import type { Genre } from "@global-reader/domain";

export interface WorkHeader {
  title?: string;
  authors: string[];
  year?: string;
  /** The header's own genre/topic list, if it has one. */
  categories: string[];
}

export interface Edition {
  /** The language code of the edition's subdomain and of ws-export's `lang`; also the Releases' language. */
  lang: string;
  /** A work in one of these categories is proofread or validated (category names without "Category:"). */
  proofreadCategories: string[];
  /** A work in one of these is never listed: unfinished, or not a work at all. */
  excludedCategories: string[];
  /** An Index page whose scan is used in full has this category... */
  fullyTranscludedCategory: string;
  /** ...and is proofread or validated when it has one of these. */
  proofreadIndexCategories: string[];
  /** A category naming the year a work was published, e.g. "1897 works". */
  yearCategory: RegExp;
  /** Patterns on lower-cased category names, mapped onto the shared Genre list. */
  genres: [RegExp, Genre][];
  readHeader(wikitext: string): WorkHeader;
}

const english: Edition = {
  lang: "en",
  proofreadCategories: ["Validated texts", "Proofread texts"],
  excludedCategories: ["Incomplete texts", "Disambiguation pages", "Versions pages", "Translations pages"],
  fullyTranscludedCategory: "Fully transcluded",
  proofreadIndexCategories: ["Index Validated", "Index Proofread"],
  yearCategory: /^(\d{3,4}) works$/,
  genres: [
    [/short stor/, "Short Stories"],
    [/gothic|horror|ghost stor/, "Horror"],
    [/science fiction/, "Science Fiction"],
    [/fantasy|fairy tales/, "Fantasy"],
    [/romance|love stor/, "Romance"],
    [/detective|mystery/, "Mystery"],
    [/crime fiction/, "Crime"],
    [/adventure/, "Adventure"],
    [/historical (fiction|novels)/, "Historical"],
    [/humou?r|comed|satir/, "Comedy"],
    [/poems|poetry/, "Poetry"],
    [/^plays|drama/, "Drama"],
    [/tragedies/, "Tragedy"],
    [/biograph|memoir/, "Biography"],
    [/philosoph/, "Philosophical"],
    [/children's/, "Children's"],
    [/travel/, "Travel"],
    [/mytholog|folklore/, "Mythology"],
    [/thriller/, "Thriller"],
    [/mental health|psycholog/, "Psychological"],
  ],
  readHeader(wikitext) {
    const params = templateParams(wikitext, "header");
    const override = params.override_author ? plainText(params.override_author).replace(/^by\s+/i, "") : undefined;
    const author = override ?? (params.author ? plainText(params.author) : "");
    return {
      title: params.title ? plainText(params.title) : undefined,
      authors: author
        .split(/\s*(?:,|;|\band\b|&)\s*/)
        .map((name) => name.trim())
        .filter((name) => name && !/^(anonymous|unknown|various)$/i.test(name)),
      year: params.year ? plainText(params.year) : undefined,
      categories: (params.categories ?? "").split("/").map((c) => c.trim()).filter(Boolean),
    };
  },
};

export const EDITIONS: Record<string, Edition> = { en: english };

/** The named parameters of the first {{name ...}} template in some wikitext. */
export function templateParams(wikitext: string, name: string): Record<string, string> {
  const start = new RegExp(`\\{\\{\\s*${name}\\s*[|}]`, "i").exec(wikitext)?.index;
  if (start === undefined) return {};
  // Walk to the template's end, splitting at top-level pipes only.
  const parts: string[] = [];
  let depth = 0;
  let part = "";
  for (let i = start; i < wikitext.length; i++) {
    const two = wikitext.slice(i, i + 2);
    if (two === "{{" || two === "[[") {
      depth++;
      if (depth > 1) part += two;
      i++;
    } else if (two === "}}" || two === "]]") {
      depth--;
      if (depth === 0) break;
      part += two;
      i++;
    } else if (wikitext[i] === "|" && depth === 1) {
      parts.push(part);
      part = "";
    } else if (depth >= 1) part += wikitext[i];
  }
  parts.push(part);
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq < 0) continue;
    const value = p.slice(eq + 1).trim();
    if (value) params[p.slice(0, eq).trim().toLowerCase()] = value;
  }
  return params;
}

/** Wikitext reduced to its plain words: link labels kept, templates, comments and markup dropped. */
export function plainText(wikitext: string): string {
  let text = wikitext.replace(/<!--[\s\S]*?-->/g, "");
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/\{\{[^{}]*\}\}/g, "");
  }
  return text
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/'{2,}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
