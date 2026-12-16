// @ts-check
// Reading and writing .zip files with the browser's own deflate (#564), as src/gzip.js does for
// gzip (#483). This replaced JSZip, which came in the spreadsheet bundle: opening or sharing a
// zip fetched all of SheetJS, though SheetJS has its own zip code and never used JSZip.
//
// A zip is read from its central directory, the list at its end, and only the entries asked for
// are inflated. Everything in it is hostile (#404): offsets are checked to lie inside the file
// and entries not to overlap (a zip whose entries share their data can inflate to far more than
// its size suggests), an entry stops inflating once it passes its declared size, and its CRC-32
// is checked. src/zip-limits.js checks the declared sizes before anything is read. ZIP64
// (archives or entries over 4 GB), encrypted entries and methods other than stored and deflated
// are refused in plain words, as MicrobeTrace never needs them.
import { drain } from './gzip.js';
import { MAX_ZIP_ENTRY_BYTES } from './zip-limits.js';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const STORED = 0;
const DEFLATED = 8;
const UTF8_NAMES = 0x0800;

// An error whose message is meant for the user, phrased to follow '"name" could not be opened: '
const userError = (message, extra = {}) => Object.assign(new Error(message), { forUser: true }, extra);
const damaged = () => userError('it is not a readable zip file, or it is damaged');

let crcTable;
/** @param {Uint8Array} bytes */
export function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** @param {Blob | ArrayBuffer | Uint8Array} source */
async function bytesOf(source) {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  return new Uint8Array(await source.arrayBuffer());
}

/**
 * @typedef {object} ZipEntry
 * @property {string} name the path inside the zip
 * @property {boolean} dir
 * @property {number} size the uncompressed size the zip declares (checked as it is read)
 * @property {number} compressedSize
 * @property {() => Promise<Uint8Array>} bytes
 * @property {() => Promise<string>} text the entry as UTF-8 text
 */

// The end of central directory record: the last one in the file, whose comment ends the file
// or at least fits in it
/** @param {DataView} view */
function findEnd(view) {
  const last = view.byteLength - 22;
  for (let at = last; at >= 0 && at >= last - 0xffff; at--) {
    if (view.getUint32(at, true) === END && at + 22 + view.getUint16(at + 20, true) <= view.byteLength) return at;
  }
  return -1;
}

/**
 * The entries of a zip, read from its central directory. Nothing is inflated until an entry's
 * bytes or text are asked for. Throws an error marked forUser when it is not a zip it can read.
 * @param {Blob | ArrayBuffer | Uint8Array} source
 * @returns {Promise<{ entries: ZipEntry[] }>}
 */
export async function readZip(source) {
  return zipEntries(await bytesOf(source));
}

/**
 * The same as readZip, for bytes already in hand. Synchronous, because it only reads the
 * central directory: a workbook's declared sizes are checked before SheetJS inflates it (#596).
 * @param {Uint8Array} bytes
 * @returns {{ entries: ZipEntry[] }}
 */
