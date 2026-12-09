/**
 * ZIP reading and writing for .vendie files.
 *
 * Reading an untrusted ZIP happens in two steps:
 * 1. `scanZip` walks the central directory itself (JSZip does not expose the
 *    declared sizes before decompressing). It checks every entry name, the
 *    declared compressed / uncompressed sizes, the entry count, the running
 *    total, encryption flags, compression methods, the local headers, and that
 *    entry data does not overlap (a known zip bomb trick).
 * 2. `readEntry` decompresses one entry as a stream and stops as soon as the
 *    output exceeds the size declared in the central directory, so a lying
 *    header cannot make us inflate more than the limits allow.
 */
import JSZip from 'jszip';
import { ApiError } from '../shared';

export interface ZipEntry {
  name: string;
  dir: boolean;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
}

export interface ZipScanLimits {
  maxEntries: number;
  /** cap on the declared uncompressed size of one entry */
  maxEntryBytes: (name: string) => number;
  /** cap on the sum of declared uncompressed sizes */
  maxTotalBytes: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const MAX_NAME = 200;

function bad(message?: string): never {
  throw new ApiError('IMPORT_INVALID', message);
}

/**
 * A safe relative path: ASCII letters, digits, `._-/`, no empty / `.` / `..`
 * segments, no leading slash, no backslash or drive letter (`:` is not allowed).
 * A trailing slash marks a directory entry.
 */
export function isSafeEntryName(name: string): boolean {
  if (name.length < 1 || name.length > MAX_NAME) return false;
  if (!/^[A-Za-z0-9._/-]+$/.test(name)) return false;
  const parts = (name.endsWith('/') ? name.slice(0, -1) : name).split('/');
  return parts.every((p) => p.length > 0 && p !== '.' && p !== '..');
}

/** Validates the ZIP structure and returns its entries. Throws IMPORT_INVALID. */
export function scanZip(bytes: Uint8Array, limits: ZipScanLimits): ZipEntry[] {
  const len = bytes.length;
  if (len < 22) bad('not a zip file');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => v.getUint16(o, true);
  const u32 = (o: number) => v.getUint32(o, true);

  // end of central directory: the last record, its comment must end the file
  let eocd = -1;
  for (let o = len - 22; o >= Math.max(0, len - 22 - 0xffff); o--) {
    if (u32(o) === SIG_EOCD && o + 22 + u16(o + 20) === len) {
      eocd = o;
      break;
    }
  }
  if (eocd < 0) bad('end of central directory not found');
  // JSZip uses the LAST end-of-central-directory signature in the file; a second
  // one after ours (e.g. inside the comment) would make it read another directory
  for (let o = eocd + 1; o + 4 <= len; o++) {
    if (bytes[o] === 0x50 && bytes[o + 1] === 0x4b && bytes[o + 2] === 0x05 && bytes[o + 3] === 0x06) bad('ambiguous end of central directory');
  }
  if (eocd >= 20 && u32(eocd - 20) === SIG_ZIP64_LOCATOR) bad('zip64 is not supported');
  const disk = u16(eocd + 4);
  const cdDisk = u16(eocd + 6);
  const onDisk = u16(eocd + 8);
  const total = u16(eocd + 10);
  const cdSize = u32(eocd + 12);
  const cdOffset = u32(eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || onDisk !== total) bad('multi-part zip');
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) bad('zip64 is not supported');
  if (total === 0 || total > limits.maxEntries) bad('too many entries');
  if (cdOffset + cdSize !== eocd) bad('central directory out of place');

  const entries: ZipEntry[] = [];
  const ranges: [number, number][] = [];
  const names = new Set<string>();
  let sum = 0;
  let p = cdOffset;
  for (let i = 0; i < total; i++) {
    if (p + 46 > eocd || u32(p) !== SIG_CENTRAL) bad('broken central directory');
    const flags = u16(p + 8);
    const method = u16(p + 10);
    const compressedSize = u32(p + 20);
    const uncompressedSize = u32(p + 24);
    const nameLen = u16(p + 28);
    const extraLen = u16(p + 30);
    const commentLen = u16(p + 32);
    const localOffset = u32(p + 42);
    const next = p + 46 + nameLen + extraLen + commentLen;
    if (next > eocd || nameLen === 0 || nameLen > MAX_NAME) bad('broken central directory');
    let name = '';
    for (let k = 0; k < nameLen; k++) {
      const c = bytes[p + 46 + k];
      if (c < 0x21 || c > 0x7e) bad('unsafe entry name');
      name += String.fromCharCode(c);
    }
    if (!isSafeEntryName(name)) bad('unsafe entry name');
    if (names.has(name)) bad('duplicate entry');
    names.add(name);
    if (flags & 0x0001 || flags & 0x0040) bad('encrypted zip');
    if (method !== 0 && method !== 8) bad('unsupported compression');
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) bad('zip64 is not supported');
    if (method === 0 && compressedSize !== uncompressedSize) bad('broken entry size');
    const dir = name.endsWith('/');
    if (dir && uncompressedSize !== 0) bad('directory with data');
    if (uncompressedSize > limits.maxEntryBytes(name)) bad('entry too large');
    sum += uncompressedSize;
    if (sum > limits.maxTotalBytes) bad('content too large');

