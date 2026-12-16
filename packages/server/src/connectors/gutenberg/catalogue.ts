// Reads Project Gutenberg's catalogue (pg_catalog.csv.gz: 78,000 books, 21 MB of CSV) into
// compact rows. It is read as a stream, a chunk at a time, so the server keeps answering other
// requests while it loads and never holds the whole CSV, or a row per CSV line, in memory.
// Each book keeps only what search and its Listing need, packed into a few strings.
import type { Genre } from "@global-reader/domain";
import type { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { normalizeName } from "../../text/normalize";

/** One book as the Connector uses it. */
export interface Book {
  id: string;
  issued: string;
  title: string;
  /** The title before any subtitle ("Frankenstein" for "Frankenstein; or, The modern Prometheus"). */
  shortTitle: string;
  languages: string[];
  authors: string[];
  genres: Genre[];
}

/** The catalogue: books by id, in catalogue order. */
export interface Catalogue {
  get(id: string): Book | undefined;
  /** Books whose title or authors hold every one of these normalized words, at most `limit`. */
  search(words: string[], limit: number): Book[];
}

/**
 * One Text row, compact: the display fields are packed into one string (copied out of the
 * CSV chunk, so the chunk can be freed) and the Genres into one character each.
 */
interface Row {
  issued: string;
  /** title, short title, languages and authors, separated by SEP (lists by LIST_SEP). */
  packed: string;
  /** Each Genre as one character: its place in GENRES. */
  genres: string;
  /** Normalized title and authors, the text a search matches. */
  searchText: string;
}

const SEP = "\u001f";
const LIST_SEP = "\u001e";

/** Reads a gzipped catalogue stream. */
export async function readCatalogue(gzipped: Readable): Promise<Catalogue> {
  const rows = new Map<string, Row>();
  let columns: Columns | undefined;
  const csv = new CsvReader((fields) => {
    if (!columns) columns = columnsOf(fields);
    else if (fields[columns.type] === "Text") {
      const id = fields[columns.id]!;
      rows.set(id, rowOf(fields, columns));
    }
  });
  const text = gzipped.pipe(createGunzip()).setEncoding("utf8");
  try {
    for await (const chunk of text) csv.push(chunk as string);
  } catch (error) {
    gzipped.destroy();
    throw error;
  }
  csv.end();
  if (!columns) throw new Error("Project Gutenberg catalogue is empty");
  return catalogueOf(rows);
}

function catalogueOf(rows: Map<string, Row>): Catalogue {
  return {
    get: (id) => {
      const row = rows.get(id);
      return row && bookOf(id, row);
    },
    search(words, limit) {
      const found: Book[] = [];
      for (const [id, row] of rows) {
        if (words.every((w) => row.searchText.includes(w))) found.push(bookOf(id, row));
        if (found.length === limit) break;
      }
      return found;
    },
  };
}

function bookOf(id: string, row: Row): Book {
  const [title, shortTitle, languages, authors] = row.packed.split(SEP) as [string, string, string, string];
  return {
    id,
    issued: row.issued,
    title,
    shortTitle,
    languages: languages ? languages.split(LIST_SEP) : [],
    authors: authors ? authors.split(LIST_SEP) : [],
    genres: [...row.genres].map((ch) => GENRES[ch.charCodeAt(0)]!),
  };
}

interface Columns {
  id: number;
  type: number;
  issued: number;
  title: number;
  language: number;
  authors: number;
  subjects: number;
  bookshelves: number;
}

function columnsOf(header: string[]): Columns {
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`Project Gutenberg catalogue has no "${name}" column`);
    return i;
  };
  return {
    id: col("Text#"),
    type: col("Type"),
    issued: col("Issued"),
    title: col("Title"),
    language: col("Language"),
    authors: col("Authors"),
    subjects: col("Subjects"),
    bookshelves: col("Bookshelves"),
  };
}

function rowOf(fields: string[], c: Columns): Row {
  const rawTitle = fields[c.title] ?? "";
  const title = rawTitle.split(/\s*\n\s*/).join(": ");
  const shortTitle = rawTitle.split(/[;:\n]/)[0]!.trim();
  const authors = split(fields[c.authors]).flatMap(authorName);
  const genres = genresOf(split(fields[c.subjects]), split(fields[c.bookshelves]));
  return {
    // Ids and dates are shorter than V8's sliced-string minimum, so they are already copies.
    issued: fields[c.issued] ?? "",
    packed: [title, shortTitle, split(fields[c.language]).join(LIST_SEP), authors.join(LIST_SEP)].join(SEP),
    genres: String.fromCharCode(...genres.map((g) => GENRES.indexOf(g))),
    searchText: normalizeName([title, ...authors].join(" ")),
  };
}

