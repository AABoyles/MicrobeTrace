// @ts-check
import { serve } from './serve.js';
import { openStore } from '../src/opfs-store.js';
import { SUBDIRECTORY, ENCODINGS, isEncoding, cacheKey, scanChunk, scanCounts, runBytes, pairsIn } from '../src/distance-store.js';

// The distances kept on disk (#468; see src/distance-store.js). One job per message:
// - { op: 'key', seqs, mode, fraction }: the name the files of those distances have, as
//   { name }. Hashing every sequence is done here, off the page's thread. Allele profiles'
//   are { op: 'key', kind: 'profiles', profile, missing, minShared } (#305).
// - { op: 'scan', file, encoding, n, rowStart, rowEnd, low, high }: the pairs of the file (rows
//   [rowStart, rowEnd) of an n-row triangle) with a distance in [fround(low), high], as
//   { source, target, distance } (rows i < j), or { missing: true } when the file is gone
//   or short (the browser cleared it, or a write was cut short). `encoding` is 'f32' (the
//   default) or 'u16', whole counts as 16-bit integers (#501).

// Distances read at a time (16 MB), so a file of hundreds of MB is never in memory whole
const CHUNK = 1 << 22;

// file is a File (or any Blob): read in chunks with slice, which takes no lock, so it
// can be read while nothing writes it
export async function scanFile(file, { n, rowStart, rowEnd, low, high, encoding = 'f32' }) {
  if (!isEncoding(encoding)) return null;
  const pairs = pairsIn(n, rowStart, rowEnd), size = ENCODINGS[encoding].bytes;
  if (file.size !== runBytes(n, rowStart, rowEnd, encoding)) return null;
  const out = { source: [], target: [], distance: [] };
  const cursor = { i: rowStart, j: rowStart + 1 };
  for (let at = 0; at < pairs; at += CHUNK) {
    const end = Math.min(pairs, at + CHUNK);
    const buffer = await file.slice(size * at, size * end).arrayBuffer();
    if (encoding === 'u16') {
      const values = new Uint16Array(buffer);
      if (values.length !== end - at) return null;
      scanCounts(values, cursor, n, low, high, out);
    } else {
      const values = new Float32Array(buffer);
      if (values.length !== end - at) return null;
      scanChunk(values, cursor, n, low, high, out);
    }
  }
  return { source: Uint32Array.from(out.source), target: Uint32Array.from(out.target), distance: Float32Array.from(out.distance) };
}

export async function handle(data, post) {
  if (data.op === 'key') {
    post({ name: await cacheKey(data) });
    return;
  }
  let file = null;
  try {
    const store = await openStore(SUBDIRECTORY);
    file = await (await store.directory.getFileHandle(data.file)).getFile();
  } catch (error) {
    if (!error || (error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError')) throw error;
  }
  const found = file && await scanFile(file, data);
  if (!found) return post({ missing: true });
  post(found, [found.source.buffer, found.target.buffer, found.distance.buffer]);
}

serve(handle);
