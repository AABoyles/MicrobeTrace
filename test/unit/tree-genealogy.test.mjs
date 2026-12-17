// The neighbor-joining tree of generated sequences against their true genealogy (#496).
// Generated sequences record each one's parent (#472), so the tree the app builds from
// their TN93 distances can be checked against the truth: every branch of the genealogy
// that carries a substitution is recoverable, and the app's tree should recover it.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSequences, randomRoot } from '../../workers/spawn-sequences.js';
import { load, computeLinks } from '../../workers/compute-links.js';
import { buildTree } from '../../workers/compute-tree.js';
import { toObject } from '../../workers/flat-tree.js';
import { parseJSON } from '../../vendor/patristic.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const decoder = new TextDecoder();

// n generated sequences (as the Generate button makes them), their genealogy, and the
// app's tree of their TN93 distances
async function generatedTree(n, seed) {
  await load(fs.readFileSync(path.join(root, 'vendor/bx_distance_models_bg.wasm')));
  const out = spawnSequences({ count: n, reference: randomRoot(2100, seed), rate: 0.0045, seed });
  // (FASTA: a >id line, then the sequence's line)
  const lines = decoder.decode(out.files[0]).trim().split('\n');
  const ids = lines.filter((_, i) => i % 2 === 0).map(l => l.slice(1)), seqs = lines.filter((_, i) => i % 2 === 1);
  const [{ distances }] = computeLinks({ seqs, metrics: ['tn93'], mode: 'skip', rowStart: 0, rowEnd: n });
  // The pairs come row by row, i < j (as MTGraph.pairIndex numbers them)
  const matrix = new Float64Array(n * n);
  for (let i = 0, k = 0; i < n; i++) for (let j = i + 1; j < n; j++, k++) matrix[i * n + j] = matrix[j * n + i] = distances[k];
  const built = buildTree(matrix, ids);
  assert.strictEqual(built.replaced, null, 'every pair has a finite distance');
  const substitutions = Array.from({ length: n }, (_, i) => out.substitutions[i + 1] - out.substitutions[i]);
  return { ids, matrix, parents: Array.from(out.parents), substitutions, tree: parseJSON(toObject(built.tree)) };
}

// The splits of an unrooted tree, each as the sorted leaf indices on the side without leaf 0,
// from its edges as { node: [[neighbor, length]] } with leaves 0 to n - 1
function splits(adjacent, n) {
  const out = new Set();
  const side = (x, from) => {
    const leaves = x < n ? [x] : [];
    for (const [y] of adjacent.get(x)) if (y !== from) leaves.push(...side(y, x));
    if (from !== -1 && leaves.length >= 2 && leaves.length <= n - 2) out.add(leaves.slice().sort((a, b) => a - b).join());
    return leaves;
  };
  side(0, -1);
  return out;
}

// A patristic tree's edges over the leaf indices (internal nodes numbered from n)
function edgesOf(tree, ids) {
  const index = new Map(ids.map((id, i) => [id, i])), number = new Map(), adjacent = new Map();
  let next = ids.length;
  const key = b => {
    if (!number.has(b._index)) number.set(b._index, b.isLeaf() ? index.get(b.id) : next++);
    const k = number.get(b._index);
    if (!adjacent.has(k)) adjacent.set(k, []);
    return k;
  };
  for (const b of tree.descendants()) {
    const c = key(b);
    if (b.parent) { const p = key(b.parent); adjacent.get(p).push([c, b.length]); adjacent.get(c).push([p, b.length]); }
  }
  return adjacent;
}

// Textbook neighbor joining (Saitou and Nei), to check patristic's against
function textbookNJ(matrix, n) {
  const d = new Map(), at = (a, b) => d.get(a < b ? a + ',' + b : b + ',' + a);
  const set = (a, b, v) => d.set(a < b ? a + ',' + b : b + ',' + a, v);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) set(i, j, matrix[i * n + j]);
  const adjacent = new Map(), link = (a, b, l) => [[a, b], [b, a]].forEach(([x, y]) => { if (!adjacent.has(x)) adjacent.set(x, []); adjacent.get(x).push([y, l]); });
  let active = [...Array(n).keys()], next = n;
  while (active.length > 2) {
    const m = active.length, sums = new Map(active.map(a => [a, active.reduce((s, b) => s + (a === b ? 0 : at(a, b)), 0)]));
    let best = Infinity, a = -1, b = -1;
    for (let x = 0; x < m; x++) for (let y = x + 1; y < m; y++) {
      const q = (m - 2) * at(active[x], active[y]) - sums.get(active[x]) - sums.get(active[y]);
      if (q < best) { best = q; a = active[x]; b = active[y]; }
    }
    const u = next++, la = at(a, b) / 2 + (sums.get(a) - sums.get(b)) / (2 * (m - 2));
    link(a, u, la); link(b, u, at(a, b) - la);
    for (const k of active) if (k !== a && k !== b) set(u, k, (at(a, k) + at(b, k) - at(a, b)) / 2);
    active = active.filter(k => k !== a && k !== b).concat(u);
  }
  link(active[0], active[1], at(active[0], active[1]));
  return adjacent;
}

test('the tree of generated sequences has every branch of their genealogy that carries a substitution (#496)', async () => {
  for (const seed of [1, 2, 3]) {
    const n = 120;
    const { ids, parents, substitutions, tree } = await generatedTree(n, seed);
    const children = Array.from({ length: n }, () => []);
    for (let i = 1; i < n; i++) children[parents[i]].push(i);
    // Each sequence and its descendants are a clade of the genealogy
    const truth = new Set();
    for (let i = 1; i < n; i++) {
      if (!substitutions[i]) continue; // a branch with no change can't be seen in the distances
      const clade = [i];
      for (let q = 0; q < clade.length; q++) clade.push(...children[clade[q]]);
      if (clade.length >= 2 && clade.length <= n - 2) truth.add(clade.sort((a, b) => a - b).join());
    }
    const found = splits(edgesOf(tree, ids), n);
    const missing = [...truth].filter(s => !found.has(s));
    assert.ok(truth.size > n / 3, `seed ${seed}: enough true branches to test (${truth.size})`);
    assert.deepStrictEqual(missing, [], `seed ${seed}: ${missing.length} of ${truth.size} true branches missing`);
  }
});

test('the tree is the one textbook neighbor joining gives (#496)', async () => {
  const n = 80;
  const { ids, matrix, tree } = await generatedTree(n, 7);
  // Leaf-to-leaf distances along each tree
  const pathLengths = adjacent => Array.from({ length: n }, (_, s) => {
    const seen = new Map([[s, 0]]), stack = [s];
    while (stack.length) { const x = stack.pop(); for (const [y, l] of adjacent.get(x)) if (!seen.has(y)) { seen.set(y, seen.get(x) + l); stack.push(y); } }
    return Array.from({ length: n }, (_, j) => seen.get(j));
  });
  const app = edgesOf(tree, ids), textbook = textbookNJ(matrix, n);
  assert.deepStrictEqual([...splits(app, n)].sort(), [...splits(textbook, n)].sort());
  const a = pathLengths(app), b = pathLengths(textbook);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) assert.ok(Math.abs(a[i][j] - b[i][j]) < 1e-12, `${ids[i]} to ${ids[j]}: ${a[i][j]} vs ${b[i][j]}`);
});