export function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length >= 22 ? findEnd(view) : -1;
  if (end < 0) throw userError('it is not a zip file');
  const count = view.getUint16(end + 10, true);
  const cdSize = view.getUint32(end + 12, true);
  const cdOffset = view.getUint32(end + 16, true);
  if ((end >= 20 && view.getUint32(end - 20, true) === ZIP64_LOCATOR) || count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw userError('it is a ZIP64 zip (made for files over 4 GB), which MicrobeTrace does not open');
  }
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0 || view.getUint16(end + 8, true) !== count) {
    throw userError('it is one part of a zip split into several files, which MicrobeTrace does not open');
  }
  if (cdOffset + cdSize > end) throw damaged();

  /** @type {Array<ZipEntry & { local: number, dataStart: number, dataEnd: number }>} */
  const entries = [];
  let at = cdOffset;
  for (let i = 0; i < count; i++) {
    if (at + 46 > cdOffset + cdSize || view.getUint32(at, true) !== CENTRAL) throw damaged();
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const compressedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const next = at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    if (next > cdOffset + cdSize) throw damaged();
    if (compressedSize === 0xffffffff || size === 0xffffffff || local === 0xffffffff) {
      throw userError('it is a ZIP64 zip (made for files over 4 GB), which MicrobeTrace does not open');
    }
    // Names without the UTF-8 flag are meant to be code page 437, but the tools that leave it
    // off mostly write UTF-8 anyway, and a name is only shown and matched by its extension
    const name = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at = next;

    // The entry's data follows its local header, which repeats the name and has its own extra field
    if (local + 30 > cdOffset || view.getUint32(local, true) !== LOCAL) throw damaged();
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) throw damaged();

    const read = async () => {
      if (flags & 1) throw userError('a file inside it is encrypted');
      if (size > MAX_ZIP_ENTRY_BYTES) throw userError('a file inside it is too big to open');
      const data = bytes.subarray(dataStart, dataEnd);
      let out;
      if (method === STORED) {
        if (compressedSize !== size) throw damaged();
        out = data.slice();
      } else if (method === DEFLATED) {
        if (typeof DecompressionStream === 'undefined') throw userError('this browser cannot unzip files');
        try {
          // A file that inflates past its declared size is stopped there, not when it runs out
          out = await drain(data, new DecompressionStream('deflate-raw'), size, () => damaged());
        } catch {
          throw damaged();
        }
      } else {
        throw userError('a file inside it is compressed in a way MicrobeTrace cannot read (only stored and deflated files are read)');
      }
      if (out.length !== size || crc32(out) !== crc) throw damaged();
      return out;
    };
    entries.push({
      name, dir: name.endsWith('/'), size, compressedSize, local, dataStart, dataEnd,
      bytes: read,
      text: async () => new TextDecoder().decode(await read())
    });
  }
  if (at !== cdOffset + cdSize) throw damaged();

  // No two entries may share bytes: that is how a small zip is made to inflate to gigabytes
  const byPlace = entries.slice().sort((a, b) => a.local - b.local);
  for (let i = 1; i < byPlace.length; i++) {
    if (byPlace[i].local < byPlace[i - 1].dataEnd) throw damaged();
  }
  return { entries: entries.map(({ name, dir, size, compressedSize, bytes, text }) => ({ name, dir, size, compressedSize, bytes, text })) };
}

// The date and time in the form zip headers keep them (local time, to two seconds)
function dosDateTime(date = new Date()) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  };
}

const tooLarge = () => userError('The files are too large to put in one .zip.', { tooLarge: true });

/**
 * A zip of the files given, each deflated unless that would not make it smaller. Names are
 * written as UTF-8 and flagged so.
 * @param {Array<[string, string | Uint8Array | ArrayBuffer | Blob]>} files
 * @returns {Promise<Blob>}
 */
export async function makeZip(files) {
  if (files.length >= 0xffff) throw tooLarge();
  const { time, day } = dosDateTime();
  // (Typed loosely: TypeScript's BlobPart takes no Uint8Array whose buffer might be shared)
  /** @type {any[]} */
  const parts = [];
  /** @type {any[]} */
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = typeof content === 'string' ? new TextEncoder().encode(content) : await bytesOf(content);
    const nameBytes = new TextEncoder().encode(name);
    if (data.length >= 0xffffffff || nameBytes.length > 0xffff) throw tooLarge();
    const crc = crc32(data);
    let method = STORED, body = data;
    if (typeof CompressionStream !== 'undefined' && data.length) {
      const deflated = await drain(data, new CompressionStream('deflate-raw'), Infinity);
      if (deflated.length < data.length) { method = DEFLATED; body = deflated; }
    }
    if (offset + 30 + nameBytes.length + body.length >= 0xffffffff) throw tooLarge();

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, LOCAL, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, UTF8_NAMES, true);
    local.setUint16(8, method, true);
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(local.buffer, nameBytes, body);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, CENTRAL, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, UTF8_NAMES, true);
    entry.setUint16(10, method, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, day, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, body.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const cdSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
