// Unit tests for src/graph-index.js and src/float32-base64.js, the pure parts of the network store
// split out of src/graph.js (#667). Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { grow, indexOfSorted, pairIndex, pairRows, buildCSR, csrEdge, componentLabels } from '../../src/graph-index.js';
import { encodeFloat32, decodeFloat32 } from '../../src/float32-base64.js';
import { MTGraph } from '../../src/graph.js';

test('MTGraph keeps the split-out functions as statics', () => {
  assert.strictEqual(MTGraph.pairIndex, pairIndex);
  assert.strictEqual(MTGraph.pairRows, pairRows);
  assert.strictEqual(MTGraph.encodeFloat32, encodeFloat32);
  assert.strictEqual(MTGraph.decodeFloat32, decodeFloat32);
});

test('grow keeps the array type and contents, and only copies when it must', () => {
  const a = new Uint16Array([1, 2, 3]);
  assert.strictEqual(grow(a, 2), a);
  const b = grow(a, 4);
  assert.ok(b instanceof Uint16Array);
  assert.ok(b.length >= 16);
  assert.deepStrictEqual(Array.from(b.subarray(0, 3)), [1, 2, 3]);
});

test('indexOfSorted finds each value of a sorted array', () => {
  const sorted = new Float64Array([2, 5, 9, 14, 30]);
  sorted.forEach((v, i) => assert.strictEqual(indexOfSorted(sorted, v), i));
});

test('pairRows inverts pairIndex', () => {
  for (const n of [2, 3, 7, 50]) {
    let k = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++, k++) {
        assert.strictEqual(pairIndex(i, j, n), k);
        assert.deepStrictEqual(pairRows(k, n), [i, j]);
      }
    }
  }
});

test('buildCSR lists each node\'s neighbors in ascending order, and csrEdge finds every edge', () => {
  const src = new Uint32Array([3, 0, 4, 1, 2]);
  const tgt = new Uint32Array([0, 2, 1, 3, 4]);
  const csr = buildCSR(src, tgt, 6, src.length);
  for (let x = 0; x < 6; x++) {
    const row = Array.from(csr.nbr.subarray(csr.offsets[x], csr.offsets[x + 1]));
    assert.deepStrictEqual(row, row.slice().sort((a, b) => a - b));
  }
  src.forEach((s, e) => {
    assert.strictEqual(csrEdge(csr, s, tgt[e]), e);
    assert.strictEqual(csrEdge(csr, tgt[e], s), e);
  });
  assert.strictEqual(csrEdge(csr, 0, 1), -1);
  assert.strictEqual(csrEdge(csr, 5, 0), -1);
  assert.strictEqual(csrEdge(csr, 99, 0), -1);
});

test('componentLabels numbers components in node order', () => {
  const edges = [[4, 2], [0, 5], [5, 3]];
  const labels = componentLabels(6, edges.length, x => edges[x][0], x => edges[x][1]);
  assert.deepStrictEqual(Array.from(labels), [0, 1, 2, 0, 2, 0]);
});

test('encodeFloat32 and decodeFloat32 round-trip, special values included', () => {
  const values = new Float32Array([0, 0.125, -3.5, NaN, Infinity, 1e-30]);
  const back = decodeFloat32(encodeFloat32(values));
  assert.deepStrictEqual(Array.from(back), Array.from(values));
  assert.strictEqual(encodeFloat32([1, 2]), encodeFloat32(new Float32Array([1, 2])));
  assert.throws(() => decodeFloat32(btoa('abc')), /4-byte/);
});
