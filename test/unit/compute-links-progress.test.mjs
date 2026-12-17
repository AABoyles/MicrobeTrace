// The link workers report progress as they go, in chunks of rows, and a chunked run gives the
// same links as a single one (#621). Cancel (MT.cancelWork) is covered by the E2E spec.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, computeLinks, handle, pairsIn, rowChunks, PROGRESS_PAIRS } from '../../workers/compute-links.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
await load(fs.readFileSync(path.join(root, 'vendor/bx_distance_models_bg.wasm')));

// Seeded sequences, so the test is the same on every run: each is a base sequence with about a
// tenth of its sites changed, so that some pairs are within a threshold and some are not
function sequences(n, length) {
  let s = 12345;
  const rand = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const base = Array.from({ length }, () => 'ACGT'[Math.floor(rand() * 4)]);
  return Array.from({ length: n }, () => base.map(c => rand() < 0.1 ? 'ACGT'[Math.floor(rand() * 4)] : c).join(''));
}

test('pairsIn counts the pairs of the rows, as the upper triangle numbers them', () => {
  for (const n of [1, 2, 5, 17]) {
    for (let a = 0; a <= n; a++) for (let b = a; b <= n; b++) {
      let brute = 0;
      for (let r = a; r < b; r++) brute += n - 1 - r;
      assert.strictEqual(pairsIn(n, a, b), brute, `n ${n}, rows ${a}-${b}`);
    }
  }
});

test('rowChunks cuts the rows into consecutive ranges of about the given pairs', () => {
  const n = 40;
  for (const [a, b, pairs] of [[0, 40, 50], [3, 37, 100], [0, 40, 1e9], [5, 5, 10], [0, 1, 1]]) {
    const chunks = rowChunks(n, a, b, pairs);
    if (a === b) { assert.deepStrictEqual(chunks, []); continue; }
    assert.strictEqual(chunks[0][0], a);
    assert.strictEqual(chunks[chunks.length - 1][1], b);
    chunks.forEach(([x, y], k) => {
      assert.ok(x < y, 'a chunk has rows');
      if (k > 0) assert.strictEqual(x, chunks[k - 1][1], 'chunks are consecutive');
      // Every chunk but the last has at least the asked pairs
      if (k < chunks.length - 1) assert.ok(pairsIn(n, x, y) >= pairs);
    });
  }
});

test('a chunked run gives the same distances and links as one call', () => {
  const seqs = sequences(60, 80);
  const data = { seqs, metrics: ['tn93', 'snps'], mode: 'skip', rowStart: 0, rowEnd: 60 };
  const whole = computeLinks(data);
  const chunked = computeLinks(data, () => {}, 150);
  assert.deepStrictEqual(chunked, whole);

  const thresholds = ['0.1', '6'];
  const sparse = { ...data, thresholds };
  const sparseWhole = computeLinks(sparse);
  const sparseChunked = computeLinks(sparse, () => {}, 150);
  assert.deepStrictEqual(sparseChunked, sparseWhole);
  assert.ok(sparseWhole[0].source.length > 0 && sparseWhole[0].source.length < pairsIn(60, 0, 60));
});

test('a worker reports rising progress, ending at 1, before its links', () => {
  const seqs = sequences(60, 80);
  const reports = [];
  const data = { seqs, metrics: ['tn93'], mode: 'skip', rowStart: 10, rowEnd: 50 };
  computeLinks(data, fraction => reports.push(fraction), 200);
  assert.ok(reports.length > 2, 'more than one report');
  reports.forEach((f, k) => {
    assert.ok(f > 0 && f <= 1, 'a fraction');
    if (k > 0) assert.ok(f > reports[k - 1], 'rising');
  });
  assert.strictEqual(reports[reports.length - 1], 1);
});

test('handle posts only {progress} replies before the result, which is the last reply', async () => {
  const seqs = sequences(70, 60);
  const posted = [];
  await handle({ seqs, metrics: ['tn93'], mode: 'skip', rowStart: 0, rowEnd: 70 },
    message => posted.push(message));
  const last = posted[posted.length - 1];
  assert.ok(Array.isArray(last.results), 'the last reply is the result');
  const progress = posted.slice(0, -1);
  assert.ok(progress.length >= 1, 'progress came before the result');
  for (const message of progress) {
    assert.deepStrictEqual(Object.keys(message), ['progress']);
    assert.strictEqual(typeof message.progress, 'number');
  }
  // A progress report is cheap: one per chunk of the default size, not one per pair
  assert.ok(progress.length <= Math.ceil(pairsIn(70, 0, 70) / PROGRESS_PAIRS) + 1);
});
