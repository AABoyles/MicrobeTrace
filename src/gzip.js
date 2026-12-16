// @ts-check
// gzip with the browser's own streams (#483). CompressionStream and DecompressionStream
// have been in every major browser since 2023, so a compressed session or stash needs no
// library: saving no longer loads the spreadsheet bundle that carried JSZip.
//
// Reading is capped: bytes are counted as the stream produces them and it is cancelled past
// the limit, so a gzip bomb (a few kilobytes that inflate to gigabytes) is stopped after
// the limit's worth, not after it has frozen the page (compare src/zip-limits.js, #404).
import { MAX_ZIP_ENTRY_BYTES } from './zip-limits.js';

export const MAX_GZIP_BYTES = MAX_ZIP_ENTRY_BYTES;

/** @param {ArrayLike<number> | null | undefined} bytes */
export const isGzip = bytes => !!bytes && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

// An error whose message is meant for the user
const userError = message => Object.assign(new Error(message), { forUser: true });

const megabytes = n => Math.round(n / (1024 * 1024)) + ' MB';

/**
 * Runs a source through a stream and joins what comes out, stopping past the limit. Also used
 * for the entries of a zip (src/zip.js, #564), which says why it stopped in its own words.
 * @param {any} source what to run through the stream (text, bytes or a Blob)
 * @param {any} transform
 * @param {number} limit
 * @param {(limit: number) => Error} [tooBig] the error to throw past the limit
 * @returns {Promise<Uint8Array>}
 */
export async function drain(source, transform, limit, tooBig = limit => userError('it would be more than ' + megabytes(limit) + ' once unzipped, which is more than MicrobeTrace opens')) {
  const reader = new Blob([source]).stream().pipeThrough(transform).getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw tooBig(limit);
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

// The gzip of some text or bytes
/** @param {string | Uint8Array} data */
export function gzip(data) {
  if (typeof CompressionStream === 'undefined') return Promise.reject(userError('this browser cannot compress files'));
  return drain(data, new CompressionStream('gzip'), Infinity);
}

// The bytes inside a gzip, or an error for the user (marked forUser) saying why not
/** @param {Blob | Uint8Array} source */
export async function gunzip(source, limit = MAX_GZIP_BYTES) {
  if (typeof DecompressionStream === 'undefined') throw userError('this browser cannot unzip gzip files');
  try {
    return await drain(source, new DecompressionStream('gzip'), limit);
  } catch (error) {
    if (error && /** @type {any} */ (error).forUser) throw error;
    throw userError('it is not a readable gzip file');
  }
}

/** @param {Blob | Uint8Array} source */
export async function gunzipText(source, limit = MAX_GZIP_BYTES) {
  return new TextDecoder().decode(await gunzip(source, limit));
}
