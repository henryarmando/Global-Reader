// A small ZIP reader and writer for EPUBs and comic book archives (CBZ). The
// reader enforces the archive limits before and while unpacking, so an archive
// bomb is refused without ever being unpacked in full.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import type { FileLimits } from "./index";

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** Thrown when an archive is refused; the message is the reason. */
export class ArchiveRefused extends Error {}

const DAMAGED = "The archive is damaged or not a valid ZIP archive.";

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function readZip(bytes: Uint8Array, limits: FileLimits): ZipEntry[] {
  return [...zipEntries(bytes, limits)];
}

/**
 * Unpacks a ZIP's files one at a time, in the order `compare` puts their names
 * (else as stored), so a caller can deal with each and let it go. The whole
 * directory is checked against the limits before the first file is unpacked;
 * folders are skipped.
 */
export function* zipEntries(
  bytes: Uint8Array,
  limits: FileLimits,
  compare?: (a: string, b: string) => number,
): Generator<ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => check(at + 2) && view.getUint16(at, true);
  const u32 = (at: number) => check(at + 4) && view.getUint32(at, true);
  const check = (end: number) => {
    if (end > bytes.byteLength) throw new ArchiveRefused(DAMAGED);
    return true as const;
  };

  let eocd = -1;
  for (let at = bytes.byteLength - 22; at >= Math.max(0, bytes.byteLength - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === EOCD) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new ArchiveRefused(DAMAGED);

  const count = u16(eocd + 10) as number;
  let at = u32(eocd + 16) as number;
  // ZIP64 markers: archives this large are far beyond any EPUB limit.
  if (count === 0xffff || at === 0xffffffff) throw new ArchiveRefused(DAMAGED);
  if (count > limits.maxArchiveEntries) {
    throw new ArchiveRefused(`The archive holds more than ${limits.maxArchiveEntries} files.`);
  }

  const records: { name: string; method: number; crc: number; packed: number; size: number; offset: number }[] = [];
  let declared = 0;
  for (let i = 0; i < count; i++) {
    if (u32(at) !== CENTRAL) throw new ArchiveRefused(DAMAGED);
    const madeBy = u16(at + 4) as number;
    const flags = u16(at + 8) as number;
    const method = u16(at + 10) as number;
    const nameLength = u16(at + 28) as number;
    const next = at + 46 + nameLength + (u16(at + 30) as number) + (u16(at + 32) as number);
    check(at + 46 + nameLength);
    const record = {
      name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      method,
      crc: u32(at + 16) as number,
      packed: u32(at + 20) as number,
      size: u32(at + 24) as number,
      offset: u32(at + 42) as number,
    };
    if (flags & 1) throw new ArchiveRefused("The archive is encrypted.");
    // Made on Unix (host 3), the top half of the external attributes is the file mode.
    const mode = (u32(at + 38) as number) >>> 16;
    if (madeBy >> 8 === 3 && (mode & 0o170000) === 0o120000) {
      throw new ArchiveRefused("The archive holds a link to another file.");
    }
    if (record.size > limits.maxArchiveEntryBytes) throw new ArchiveRefused(entryTooLarge(limits));
    if (method !== 0 && method !== 8) throw new ArchiveRefused(DAMAGED);
    if (!isSafeName(record.name) || records.some((r) => r.name === record.name)) {
      throw new ArchiveRefused(DAMAGED);
    }
    declared += record.size;
    if (declared > limits.maxUnpackedBytes) throw new ArchiveRefused(unpacksTooLarge(limits));
    records.push(record);
    at = next;
  }

  if (compare) records.sort((a, b) => compare(a.name, b.name));
  let unpacked = 0;
  for (const record of records) {
    if (u32(record.offset) !== LOCAL) throw new ArchiveRefused(DAMAGED);
    const start = record.offset + 30 + (u16(record.offset + 26) as number) + (u16(record.offset + 28) as number);
    check(start + record.packed);
    const packed = bytes.subarray(start, start + record.packed);
    let data: Uint8Array;
    if (record.method === 0) {
      data = packed;
    } else {
      const room = Math.min(limits.maxUnpackedBytes - unpacked, limits.maxArchiveEntryBytes);
      try {
        // Never unpack more than the limit allows, whatever the archive claims.
        data = inflateRawSync(packed, { maxOutputLength: room + 1 });
      } catch (err) {
        if (err instanceof RangeError) {
          const entryLimited = limits.maxArchiveEntryBytes < limits.maxUnpackedBytes - unpacked;
          throw new ArchiveRefused(entryLimited ? entryTooLarge(limits) : unpacksTooLarge(limits));
        }
        throw new ArchiveRefused(DAMAGED);
      }
    }
    unpacked += data.byteLength;
    if (unpacked > limits.maxUnpackedBytes) throw new ArchiveRefused(unpacksTooLarge(limits));
    if (data.byteLength !== record.size || crc32(data) !== record.crc) throw new ArchiveRefused(DAMAGED);
    if (!record.name.endsWith("/")) yield { name: record.name, data };
  }
}

/** Writes a ZIP; the first entry is stored uncompressed, as EPUB requires of "mimetype". */
export function writeZip(entries: ZipEntry[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  entries.forEach((entry, i) => {
    const name = Buffer.from(entry.name, "utf8");
    const store = i === 0;
    const data = store ? entry.data : deflateRawSync(entry.data);
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt16LE(0x21, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.byteLength, 18);
    local.writeUInt32LE(entry.data.byteLength, 22);
    local.writeUInt16LE(name.byteLength, 26);
    locals.push(local, name, Buffer.from(data.buffer, data.byteOffset, data.byteLength));

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    local.copy(central, 8, 6, 30);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += 30 + name.byteLength + data.byteLength;
  });
  const centralSize = centrals.reduce((n, b) => n + b.byteLength, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function unpacksTooLarge(limits: FileLimits): string {
  return `The archive unpacks to more than ${formatMegabytes(limits.maxUnpackedBytes)}.`;
}

function entryTooLarge(limits: FileLimits): string {
  return `The archive holds a file larger than ${formatMegabytes(limits.maxArchiveEntryBytes)} once unpacked.`;
}

function formatMegabytes(n: number): string {
  return `${+(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Relative paths only: no absolute paths, drive letters, backslashes or "..". */
function isSafeName(name: string): boolean {
  if (!name || name.startsWith("/") || name.includes("\\") || /^[a-z]:/i.test(name)) return false;
  return !name.split("/").some((part) => part === "..");
}
