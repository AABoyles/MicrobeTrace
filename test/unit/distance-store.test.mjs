// Every pairwise distance kept on disk (#468): the files' names and manifests, the scan that
// finds the pairs between two thresholds (NaN and Infinity as computeLinks treats them), the
// worker that writes a run of rows through a sync access handle, the trimming, and the
// session's reference to the files, checked as loaded data.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cacheKey, cacheText, sliceName, manifestName, manifestText, parseManifest, entryOf, pairsIn, scanChunk, trimEntries
} from '../../src/distance-store.js';
import { scanFile } from '../../workers/distance-cache.js';
import { load, storeDistances, computeLinks } from '../../workers/compute-links.js';
import { MTSessionFormat } from '../../src/session-format.js';
import { db } from '../../src/db.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

// The upper triangle of n rows as Float32, with pair (i, j) at its place
const triangle = (n, value) => {
  const out = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out.push(value(i, j));
  return Float32Array.from(out);
};
const pairsOf = found => Array.from(found.distance, (d, k) => [found.source[k], found.target[k], d]);

test('a file of a run of rows gives back the pairs between two thresholds, NaN never and Infinity only below an infinite end', async () => {
  const n = 6;
  const special = { '0,3': NaN, '1,4': Infinity, '2,5': 0.02 };
  const all = triangle(n, (i, j) => special[i + ',' + j] ?? (i + j) / 100);
  // Rows [2, 4) of the six: pairs (2,3) (2,4) (2,5) (3,4) (3,5)
  const start = pairsIn(n, 0, 2), count = pairsIn(n, 2, 4);
  assert.strictEqual(count, 5);
  const file = new Blob([all.slice(start, start + count)]);
  const found = await scanFile(file, { n, rowStart: 2, rowEnd: 4, low: 0.05, high: 0.071 });
  assert.deepStrictEqual(pairsOf(found), [[2, 3, Math.fround(0.05)], [2, 4, Math.fround(0.06)], [3, 4, Math.fround(0.07)]]);
  // The whole triangle at once, from nothing: NaN is never in, Infinity only below Infinity
  const whole = new Blob([all]);
  const upTo = await scanFile(whole, { n, rowStart: 0, rowEnd: n, low: -Infinity, high: 0.03 });
  assert.deepStrictEqual(pairsOf(upTo).map(([i, j]) => [i, j]), [[0, 1], [0, 2], [1, 2], [2, 5]]);
  const everything = await scanFile(whole, { n, rowStart: 0, rowEnd: n, low: -Infinity, high: Infinity });
  assert.strictEqual(everything.distance.length, n * (n - 1) / 2 - 1);
  assert.ok(pairsOf(everything).some(([i, j, d]) => i === 1 && j === 4 && d === Infinity));
  // A short file (cut off, or cleared) is missing, not read as far as it goes
  assert.strictEqual(await scanFile(new Blob([all.slice(0, 3)]), { n, rowStart: 0, rowEnd: n, low: 0, high: 1 }), null);
});

test('the scan carries its place across chunks, and its low end takes in a pair whose Float32 copy rounds down to it', () => {
  const n = 5, all = triangle(n, (i, j) => i * 10 + j);
  const out = { source: [], target: [], distance: [] }, cursor = { i: 0, j: 1 };
  scanChunk(all.subarray(0, 3), cursor, n, -Infinity, Infinity, out);
  assert.deepStrictEqual(cursor, { i: 0, j: 4 });
  scanChunk(all.subarray(3), cursor, n, -Infinity, Infinity, out);
  assert.deepStrictEqual(out.distance, Array.from(all));
  assert.deepStrictEqual(out.source.map((i, k) => i * 10 + out.target[k]), Array.from(all));
  // 0.015 as kept (64-bit, at or under the threshold) may be stored as a Float32 just above it
  const near = { source: [], target: [], distance: [] };
  scanChunk(Float32Array.of(0.015, 0.0151), { i: 0, j: 1 }, 3, 0.015, 0.02, near);
  assert.strictEqual(near.distance.length, 2);
});

