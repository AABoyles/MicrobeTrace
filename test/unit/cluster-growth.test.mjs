// Unit tests for src/cluster-growth.js (#455), with the reference date fixed.
// Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { computeClusterGrowth } from '../../src/cluster-growth.js';

const node = (id, cluster, date) => ({ _id: id, cluster, date });
const nodes = [
  node('a1', 0, '2024-06-15'), node('a2', 0, '2024-01-10'), node('a3', 0, '2022-08-01'), node('a4', 0, '2019-05-05'),
  node('b1', 1, '2023-06-15'), node('b2', 1, '2023-06-16'), node('b3', 1, null),
  node('c1', 2, '2024-06-14'), // a cluster of one: not listed
  node('d1', 3, 'unknown'), node('d2', 3, '')
];
const row = (out, id) => out.rows.find(r => r.cluster === id);

test('lists clusters of two or more nodes with size, first and last dates', () => {
  const out = computeClusterGrowth(nodes, { field: 'date' });
  assert.deepStrictEqual(out.rows.map(r => r.cluster), [0, 1, 3]);
  assert.strictEqual(row(out, 0).size, 4);
  assert.strictEqual(row(out, 0).first, '2019-05-05');
  assert.strictEqual(row(out, 0).last, '2024-06-15');
});

test('the reference is the latest date by default, and windows count calendar months', () => {
  const out = computeClusterGrowth(nodes, { field: 'date' });
  assert.strictEqual(out.reference, '2024-06-15');
  // 12 months back from 15 June 2024 starts 16 June 2023: b1 (15 June 2023) is out, b2 is in
  assert.strictEqual(row(out, 1).recentShort, 1);
  assert.strictEqual(row(out, 1).recentLong, 2);
  assert.strictEqual(row(out, 0).recentShort, 2);
  assert.strictEqual(row(out, 0).recentLong, 3);
});

test('undated nodes are counted, not dropped, and never fall in a window', () => {
  const out = computeClusterGrowth(nodes, { field: 'date' });
  assert.strictEqual(row(out, 1).undated, 1);
  assert.strictEqual(row(out, 1).size, 3);
  assert.strictEqual(row(out, 3).undated, 2);
  assert.strictEqual(row(out, 3).first, '');
  assert.strictEqual(out.undatedNodes, 3);
  assert.strictEqual(out.datedNodes, 6);
});

test("growth per year is the flagging window's members over its years", () => {
  const short = computeClusterGrowth(nodes, { field: 'date', flagWindow: 0 });
  assert.strictEqual(row(short, 0).growthPerYear, 2);
  const long = computeClusterGrowth(nodes, { field: 'date', flagWindow: 1 });
  assert.strictEqual(row(long, 0).growthPerYear, 1);
});

test("flags follow the user's thresholds", () => {
  const out = computeClusterGrowth(nodes, { field: 'date', minRecent: 2 });
  assert.deepStrictEqual(out.rows.filter(r => r.flagged).map(r => r.cluster), [0]);
  const strict = computeClusterGrowth(nodes, { field: 'date', minRecent: 1, minGrowth: 3 });
  assert.strictEqual(strict.flagged, 0);
  // A cluster with no recent members is never flagged, even with a threshold of 0
  const none = computeClusterGrowth(nodes, { field: 'date', minRecent: 0 });
  assert.strictEqual(row(none, 3).flagged, false);
});

test('a chosen reference date or today moves the windows, and later nodes are counted apart', () => {
  const at = computeClusterGrowth(nodes, { field: 'date', reference: 'date', referenceDate: '2024-01-31' });
  assert.strictEqual(row(at, 0).afterReference, 1);
  assert.strictEqual(row(at, 0).recentShort, 1);
  const today = computeClusterGrowth(nodes, { field: 'date', reference: 'today', now: new Date(2030, 0, 1) });
  assert.strictEqual(row(today, 0).recentLong, 0);
  assert.strictEqual(today.reference, '2030-01-01');
});

test('year-only and yyyymmdd dates are read, and no field gives no flags', () => {
  const odd = [node('x', 0, 2020), node('y', 0, 20210301)];
  const out = computeClusterGrowth(odd, { field: 'date' });
  assert.strictEqual(out.rows[0].first, '2020-01-01');
  assert.strictEqual(out.rows[0].last, '2021-03-01');
  const none = computeClusterGrowth(nodes, { field: 'None' });
  assert.strictEqual(none.reference, '');
  assert.strictEqual(none.flagged, 0);
  assert.strictEqual(none.undatedNodes, 9);
});

test('month arithmetic keeps to the end of short months', () => {
  const out = computeClusterGrowth([node('p', 0, '2024-05-31'), node('q', 0, '2024-02-29')], { field: 'date', windows: [3, 36] });
  // 3 months back from the end of 31 May starts 1 March: 29 February is out
  assert.strictEqual(out.rows[0].recentShort, 1);
});
