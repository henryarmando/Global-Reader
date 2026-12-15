// The file safety gate. Every file that comes from a Source passes through
// `checkFile` before the server hands it to the app. A file is identified by
// its actual bytes, never by its name or the type its Source declared.

import { sanitizeEpub } from "./epub";
import { ArchiveRefused } from "./zip";

/** What the app expects a file to be. */
export type ExpectedFile = "image" | "epub" | "pdf" | "text";

export interface FileLimits {
  /** Largest file accepted, in bytes, as downloaded. */
  maxFileBytes: number;
  /** Most entries an archive (EPUB) may hold. */
  maxArchiveEntries: number;
  /** Largest total size of an archive's contents once unpacked, in bytes. */
  maxUnpackedBytes: number;
}

export const DEFAULT_FILE_LIMITS: FileLimits = {
  maxFileBytes: 100 * 1024 * 1024,
  maxArchiveEntries: 5_000,
  maxUnpackedBytes: 300 * 1024 * 1024,
};

/** A file that passed the gate: possibly rewritten (an EPUB with active content stripped). */
export interface AcceptedFile {
  ok: true;
  mimeType: string;
  bytes: Uint8Array;
}

export interface RefusedFile {
  ok: false;
  /** A clear, human-readable reason. */
  reason: string;
}

export type CheckedFile = AcceptedFile | RefusedFile;

export function checkFile(bytes: Uint8Array, expected: ExpectedFile, limits: FileLimits): CheckedFile {
  if (bytes.byteLength > limits.maxFileBytes) return refuse(tooLarge(bytes.byteLength, limits));
  const kind = identify(bytes);
  if (!kind) {
    return refuse("The file is not one of the accepted kinds (EPUB, PDF, JPEG, PNG, WebP, GIF, AVIF or UTF-8 text).");
  }
  if (kind.expected !== expected) {
    return refuse(`Expected ${EXPECTED_NAMES[expected]} but the file is ${kind.name}.`);
  }
  if (kind === EPUB) {
    try {
      return { ok: true, mimeType: kind.mimeType, bytes: sanitizeEpub(bytes, limits) };
    } catch (err) {
      if (err instanceof ArchiveRefused) return refuse(err.message);
      throw err;
    }
  }
  return { ok: true, mimeType: kind.mimeType, bytes };
}

const EXPECTED_NAMES: Record<ExpectedFile, string> = {
  image: "an image",
  epub: "an EPUB",
  pdf: "a PDF",
  text: "plain text",
};

interface Kind {
  name: string;
  mimeType: string;
  expected: ExpectedFile;
}

const PNG: Kind = { name: "a PNG image", mimeType: "image/png", expected: "image" };
const JPEG: Kind = { name: "a JPEG image", mimeType: "image/jpeg", expected: "image" };
const GIF: Kind = { name: "a GIF image", mimeType: "image/gif", expected: "image" };
const WEBP: Kind = { name: "a WebP image", mimeType: "image/webp", expected: "image" };
const AVIF: Kind = { name: "an AVIF image", mimeType: "image/avif", expected: "image" };
const PDF: Kind = { name: "a PDF", mimeType: "application/pdf", expected: "pdf" };
const EPUB: Kind = { name: "an EPUB", mimeType: "application/epub+zip", expected: "epub" };
const TEXT: Kind = { name: "plain text", mimeType: "text/plain; charset=utf-8", expected: "text" };

/** Identifies a file by its signature (its first bytes), as each format's specification defines it. */
function identify(bytes: Uint8Array): Kind | undefined {
  const ascii = (offset: number, text: string) =>
    [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
  const starts = (...values: number[]) => values.every((v, i) => bytes[i] === v);

  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return PNG;
  if (starts(0xff, 0xd8, 0xff)) return JPEG;
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return GIF;
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return WEBP;
  if (ascii(4, "ftyp") && isAvifBrand(bytes)) return AVIF;
  if (ascii(0, "%PDF-")) return PDF;
  // EPUB (OCF): a ZIP whose first entry is an uncompressed "mimetype" file reading application/epub+zip.
  if (ascii(0, "PK\x03\x04") && ascii(30, "mimetype") && ascii(38, "application/epub+zip")) return EPUB;
  if (isUtf8Text(bytes)) return TEXT;
  return undefined;
}

/** An ISO-BMFF "ftyp" box naming the AVIF brand as its major or a compatible brand. */
function isAvifBrand(bytes: Uint8Array): boolean {
  const boxSize = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  const end = Math.min(boxSize, bytes.byteLength);
  const brand = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  const brands = [brand(8)];
  for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(brand(offset));
  return brands.includes("avif") || brands.includes("avis");
}

export function tooLarge(size: number | undefined, limits: FileLimits): string {
  const limit = formatBytes(limits.maxFileBytes);
  return size === undefined
    ? `The file is larger than the ${limit} limit.`
    : `The file is ${formatBytes(size)}, larger than the ${limit} limit.`;
}

function refuse(reason: string): RefusedFile {
  return { ok: false, reason };
}

function isUtf8Text(bytes: Uint8Array): boolean {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  // Control characters other than tab, line feed, form feed and carriage return mean binary data.
  return !/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text);
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${+(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${+(n / 1024).toFixed(1)} KB`;
  return `${n} bytes`;
}
