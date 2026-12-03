// @ts-check
// Limits on what a .zip may inflate to (#404). A zip a few kilobytes long can declare, and
// produce, gigabytes of text, so every entry's declared uncompressed size and their running total
// are checked against a cap before any entry is read. JSZip itself fails an entry whose real
// size differs from the declared one, so a zip that lies about its size is refused too, though
// only after inflating; the declared size is what stops the honest bomb early.
import * as intl from './format.js';

export const MAX_ZIP_ENTRY_BYTES = 256 * 1024 * 1024;
export const MAX_ZIP_TOTAL_BYTES = 512 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 10000;

const megabytes = n => Math.round(n / (1024 * 1024)) + ' MB';

// The declared uncompressed size of a JSZip entry (it is not in JSZip's public API)
export function declaredSize(entry) {
  const size = entry && entry._data && entry._data.uncompressedSize;
  return typeof size === 'number' && size >= 0 ? size : NaN;
}

// A plain-English reason the entries are too big to read, or null when they are fine. An entry
// whose size cannot be told is refused, since the cap could not be kept.
export function zipProblem(name, entries, limits = {}) {
  const { entry = MAX_ZIP_ENTRY_BYTES, total = MAX_ZIP_TOTAL_BYTES, count = MAX_ZIP_ENTRIES } = limits;
  if (entries.length > count) return '"' + name + '" has too many files in it (' + intl.count(entries.length) + '; at most ' + intl.count(count) + ').';
  let sum = 0;
  for (const e of entries) {
    const size = declaredSize(e);
    if (isNaN(size)) return '"' + name + '" could not be opened safely, because the size of a file inside it is not known.';
    if (size > entry) return '"' + name + '" was not opened: a file inside it would be ' + megabytes(size) + ' unzipped, and the limit is ' + megabytes(entry) + '.';
    sum += size;
    if (sum > total) return '"' + name + '" was not opened: its files would be more than ' + megabytes(total) + ' unzipped.';
  }
  return null;
}
