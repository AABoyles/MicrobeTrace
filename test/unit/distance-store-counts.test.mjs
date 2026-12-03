// Count metrics kept as 16-bit integers (#501): the scan of an integer file finds exactly the pairs
// the Float32 file does, between any two thresholds, with NaN and Infinity as reserved codes; the
// writer falls back to Float32 for what isn't a count; and manifests without `encodings` still read.
import test from 'node:test';
import assert from 'node:assert';
import {
  ENCODINGS, U16_MAX_COUNT, encodeCounts, encodingOf, manifestText, parseManifest, sliceName, scanChunk, scanCounts, writeRows, pairsIn
} from '../../src/distance-store.js';
import { scanFile } from '../../workers/distance-cache.js';

const bytesOf = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
const pairsOf = found => Array.from(found.distance, (d, k) => [found.source[k], found.target[k], d]);

// A deterministic spread of counts, with the odd NaN and Infinity
function counts(length, seed = 7) {
  let x = seed;
  const next = () => (x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  return Float32Array.from({ length }, () => {
    const r = next();
    return r < 0.03 ? NaN : r < 0.06 ? Infinity : Math.floor(next() * next() * 60);
  });
}

test('an integer file gives the scan results of the Float32 file between any two thresholds, NaN and Infinity included', async () => {
  const n = 40, all = counts(pairsIn(n, 0, n));
  const ints = encodeCounts(all);
  assert.ok(ints instanceof Uint16Array);
  const lows = [-Infinity, -1, 0, 0.5, 1, 3, 3.0000001, 7.9999999, 12, 59, 59.5, 60, 1e6, Infinity];
  const highs = [-Infinity, -1, 0, 0.5, 2, 3, 12.5, 59, 60, 1e5, 1e9, Infinity];
  const floats = new Blob([bytesOf(all)]), packed = new Blob([bytesOf(ints)]);
  let compared = 0;
  for (const low of lows) for (const high of highs) {
    const where = { n, rowStart: 0, rowEnd: n, low, high };
    const a = pairsOf(await scanFile(floats, where)), b = pairsOf(await scanFile(packed, { ...where, encoding: 'u16' }));
    assert.deepStrictEqual(b, a, `[${low}, ${high}]`);
    compared++;
  }
  assert.strictEqual(compared, lows.length * highs.length);
  // (The data does hold Infinity, so the comparison above covers it)
  assert.ok(pairsOf(await scanFile(packed, { n, rowStart: 0, rowEnd: n, low: 0, high: Infinity, encoding: 'u16' })).some(p => p[2] === Infinity));
  // A run of rows from the middle, and chunk by chunk with the place carried
  const start = pairsIn(n, 0, 10), count = pairsIn(n, 10, 25);
  const part = { n, rowStart: 10, rowEnd: 25, low: 2, high: 20 };
  assert.deepStrictEqual(
    pairsOf(await scanFile(new Blob([bytesOf(ints.subarray(start, start + count))]), { ...part, encoding: 'u16' })),
    pairsOf(await scanFile(new Blob([bytesOf(all.subarray(start, start + count))]), part)));
  const a = { source: [], target: [], distance: [] }, b = { source: [], target: [], distance: [] };
  const ca = { i: 0, j: 1 }, cb = { i: 0, j: 1 };
  for (let k = 0; k < all.length; k += 101) {
    scanChunk(all.subarray(k, k + 101), ca, n, 1, 30, a);
    scanCounts(ints.subarray(k, k + 101), cb, n, 1, 30, b);
  }
  assert.deepStrictEqual(b, a);
  // A file of the wrong size is missing, and so is an encoding that doesn't exist
  assert.strictEqual(await scanFile(new Blob([bytesOf(ints)]), { n, rowStart: 0, rowEnd: n, low: 0, high: 1 }), null);
  assert.strictEqual(await scanFile(packed, { n, rowStart: 0, rowEnd: n, low: 0, high: 1, encoding: 'u8' }), null);
});

test('the integer codes: the top two are NaN and Infinity, and what is not a count is not encoded', () => {
  assert.strictEqual(ENCODINGS.u16.nan, 0xFFFF);
  assert.strictEqual(ENCODINGS.u16.infinity, 0xFFFE);
  assert.strictEqual(U16_MAX_COUNT, 0xFFFD);
  assert.deepStrictEqual(Array.from(encodeCounts(Float32Array.of(0, 1, 65533, NaN, Infinity))), [0, 1, 65533, 0xFFFF, 0xFFFE]);
  // The highest count and the codes are told apart on the way back
  const found = { source: [], target: [], distance: [] };
  scanCounts(Uint16Array.of(65533, 0xFFFE, 0xFFFF), { i: 0, j: 1 }, 3, -Infinity, Infinity, found);
  assert.deepStrictEqual(found.distance, [65533, Infinity]);
  const finite = { source: [], target: [], distance: [] };
  scanCounts(Uint16Array.of(65533, 0xFFFE, 0xFFFF), { i: 0, j: 1 }, 3, 0, 1e9, finite);
  assert.deepStrictEqual(finite.distance, [65533]);
  for (const bad of [65534, 65536, 1e9, 0.5, -1, -Infinity]) assert.strictEqual(encodeCounts(Float32Array.of(1, bad)), null, String(bad));
});

// A fake directory of sync access handles, as a worker has, that keeps what is written
function fakeDirectory() {
  const files = new Map();
  return {
    files,
    async getFileHandle(name) {
      if (!files.has(name)) files.set(name, { bytes: new Uint8Array(0) });
      const file = files.get(name);
      return {
        async createSyncAccessHandle() {
          return {
            truncate(size) { file.bytes = file.bytes.slice(0, size); },
            write(data, { at }) {
              const src = bytesOf(data);
              if (at + src.length > file.bytes.length) { const grown = new Uint8Array(at + src.length); grown.set(file.bytes); file.bytes = grown; }
              file.bytes.set(src, at);
              return src.length;
            },
            flush() {}, close() {}
          };
        }
      };
    },
    async removeEntry(name) { files.delete(name); }
  };
}

test('the writer keeps a count metric as integers, and Float32 for another metric, a long limit or a value that is no count', async () => {
  const n = 9, rows = pairsIn(n, 0, n);
  const some = counts(rows), other = Float32Array.from(some, v => v / 7);
  const compute = () => [some, other];
  const name = sliceName('sha256-x', 'snps', 0, n), packed = name.replace(/\.f32$/, '.u16');
  const run = async (extra) => {
    const directory = fakeDirectory();
    const result = await writeRows(directory, [name, 'b.f32'], { n, rowStart: 0, rowEnd: n, ...extra }, compute);
    return { directory, result };
  };
  // A count metric and a float metric in one job
  let { directory, result } = await run({ counts: [true, false], limit: 2100 });
  assert.deepStrictEqual(result, { stored: true, encodings: ['u16', 'f32'] });
  assert.deepStrictEqual([...directory.files.keys()].sort(), ['b.f32', packed]);
  assert.strictEqual(directory.files.get(packed).bytes.length, 2 * rows);
  assert.strictEqual(directory.files.get('b.f32').bytes.length, 4 * rows);
  // The integers read back as the Float32 values do
  const there = pairsOf(await scanFile(new Blob([directory.files.get(packed).bytes]), { n, rowStart: 0, rowEnd: n, low: -Infinity, high: Infinity, encoding: 'u16' }));
  const here = pairsOf(await scanFile(new Blob([bytesOf(some)]), { n, rowStart: 0, rowEnd: n, low: -Infinity, high: Infinity }));
  assert.deepStrictEqual(there, here);
  // Counts that can pass 65,533 stay Float32, as does a metric not marked a count
  ({ result, directory } = await run({ counts: [true, false], limit: 70000 }));
  assert.deepStrictEqual(result.encodings, ['f32', 'f32']);
  assert.ok(directory.files.has(name));
  ({ result } = await run({ limit: 2100 }));
  assert.deepStrictEqual(result.encodings, ['f32', 'f32']);
  // A fractional "count" (an averaged ambiguity mode might give one) is written again as Float32, with no integer file left
  ({ result, directory } = await run({ counts: [true, true], limit: 2100 }));
  assert.deepStrictEqual(result.encodings, ['u16', 'f32']);
  assert.deepStrictEqual([...directory.files.keys()].sort(), ['b.f32', packed]);
  assert.strictEqual(directory.files.get('b.f32').bytes.length, 4 * rows);
  assert.ok(!directory.files.has('b.u16'));
});

test('a manifest says each run\'s encoding, and one without it is all Float32', () => {
  const old = JSON.stringify({ format: 'microbetrace-distances', version: 1, metric: 'snps', n: 10, splits: [0, 4, 10] });
  const read = parseManifest(old, 'snps', 10);
  assert.deepStrictEqual(read, { metric: 'snps', n: 10, splits: [0, 4, 10] });
  assert.strictEqual(encodingOf(read, 0), 'f32');
  assert.strictEqual(encodingOf(read, 1), 'f32');
  const text = manifestText({ metric: 'snps', n: 10, splits: [0, 4, 10], encodings: ['u16', 'f32'] });
  const mixed = parseManifest(text, 'snps', 10);
  assert.deepStrictEqual(mixed.encodings, ['u16', 'f32']);
  assert.strictEqual(encodingOf(mixed, 0), 'u16');
  assert.strictEqual(encodingOf(mixed, 1), 'f32');
  // All Float32 is written as before, so older pages read it
  assert.strictEqual(manifestText({ metric: 'snps', n: 10, splits: [0, 4, 10], encodings: ['f32', 'f32'] }), old);
  // A manifest that names an encoding we don't have, or the wrong number, is not read
  const bad = encodings => JSON.stringify({ format: 'microbetrace-distances', version: 1, metric: 'snps', n: 10, splits: [0, 4, 10], encodings });
  for (const e of [['u16'], ['u16', 'u8'], 'u16', [1, 2], null]) assert.strictEqual(parseManifest(bad(e), 'snps', 10), null);
  assert.strictEqual(sliceName('sha256-x', 'snps', 0, 4, 'u16'), 'sha256-x.snps.0-4.u16');
  assert.strictEqual(sliceName('sha256-x', 'snps', 0, 4), 'sha256-x.snps.0-4.f32');
});