/** Library of Congress subject headings (matched at the start) mapped onto Genres. */
const SUBJECT_GENRES: [prefix: string, genre: Genre][] = [
  ["science fiction", "Science Fiction"],
  ["fantasy fiction", "Fantasy"],
  ["horror tales", "Horror"],
  ["ghost stories", "Horror"],
  ["love stories", "Romance"],
  ["detective and mystery stories", "Mystery"],
  ["adventure stories", "Adventure"],
  ["sea stories", "Adventure"],
  ["historical fiction", "Historical"],
  ["humorous stories", "Comedy"],
  ["psychological fiction", "Psychological"],
  ["tragedies", "Tragedy"],
];

/** Gutenberg's own "Category: ..." bookshelves mapped onto Genres. */
const CATEGORY_GENRES: Record<string, Genre> = {
  "Category: Romance": "Romance",
  "Category: Crime, Thrillers and Mystery": "Mystery",
  "Category: Adventure": "Adventure",
  "Category: Historical Novels": "Historical",
  "Category: Humour": "Comedy",
  "Category: Poetry": "Poetry",
  "Category: Plays/Films/Dramas": "Drama",
  "Category: Mythology, Legends & Folklore": "Mythology",
};

/** Every Genre the catalogue can give; a row names each of its Genres by its place here. */
const GENRES: Genre[] = [
  ...new Set([...SUBJECT_GENRES.map(([, genre]) => genre), ...Object.values(CATEGORY_GENRES)]),
];

/** Genres in the order they are found: subjects first, then bookshelves. */
function genresOf(subjects: string[], bookshelves: string[]): Genre[] {
  const genres = new Set<Genre>();
  for (const subject of subjects) {
    const heading = subject.toLowerCase();
    for (const [prefix, genre] of SUBJECT_GENRES) if (heading.startsWith(prefix)) genres.add(genre);
  }
  for (const shelf of bookshelves) {
    const genre = CATEGORY_GENRES[shelf];
    if (genre) genres.add(genre);
  }
  return [...genres];
}

/**
 * "Shelley, Mary Wollstonecraft, 1797-1851" -> "Mary Wollstonecraft Shelley".
 * Contributors with a role ("[Translator]", "[Illustrator]"...) are not authors and are left out.
 */
function authorName(entry: string): string[] {
  if (/\[[^\]]*\]\s*$/.test(entry)) return [];
  const parts = entry
    .split(",")
    .map((p) => p.replace(/\([^)]*\)/g, "").trim())
    .filter((p) => p && !/\d/.test(p));
  const [last, first, ...rest] = parts;
  return [[first, last, ...rest].filter(Boolean).join(" ")];
}

function split(field: string | undefined): string[] {
  return (field ?? "").split("; ").map((s) => s.trim()).filter(Boolean);
}

/**
 * An RFC 4180 CSV reader fed text a chunk at a time (quoted fields may hold commas, quotes and
 * newlines, and may span chunks). Each complete record goes to `onRecord`; a partial one waits
 * for the next chunk.
 */
export class CsvReader {
  private rest = "";

  constructor(private readonly onRecord: (fields: string[]) => void) {}

  push(chunk: string): void {
    const text = this.rest + chunk;
    this.rest = text.slice(this.read(text, false));
  }

  end(): void {
    if (this.rest) this.read(this.rest, true);
    this.rest = "";
  }

  /** Reads the complete records in `text` and returns where the first incomplete one starts. */
  private read(text: string, final: boolean): number {
    let start = 0;
    while (start < text.length) {
      const next = this.record(text, start, final);
      if (next < 0) break;
      start = next;
    }
    return start;
  }

  /** Reads one record from `start`; returns where the next begins, or -1 if it isn't all here. */
  private record(text: string, start: number, final: boolean): number {
    const fields: string[] = [];
    const delimiter = /[,\r\n]/g;
    let p = start;
    for (;;) {
      if (text[p] === '"') {
        let value = "";
        let q = p + 1;
        for (;;) {
          const close = text.indexOf('"', q);
          if (close < 0) return final ? this.emit(fields, value + text.slice(q), text.length) : -1;
          if (close + 1 === text.length && !final) return -1; // Could be the first of a doubled quote.
          if (text[close + 1] === '"') {
            value += text.slice(q, close + 1);
            q = close + 2;
            continue;
          }
          value += text.slice(q, close);
          p = close + 1;
          break;
        }
        fields.push(value);
      } else {
        delimiter.lastIndex = p;
        const found = delimiter.exec(text);
        if (!found) {
          if (!final) return -1;
          fields.push(text.slice(p));
          return this.emit(fields, undefined, text.length);
        }
        fields.push(text.slice(p, found.index));
        p = found.index;
      }
      if (p >= text.length) return final ? this.emit(fields, undefined, p) : -1;
      const ch = text[p];
      if (ch === ",") {
        p++;
        continue;
      }
      if (ch === "\r") {
        if (p + 1 >= text.length && !final) return -1;
        return this.emit(fields, undefined, text[p + 1] === "\n" ? p + 2 : p + 1);
      }
      return this.emit(fields, undefined, p + 1); // "\n"
    }
  }

  private emit(fields: string[], last: string | undefined, next: number): number {
    if (last !== undefined) fields.push(last);
    this.onRecord(fields);
    return next;
  }
}
