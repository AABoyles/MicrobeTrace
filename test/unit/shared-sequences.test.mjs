// Sequences packed into shared memory for the distance workers (#481): packing and unpacking give
// back the same strings, sharing happens only where the page is cross-origin isolated, and the
// distance worker computes the same distances from either form.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packSequences, unpackSequences, sequencesOf, shareSequences, canShare } from '../../src/shared-sequences.js';
import { load, computeLinks } from '../../workers/compute-links.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('packed sequences unpack to the same strings', () => {
  const seqs = ['ACGT', '', 'NNNN-ACGTRYKM', 'acgt', 'A'.repeat(10000)];
  const packed = packSequences(seqs);
  assert.ok(packed.bytes.buffer instanceof SharedArrayBuffer);
  assert.ok(packed.offsets.buffer instanceof SharedArrayBuffer);
  assert.deepStrictEqual([...packed.offsets], [0, 4, 4, 17, 21, 10021]);
  assert.strictEqual(packed.bytes.length, 10021);
  assert.deepStrictEqual(unpackSequences(packed), seqs);
  assert.deepStrictEqual(sequencesOf(packed), seqs);
  // Strings are passed on as they are
  assert.strictEqual(sequencesOf(seqs), seqs);
});

test('characters past one byte are sized exactly, and survive', () => {
  // A loaded value is hostile: any character can be in a sequence
  const seqs = ['ACGT', 'Ä€🧬<script>', 'TTTT', 'é'];
  const packed = packSequences(seqs);
  assert.strictEqual(packed.offsets[seqs.length], new TextEncoder().encode(seqs.join('')).length);
  assert.strictEqual(packed.bytes.length, packed.offsets[seqs.length]);
  assert.deepStrictEqual(unpackSequences(packed), seqs);
});

test('no sequences, and a plain ArrayBuffer for a test', () => {
  const none = packSequences([]);
  assert.deepStrictEqual([...none.offsets], [0]);
  assert.deepStrictEqual(unpackSequences(none), []);
  const plain = packSequences(['AC', 'GT'], ArrayBuffer);
  assert.ok(plain.bytes.buffer instanceof ArrayBuffer);
  assert.deepStrictEqual(unpackSequences(plain), ['AC', 'GT']);
});

test('sequences are shared only where the page is cross-origin isolated', () => {
  const seqs = ['ACGT', 'ACGA'];
  assert.strictEqual(canShare({}), false);
  assert.strictEqual(canShare({ crossOriginIsolated: false }), false);
  assert.strictEqual(canShare({ crossOriginIsolated: true }), true);
  // Not isolated: the strings themselves, copied to each worker as before
  assert.strictEqual(shareSequences(seqs, {}), seqs);
  const shared = shareSequences(seqs, { crossOriginIsolated: true });
  assert.ok(shared.bytes.buffer instanceof SharedArrayBuffer);
  assert.deepStrictEqual(unpackSequences(shared), seqs);
});

test('the distance worker gives the same distances from packed sequences as from strings', async () => {
  await load(fs.readFileSync(path.join(root, 'vendor/bx_distance_models_bg.wasm')));
  let seed = 7;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const pick = alphabet => alphabet[Math.floor(random() * alphabet.length)];
  const base = Array.from({ length: 300 }, () => pick('ACGT'));
  // Close sequences, some with ambiguities and gaps, and one with nothing to compare (NaN)
  const seqs = Array.from({ length: 40 }, () => base.map(b => random() < 0.05 ? pick('ACGTRYN-') : b).join(''));
  seqs.push('-'.repeat(300));
  const message = { metrics: ['tn93', 'snps'], mode: 'average', fraction: 1, rowStart: 5, rowEnd: 30 };
  const fromStrings = computeLinks({ ...message, seqs });
  const fromPacked = computeLinks({ ...message, seqs: packSequences(seqs) });
  assert.deepStrictEqual(fromPacked, fromStrings);
  assert.ok(fromStrings[0].distances.some(Number.isNaN), 'a pair with nothing to compare is NaN');
  // And the links within thresholds
  const within = { ...message, thresholds: [0.05, 10] };
  assert.deepStrictEqual(computeLinks({ ...within, seqs: packSequences(seqs) }), computeLinks({ ...within, seqs }));
});