    // local header must agree with the central directory
    if (localOffset + 30 > cdOffset || u32(localOffset) !== SIG_LOCAL) bad('broken local header');
    const lNameLen = u16(localOffset + 26);
    const lExtraLen = u16(localOffset + 28);
    if (lNameLen !== nameLen) bad('local header mismatch');
    for (let k = 0; k < nameLen; k++) {
      if (bytes[localOffset + 30 + k] !== bytes[p + 46 + k]) bad('local header mismatch');
    }
    const dataEnd = localOffset + 30 + lNameLen + lExtraLen + compressedSize;
    if (dataEnd > cdOffset) bad('entry data out of range');
    ranges.push([localOffset, dataEnd]);
    entries.push({ name, dir, method, compressedSize, uncompressedSize });
    p = next;
  }
  if (p !== eocd) bad('broken central directory');
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) if (ranges[i][0] < ranges[i - 1][1]) bad('overlapping entries');
  return entries;
}

/** Loads the scanned bytes with JSZip and checks it sees exactly the scanned entries. */
export async function openZip(bytes: Uint8Array, entries: ZipEntry[]): Promise<JSZip> {
  let zip: JSZip;
  try {
    // no checkCRC32 here: it would inflate every entry without size limits
    zip = await JSZip.loadAsync(bytes, { createFolders: false });
  } catch {
    return bad('broken zip');
  }
  const expected = new Set(entries.map((e) => e.name));
  const seen = Object.keys(zip.files);
  if (seen.length !== expected.size) bad('entry list mismatch');
  for (const key of seen) {
    const f = zip.files[key];
    if (!expected.has(key) || (f.unsafeOriginalName !== undefined && f.unsafeOriginalName !== key)) bad('entry list mismatch');
  }
  return zip;
}

interface StreamHelper {
  on(event: 'data', cb: (chunk: Uint8Array) => void): StreamHelper;
  on(event: 'error', cb: (e: unknown) => void): StreamHelper;
  on(event: 'end', cb: () => void): StreamHelper;
  resume(): StreamHelper;
  pause(): StreamHelper;
}

/**
 * Decompresses one entry, failing as soon as the output grows past the size
 * declared in the central directory, and when the final size differs.
 */
export function readEntry(zip: JSZip, entry: ZipEntry): Promise<Uint8Array> {
  const f = zip.files[entry.name];
  if (!f || f.dir) return Promise.reject(new ApiError('IMPORT_INVALID', 'missing entry'));
  const expected = entry.uncompressedSize;
  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let settled = false;
    let stream: StreamHelper;
    const stop = (message: string) => {
      if (settled) return;
      settled = true;
      try {
        stream?.pause();
      } catch {
        /* already stopped */
      }
      reject(new ApiError('IMPORT_INVALID', message));
    };
    try {
      // internalStream is part of JSZip's documented ZipObject API, but missing from its typings
      stream = (f as unknown as { internalStream(t: 'uint8array'): StreamHelper }).internalStream('uint8array');
    } catch {
      return stop('broken entry');
    }
    stream
      .on('data', (chunk) => {
        if (settled) return;
        total += chunk.length;
        if (total > expected) return stop('entry larger than declared');
        chunks.push(chunk);
      })
      .on('error', () => stop('broken entry'))
      .on('end', () => {
        if (settled) return;
        if (total !== expected) return stop('entry size mismatch');
        settled = true;
        const out = new Uint8Array(total);
        let o = 0;
        for (const c of chunks) {
          out.set(c, o);
          o += c.length;
        }
        resolve(out);
      })
      .resume();
  });
}

/** Builds a .vendie ZIP. Text entries are UTF-8 JSON, binary entries are raw bytes. */
export async function writeZip(files: { name: string; data: string | Uint8Array }[]): Promise<Blob> {
  const zip = new JSZip();
  for (const f of files) {
    zip.file(f.name, f.data, { binary: typeof f.data !== 'string', createFolders: false });
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/zip' });
}