test('names, manifests and the cache key', async () => {
  const name = await cacheKey({ seqs: ['ACGT', 'ACGA'], mode: 'skip', fraction: 0.05 });
  assert.match(name, /^sha256-[0-9a-f]{64}$/);
  // What decides the distances: the sequences in order, the mode, and -g's fraction only for -g
  assert.notStrictEqual(await cacheKey({ seqs: ['ACGA', 'ACGT'], mode: 'skip', fraction: 0.05 }), name);
  assert.notStrictEqual(await cacheKey({ seqs: ['ACGT', 'ACGA'], mode: 'resolve', fraction: 0.05 }), name);
  assert.strictEqual(await cacheKey({ seqs: ['ACGT', 'ACGA'], mode: 'skip', fraction: 0.5 }), name);
  assert.notStrictEqual(cacheText({ seqs: ['A'], mode: 'hivtrace-g', fraction: 0.05 }), cacheText({ seqs: ['A'], mode: 'hivtrace-g', fraction: 0.5 }));
  assert.strictEqual(entryOf(sliceName(name, 'tn93', 0, 10)), name + '.tn93');
  assert.strictEqual(entryOf(manifestName(name, 'snps')), name + '.snps');
  assert.strictEqual(entryOf('other.json'), null);
  const text = manifestText({ metric: 'tn93', n: 10, splits: [0, 3, 10] });
  assert.deepStrictEqual(parseManifest(text, 'tn93', 10), { metric: 'tn93', n: 10, splits: [0, 3, 10] });
  assert.strictEqual(parseManifest(text, 'snps', 10), null);
  assert.strictEqual(parseManifest(text, 'tn93', 11), null);
  assert.strictEqual(parseManifest(manifestText({ metric: 'tn93', n: 10, splits: [0, 5, 3, 10] }), 'tn93', 10), null);
  assert.strictEqual(parseManifest('not json', 'tn93', 10), null);
});

// A fake file with a sync access handle, as a worker has
function fakeSyncFile() {
  const file = { bytes: new Uint8Array(0) };
  file.handle = {
    async createSyncAccessHandle() {
      return {
        truncate(size) { file.bytes = file.bytes.slice(0, size); },
        write(data, { at }) {
          const src = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          if (at + src.length > file.bytes.length) { const grown = new Uint8Array(at + src.length); grown.set(file.bytes); file.bytes = grown; }
          file.bytes.set(src, at);
          return src.length;
        },
        flush() {}, close() { file.closed = true; }
      };
    }
  };
  return file;
}

test('a worker writes its run of rows, per metric, as computing every pair gives them', async () => {
  await load(fs.readFileSync(path.join(root, 'vendor/bx_distance_models_bg.wasm')));
  const seqs = ['ACGTACGTAC', 'ACGTACGTAA', 'ACGAACGTAC', 'TCGTACGTAC', '----------'];
  const files = new Map();
  const directory = { async getFileHandle(name) { if (!files.has(name)) files.set(name, fakeSyncFile()); return files.get(name).handle; } };
  const message = { seqs, metrics: ['tn93', 'snps'], mode: 'skip', fraction: 0.05, rowStart: 1, rowEnd: 4, files: ['a', 'b'] };
  assert.deepStrictEqual(await storeDistances(message, directory), { stored: true, encodings: ['f32', 'f32'] });
  const expected = computeLinks({ seqs, metrics: ['tn93', 'snps'], mode: 'skip', rowStart: 1, rowEnd: 4 });
  ['a', 'b'].forEach((f, m) => {
    const got = new Float32Array(files.get(f).bytes.buffer);
    assert.strictEqual(got.length, pairsIn(seqs.length, 1, 4));
    assert.ok(files.get(f).closed);
    // (Object.is, so NaN for the gap-only sequence matches NaN)
    Array.from(expected[m].distances).forEach((d, k) => assert.ok(Object.is(got[k], d), `${f}[${k}]: ${got[k]} vs ${d}`));
  });
  assert.ok(Array.from(new Float32Array(files.get('a').bytes.buffer)).some(Number.isNaN));
  // Without sync access handles (not a worker, or an older browser): as before #468
  const plain = { async getFileHandle() { return {}; } };
  assert.strictEqual((await storeDistances(message, plain)).reason, 'unsupported');
  // A full disk says so
  const full = { async getFileHandle() { return { async createSyncAccessHandle() { return { truncate() {}, write() { return 0; }, flush() {}, close() {} }; } }; } };
  assert.strictEqual((await storeDistances(message, full)).reason, 'quota');
});

