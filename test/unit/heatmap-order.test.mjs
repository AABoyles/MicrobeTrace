// The heatmap's row orders (#375)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clusterOrder, treeOrder, similarityOrder } from '../../workers/heatmap-order.js';

// Distances on a line, at the given positions
const line = xs => {
  const n = xs.length, m = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) m[i * n + j] = Math.abs(xs[i] - xs[j]);
  return m;
};
const isPermutation = (order, n) => assert.deepStrictEqual([...order].sort((a, b) => a - b), Array.from({ length: n }, (v, i) => i));

test('similarity puts nodes near each other side by side', () => {
  // Two groups, loaded interleaved
  const xs = [0, 100, 1, 101, 2, 102];
  const order = similarityOrder(line(xs), xs.length);
  isPermutation(order, 6);
  const ys = order.map(i => xs[i]);
  const jumps = ys.slice(1).filter((y, i) => Math.abs(y - ys[i]) > 50).length;
  assert.equal(jumps, 1);
});

test('similarity leaves the matrix alone unless told it may spoil it', () => {
  const m = line([0, 5, 1, 9]), copy = Float64Array.from(m);
  similarityOrder(m, 4);
  assert.deepStrictEqual(m, copy);
});

test('similarity copes with NaN and Infinity', () => {
  const n = 5, m = line([0, 1, 2, 3, 4]);
  for (let j = 0; j < n; j++) if (j !== 2) m[2 * n + j] = m[j * n + 2] = j % 2 ? NaN : Infinity;
  const order = similarityOrder(m, n);
  isPermutation(order, n);
  // The node with no distance to anyone is not between the others
  assert.ok(order[0] === 2 || order[n - 1] === 2);
});

test('similarity of tiny and all-missing matrices', () => {
  assert.deepStrictEqual(similarityOrder(new Float64Array(0), 0), []);
  assert.deepStrictEqual(similarityOrder(new Float64Array([0]), 1), [0]);
  assert.deepStrictEqual(similarityOrder(new Float64Array([0, NaN, NaN, 0]), 2), [0, 1]);
  isPermutation(similarityOrder(new Float64Array(16).fill(NaN), 4), 4);
});

test('similarity of a thousand and a half nodes is quick', () => {
  const n = 1500, xs = Array.from({ length: n }, (v, i) => (i * 7919) % 1000);
  const start = Date.now();
  isPermutation(similarityOrder(line(xs), n), n);
  assert.ok(Date.now() - start < 3000);
});

test('cluster order groups by cluster, largest first, medoid then nearest', () => {
  const xs = [0, 50, 1, 51, 2, 10, 52];
  const clusters = [1, 2, 1, 2, 1, 3, 2];
  const order = clusterOrder(line(xs), xs.length, clusters);
  isPermutation(order, 7);
  // Clusters 1 and 2 tie on size, so by number; then the lone node
  assert.deepStrictEqual(order.map(i => clusters[i]), [1, 1, 1, 2, 2, 2, 3]);
  // The medoid of cluster 1 is at 1; the others follow, nearest first (a tie keeps loaded order)
  assert.deepStrictEqual(order.slice(0, 3), [2, 0, 4]);
});

test('cluster order puts unmeasured distances last within a cluster', () => {
  const n = 4, m = line([0, 1, 2, 3]);
  m[0 * n + 3] = m[3 * n + 0] = NaN;
  m[1 * n + 3] = m[3 * n + 1] = Infinity;
  m[2 * n + 3] = m[3 * n + 2] = NaN;
  const order = clusterOrder(m, n, [1, 1, 1, 1]);
  isPermutation(order, n);
  assert.equal(order[n - 1], 3);
});

test('tree order is the leaves left to right, then labels not in the tree', () => {
  const tree = { id: 'root', children: [{ id: 'x', children: [{ id: 'c' }, { id: 'a' }] }, { id: 'b' }] };
  assert.deepStrictEqual(treeOrder(tree, ['a', 'b', 'c', 'd']), [2, 0, 1, 3]);
  // Numbers and strings match, and a leaf that isn't a label is skipped
  assert.deepStrictEqual(treeOrder({ id: 0, children: [{ id: 2 }, { id: 'zzz' }, { id: 1 }] }, [1, 2]), [1, 0]);
});

test('tree order of a very deep tree does not overflow the stack', () => {
  let tree = { id: 'leaf0' };
  for (let i = 1; i < 50000; i++) tree = { id: 'n' + i, children: [tree, { id: 'leaf' + i }] };
  assert.equal(treeOrder(tree, ['leaf0', 'leaf1']).length, 2);
});
