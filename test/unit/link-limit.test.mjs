// Unit tests for src/link-limit.js: the threshold a load suggests when there
// are too many links to draw at once (#423).
import test from 'node:test';
import assert from 'node:assert';
import { linkCountText, niceFloor, countAtMost, suggestThreshold } from '../../src/link-limit.js';

test('linkCountText says millions in words and smaller counts in full', () => {
  assert.strictEqual(linkCountText(1079477), '1.08 million');
  assert.strictEqual(linkCountText(2000000), '2 million');
  assert.strictEqual(linkCountText(245000), '245,000');
});

test('niceFloor rounds down to two significant figures', () => {
  assert.strictEqual(niceFloor(0.007324218), 0.0073);
  assert.strictEqual(niceFloor(0.015), 0.015);
  assert.strictEqual(niceFloor(12.7), 12);
  assert.strictEqual(niceFloor(0), 0);
  assert.ok(Number.isNaN(niceFloor(NaN)));
  for (const x of [0.0116666, 1 / 600, 3 / 200, 0.1 + 0.2]) assert.ok(niceFloor(x) <= x, x);
});

test('countAtMost counts sorted values at or below a threshold', () => {
  const sorted = Float64Array.from([0, 0.001, 0.002, 0.002, 0.003]);
  assert.strictEqual(countAtMost(sorted, -1), 0);
  assert.strictEqual(countAtMost(sorted, 0.002), 4);
  assert.strictEqual(countAtMost(sorted, Infinity), 5);
});

test('suggestThreshold keeps no more than the limit, ties included', () => {
  // Distances in steps of 1/600, as 600-base sequences give, many tied
  const sorted = Float64Array.from({ length: 1000 }, (_, i) => Math.floor(i / 100) / 600).sort();
  const t = suggestThreshold(sorted, 450);
  assert.ok(countAtMost(sorted, t) <= 450);
  // The highest step that fits: 400 values at or below 3/600
  assert.strictEqual(countAtMost(sorted, t), 400);
  assert.ok(t <= 3 / 600 && t >= 3 / 600 * 0.95, t);
});

test('suggestThreshold counts links shown at any threshold against the limit', () => {
  const sorted = Float64Array.from({ length: 100 }, (_, i) => i / 1000);
  assert.strictEqual(countAtMost(sorted, suggestThreshold(sorted, 50, 20)), 30);
  assert.strictEqual(suggestThreshold(sorted, 10, 20), null);
});

test('suggestThreshold gives up when ties at the smallest distance pass the limit', () => {
  const sorted = new Float64Array(100);
  assert.strictEqual(suggestThreshold(sorted, 50), null);
});
