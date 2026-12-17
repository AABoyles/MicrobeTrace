// workers/compute-tree.js: the neighbor-joining tree when some pairs have an
// infinite or missing distance (#368), and the flat form it replies in (#369).
// Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const patristic = require('../../vendor/patristic.mjs');
const { runWorker, Worker } = require('../golden/harness.js');
const MTFlatTree = require('../../workers/flat-tree.js');

const I = Infinity;

// Runs the worker on a square matrix (an array of rows)
const build = (rows, labels) => runWorker('workers/compute-tree.js', {
  matrix: Float64Array.from(rows.flat()),
  labels: labels || rows.map((_, i) => String.fromCharCode(65 + i))
});
const treeOf = out => patristic.parseJSON(MTFlatTree.toObject(out.tree));

// Whether a and b are a cherry: siblings with nothing else under their parent
const cherry = (tree, a, b) => {
  const parent = tree.getDescendant(a).parent;
  return parent === tree.getDescendant(b).parent && parent.children.length === 2;
};

test('pairs with an infinite distance are put furthest apart, so the measured pairs are still joined', async () => {
  // The example in #368: A-B and C-D are close and every other pair is saturated.
  // patristic alone joined A with C.
  const d = 0.052;
  const out = await build([
    [0, d, I, I, I],
    [d, 0, I, I, I],
    [I, I, 0, d, I],
    [I, I, d, 0, I],
    [I, I, I, I, 0]
  ]);
  const tree = treeOf(out);
  assert.ok(cherry(tree, 'A', 'B'), tree.toNewick());
  assert.ok(cherry(tree, 'C', 'D'), tree.toNewick());
  assert.deepStrictEqual(out.replaced, { infinite: 8, missing: 0, example: ['A', 'C'], standIn: 2 * d });
});

test('a missing distance is not read as 0: the pair is put furthest apart', async () => {
  // A-B and C-D are 0.05 and the rest 0.5, but A-C is missing. It used to become 0,
  // making A and C identical, so they were joined.
  const N = NaN;
  const out = await build([
    [0, 0.05, N, 0.5],
    [0.05, 0, 0.5, 0.5],
    [N, 0.5, 0, 0.05],
    [0.5, 0.5, 0.05, 0]
  ]);
  const tree = treeOf(out);
  // (Unrooted, that is the split AB|CD; it's rooted where C and D are on either side)
  assert.ok(cherry(tree, 'A', 'B'), tree.toNewick());
  assert.notStrictEqual(tree.getDescendant('A').parent, tree.getDescendant('C').parent, tree.toNewick());
  assert.deepStrictEqual(out.replaced, { infinite: 0, missing: 1, example: ['A', 'C'], standIn: 1 });
});

test('a matrix with every distance finite reports nothing stood in', async () => {
  const out = await build([[0, 1, 2], [1, 0, 2], [2, 2, 0]]);
  assert.strictEqual(out.replaced, null);
  assert.strictEqual(treeOf(out).getLeaves().length, 3);
});

test('with no finite distance at all, the worker says there is no tree to build', async () => {
  assert.match((await build([[0, I, I], [I, 0, NaN], [I, NaN, 0]])).error, /No two sequences have a finite distance/);
  assert.match((await build([[0, I], [I, 0]])).error, /The two sequences have no finite distance/);
});

test('one sequence is a tree of one, with nothing to stand in', async () => {
  const out = await build([[0]]);
  assert.strictEqual(out.replaced, null);
  assert.strictEqual(treeOf(out).id, 'A');
});

test('finite distances of 0 still set the stood-in pairs apart', async () => {
  const out = await build([[0, 0, I], [0, 0, I], [I, I, 0]]);
  assert.strictEqual(out.replaced.standIn, 1);
  assert.ok(cherry(treeOf(out), 'A', 'B'));
});

test('random matrices with infinite and missing pairs all give a tree with every sequence', async () => {
  // Without the stand-in, 83 of 100 such matrices threw (#368)
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 100; k++) {
    const n = 8, rows = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
      const r = random();
      rows[i][j] = rows[j][i] = r < 0.05 ? I : r < 0.1 ? NaN : random();
    }
    const out = await build(rows);
    assert.strictEqual(out.error, undefined, 'matrix ' + k);
    const leaves = treeOf(out).getLeaves().map(l => l.id).sort();
    assert.deepStrictEqual(leaves, rows.map((_, i) => String.fromCharCode(65 + i)), 'matrix ' + k);
  }
});

test('numeric labels come back as numbers', async () => {
  const out = await build([[0, 1], [1, 0]], [10, 20]);
  assert.deepStrictEqual(treeOf(out).getLeaves().map(l => l.id).sort(), [10, 20]);
});

test('the full matrix keeps saturated distances as Infinity, apart from missing ones', async () => {
  // The condensed upper triangle of 3 nodes: A-B, A-C, B-C
  // (It reports its progress first, so this waits for the message with the matrix)
  const dm = await new Promise((resolve, reject) => {
    const worker = new Worker('workers/expand-dm.js');
    worker.onmessage = e => { if (e.data.dm) resolve(e.data.dm); };
    worker.onerror = reject;
    worker.postMessage({ n: 3, tri: Float64Array.from([0.1, I, NaN]) });
  });
  assert.deepStrictEqual(Array.from(dm), [0, 0.1, I, 0.1, 0, NaN, I, NaN, 0]);
});

test('with no sequences there is no tree to build, and the worker says so instead of throwing (#606)', async () => {
  assert.match((await build([], [])).error, /There are no sequences/);
});
