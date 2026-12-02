// @ts-check
// Sequences packed into one SharedArrayBuffer, for the distance workers to read in place (#481).
//
// MT.computeLinks splits the rows of the distance matrix across up to 8 workers, and each needs
// every sequence. Posted as strings, each worker gets its own structured-clone copy, which the
// page's thread makes one after another as it posts: memory and time that grow with the number
// of cores. Where the page is cross-origin isolated (server.js sends COOP and COEP, and the service
// worker adds them where the host can't), the sequences are written once, as UTF-8, into one
// SharedArrayBuffer that every worker reads; elsewhere they are posted as strings, as before.
//
// The packed form is { bytes, offsets }: sequence i is bytes[offsets[i], offsets[i + 1]), and
// both arrays are views of SharedArrayBuffers. A worker turns it back into strings with
// unpackSequences (bx-distance-models takes strings), and sequencesOf takes either form.
//
// UTF-8 is what bx-distance-models encodes a string to anyway (wasm-bindgen's TextEncoder), so a
// lone surrogate, which TextEncoder writes as U+FFFD, reads the same either way.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * @typedef {{ bytes: Uint8Array, offsets: Uint32Array }} PackedSequences
 */

// Whether a page (or a worker) can share memory with its workers: only when cross-origin isolated
/** @param {any} [env] */
export const canShare = (env = globalThis) => !!(env && env.crossOriginIsolated) && typeof SharedArrayBuffer === 'function';

/**
 * Packs `seqs` (strings) into `Buffer`s (SharedArrayBuffer by default; a test may pass ArrayBuffer),
 * or gives null when they don't fit (past 4 GB, which the offsets can't address).
 * @param {string[]} seqs
 * @param {any} [Buffer]
 * @returns {PackedSequences | null}
 */
export function packSequences(seqs, Buffer = SharedArrayBuffer) {
  const n = seqs.length;
  // Sized for one byte a character, which DNA and protein are. A sequence with other characters
  // takes more, and is found when it doesn't fit; the buffer is then sized exactly.
  // Chromium's TextEncoder won't write into shared memory, so each sequence is encoded into a
  // scratch buffer of its own (up to 3 bytes a UTF-16 unit) and copied in.
  let size = 0, longest = 0;
  for (let i = 0; i < n; i++) {
    const length = (seqs[i] || '').length;
    size += length;
    if (length > longest) longest = length;
  }
  const scratch = new Uint8Array(3 * longest);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (size > 0xffffffff) return null;
    const bytes = new Uint8Array(new Buffer(size));
    const offsets = new Uint32Array(new Buffer(4 * (n + 1)));
    let at = 0, exact = 0, fits = true;
    for (let i = 0; i < n; i++) {
      offsets[i] = at;
      const { written } = encoder.encodeInto(seqs[i] || '', scratch);
      exact += written;
      if (!fits || at + written > size) { fits = false; continue; }
      bytes.set(scratch.subarray(0, written), at);
      at += written;
    }
    if (fits) {
      offsets[n] = at;
      return { bytes, offsets };
    }
    size = exact;
  }
  return null;
}

/**
 * The strings packSequences packed
 * @param {PackedSequences} packed
 * @returns {string[]}
 */
export function unpackSequences({ bytes, offsets }) {
  const n = offsets.length - 1, seqs = new Array(Math.max(0, n));
  // TextDecoder won't read a SharedArrayBuffer's view, so each sequence is copied out (slice) first
  for (let i = 0; i < n; i++) seqs[i] = decoder.decode(bytes.slice(offsets[i], offsets[i + 1]));
  return seqs;
}

// The sequences a worker was given, as strings, whether posted as strings or packed
/** @param {string[] | PackedSequences} seqs */
export const sequencesOf = seqs => Array.isArray(seqs) ? seqs : unpackSequences(seqs);

/**
 * What to post to each of several workers for `seqs`: packed into shared memory where `env` is
 * cross-origin isolated, and otherwise the strings themselves (each worker gets a copy, as before)
 * @param {string[]} seqs
 * @param {any} [env]
 * @returns {string[] | PackedSequences}
 */
export function shareSequences(seqs, env = globalThis) {
  if (!canShare(env)) return seqs;
  try {
    return packSequences(seqs) || seqs;
  } catch {
    // (A SharedArrayBuffer that can't be had, out of memory: post the strings, as before)
    return seqs;
  }
}

// Allele profiles in shared memory (#500). encodeProfiles (src/alleles.js) gives typed arrays
// that alleleDistances reads as they are, so unlike sequences nothing is decoded in the worker:
// each array is copied once into a SharedArrayBuffer and every worker reads those views.
const PROFILE_ARRAYS = ['words', 'called', 'missing', 'missingStart'];

/**
 * What to post to each of several workers for an encoded `profile`: its arrays in shared memory
 * where `env` is cross-origin isolated, and otherwise the profile itself (each worker gets a copy)
 * @param {any} profile
 * @param {any} [env]
 * @returns {any}
 */
export function shareProfile(profile, env = globalThis) {
  if (!profile || !canShare(env)) return profile;
  try {
    const shared = Object.assign({}, profile);
    for (const key of PROFILE_ARRAYS) {
      const from = profile[key];
      if (!from || from.buffer instanceof SharedArrayBuffer) continue;
      const to = new from.constructor(new SharedArrayBuffer(from.byteLength));
      to.set(from);
      shared[key] = to;
    }
    return shared;
  } catch {
    // (A SharedArrayBuffer that can't be had, out of memory: post the profile, as before)
    return profile;
  }
}
