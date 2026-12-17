// @ts-check
// A zip's central directory, read without inflating anything (#596). It is a module of its own
// so that the workbook check in src/formats/shared.js, which runs before SheetJS reads an .xlsx,
// doesn't bring the rest of src/zip.js into every page load: the zip reader and writer load on
// first use. Everything in it is hostile (#404): offsets are checked to lie inside the file and
// entries not to overlap, as a zip whose entries share their data can inflate to far more than
// its size suggests. ZIP64 and split zips are refused in plain words.

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;

// An error whose message is meant for the user, phrased to follow '"name" could not be opened: '
/** @param {string} message */
export const userError = (message, extra = {}) => Object.assign(new Error(message), { forUser: true }, extra);
export const damaged = () => userError('it is not a readable zip file, or it is damaged');

/**
 * @typedef {object} ZipRecord
 * @property {string} name the path inside the zip
 * @property {boolean} dir
 * @property {number} size the uncompressed size the zip declares
 * @property {number} compressedSize
 * @property {number} flags
 * @property {number} method
 * @property {number} crc
 * @property {number} local
 * @property {number} dataStart
 * @property {number} dataEnd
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
 * The records of a zip's central directory, checked but not inflated. Throws an error marked
 * forUser when it is not a zip that can be read.
 * @param {Uint8Array} bytes
 * @returns {ZipRecord[]}
 */
export function zipDirectory(bytes) {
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

  /** @type {ZipRecord[]} */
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

    entries.push({ name, dir: name.endsWith('/'), size, compressedSize, flags, method, crc, local, dataStart, dataEnd });
  }
  if (at !== cdOffset + cdSize) throw damaged();

  // No two entries may share bytes: that is how a small zip is made to inflate to gigabytes
  const byPlace = entries.slice().sort((a, b) => a.local - b.local);
  for (let i = 1; i < byPlace.length; i++) {
    if (byPlace[i].local < byPlace[i - 1].dataEnd) throw damaged();
  }
  return entries;
}
