// Comic book archives (CBZ): a ZIP of page images. Every file in it is
// unpacked and looked at by its bytes. Pictures become pages, in natural
// order (page2 before page10); harmless leftovers that archivers and readers
// add (macOS resource forks, Thumbs.db, ComicInfo.xml) are left out; anything
// else, a program or a web page above all, gets the whole archive refused.
import { type FileLimits } from "./index";
import { ArchiveRefused, zipEntries } from "./zip";

export interface ComicPage {
  /** The page's name inside the archive. */
  name: string;
  mimeType: string;
  data: Uint8Array;
}

/**
 * Checks a CBZ and hands its pages to `keep` one at a time, in reading order,
 * so they never all sit in memory at once. Throws ArchiveRefused with the
 * reason; pages already handed over then belong to a refused archive.
 * Returns how many pages there were.
 */
export function readComicPages(
  bytes: Uint8Array,
  limits: FileLimits,
  identifyImage: (data: Uint8Array) => string | undefined,
  keep: (page: ComicPage) => void,
): number {
  let pages = 0;
  for (const entry of zipEntries(bytes, limits, naturalOrder)) {
    const mimeType = identifyImage(entry.data);
    if (mimeType) {
      keep({ name: entry.name, mimeType, data: entry.data });
      pages++;
    } else if (isProgram(entry.data)) {
      throw new ArchiveRefused(`The comic archive holds a program (${entry.name}).`);
    } else if (!isLeftover(entry.name)) {
      throw new ArchiveRefused(`The comic archive holds a file that is not a picture (${entry.name}).`);
    }
  }
  if (pages === 0) throw new ArchiveRefused("The comic archive holds no pictures.");
  return pages;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Natural order: numbers inside names compare as numbers, so page2 comes before page10. */
export function naturalOrder(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Files archivers and comic readers leave behind, never shown. */
function isLeftover(name: string): boolean {
  const parts = name.split("/");
  const base = parts.at(-1)!.toLowerCase();
  return (
    parts[0] === "__MACOSX" ||
    parts.some((part) => part.startsWith(".")) ||
    ["thumbs.db", "desktop.ini", "comicinfo.xml"].includes(base) ||
    /\.(nfo|sfv|md5)$/.test(base)
  );
}

/** Programs and scripts, by their first bytes, whatever they are called. */
function isProgram(data: Uint8Array): boolean {
  const starts = (...values: number[]) => values.every((v, i) => data[i] === v);
  return (
    starts(0x4d, 0x5a) || // Windows (MZ)
    starts(0x7f, 0x45, 0x4c, 0x46) || // ELF
    starts(0xcf, 0xfa, 0xed, 0xfe) ||
    starts(0xce, 0xfa, 0xed, 0xfe) ||
    starts(0xfe, 0xed, 0xfa, 0xce) ||
    starts(0xfe, 0xed, 0xfa, 0xcf) ||
    starts(0xca, 0xfe, 0xba, 0xbe) || // Mach-O
    starts(0x23, 0x21) // "#!" script
  );
}