test('trimming removes whole entries, least recently used first, and runs cut short', async () => {
  const name = n => 'sha256-' + String(n).repeat(64);
  const files = [
    { name: sliceName(name(1), 'tn93', 0, 2), size: 40, lastModified: 1 },
    { name: sliceName(name(1), 'tn93', 2, 4), size: 40, lastModified: 2 },
    { name: manifestName(name(1), 'tn93'), size: 1, lastModified: 9 }, // used last
    { name: sliceName(name(2), 'tn93', 0, 4), size: 80, lastModified: 3 },
    { name: manifestName(name(2), 'tn93'), size: 1, lastModified: 4 },
    { name: sliceName(name(3), 'tn93', 0, 4), size: 80, lastModified: 5 }, // no manifest
    { name: sliceName(name(4), 'tn93', 0, 4), size: 80, lastModified: 6 }, // being written
    { name: 'stranger.txt', size: 1000, lastModified: 0 }
  ];
  const removed = [];
  const store = { list: async () => files.filter(f => !removed.includes(f.name)), remove: async f => { removed.push(f); } };
  const gone = await trimEntries(store, 170, new Set([name(4) + '.tn93']));
  assert.deepStrictEqual(gone, [name(3) + '.tn93', name(2) + '.tn93']);
  assert.ok(!removed.includes('stranger.txt'));
});

test('a session\'s reference to its stored distances is checked as loaded data', () => {
  const session = distanceCache => ({ data: { nodes: [], links: [] }, distanceCache });
  const good = { name: 'sha256-' + 'a'.repeat(64), ids: ['a', 'b'], mode: 'skip', fraction: 0.05, metrics: ['tn93'] };
  assert.ok(MTSessionFormat.validate(session(good)).ok);
  assert.ok(MTSessionFormat.validate(session({ ...good, fraction: null })).ok);
  assert.ok(MTSessionFormat.validate({ data: { nodes: [], links: [] } }).ok);
  for (const bad of [
    { ...good, name: '../stash-sequences/sha256-' + 'a'.repeat(64) },
    { ...good, name: 'sha256-' + 'A'.repeat(64) },
    { ...good, metrics: ['tn93.0-4'] },
    { ...good, metrics: [] },
    { ...good, mode: 'other' },
    { ...good, ids: ['a', 2] },
    { ...good, extra: 1 },
    'sha256-' + 'a'.repeat(64)
  ]) assert.strictEqual(MTSessionFormat.validate(session(bad)).ok, false, JSON.stringify(bad));
});

test('a failure to keep every distance says why, and what it means', () => {
  const quota = db.describeError(Object.assign(new Error('x'), { name: 'QuotaExceededError' }), 'distances');
  assert.match(quota, /no room left to keep every distance/);
  assert.match(quota, /higher link threshold shows no more links/);
  assert.match(db.describeError(Object.assign(new Error('x'), { tooLarge: true }), 'distances'), /too many pairs/);
  // Stashes' messages are as they were
  assert.match(db.describeError(Object.assign(new Error('x'), { name: 'QuotaExceededError' })), /Delete old stashes/);
});
