// Unit tests for the network view's first positions (initialPositions in components/network.js):
// kept positions, polygon groups on a grid, linked nodes beside their neighbors, and the rest on
// a circle. With Math.random seeded the result is fixed: these pin it down, so that splitting
// the function into its steps (#434) can be checked to change nothing. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { initialPositions } from '../../components/network.js';

// A small seeded generator (mulberry32), standing in for Math.random
function seeded(a) {
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function withRandom(seed, fn) {
  const random = Math.random;
  Math.random = seeded(seed);
  try { return fn(); } finally { Math.random = random; }
}

// 40 points: two kept where they were, one pinned, groups A (12), B (10) and C (2, too small
// for a grid of its own), some linked to the others, and orphans
function makeView(settings) {
  const points = Array.from({ length: 40 }, (_, i) => ({ _id: 'n' + i, group: i < 14 ? 'A' : i < 24 ? 'B' : i < 26 ? 'C' : undefined }));
  Object.assign(points[0], { x: 100, y: 200 });
  Object.assign(points[1], { x: 5, y: NaN });
  Object.assign(points[30], { fixed: true, fx: 900, fy: 950, x: 1, y: 2 });
  const links = [[30, 31], [31, 32], [24, 25], [0, 33], [34, 35], [36, 2]].map(([s, t]) => ({ source: 'n' + s, target: 'n' + t }));
  const pointIndex = new Map(points.map((d, i) => [d._id, i]));
  return { points, links, pointIndex, get: key => settings[key] };
}

const digest = pos => createHash('sha256').update(Buffer.from(pos.buffer)).digest('hex').slice(0, 16);

test('initialPositions keeps known positions and places groups, neighbors and orphans', () => {
  const view = makeView({ 'link-length': '40', 'polygons-show': true, 'polygons-foci': 'group' });
  const pos = withRandom(7, () => initialPositions(view));
  assert.strictEqual(pos.length, 80);
  assert.deepStrictEqual([pos[0], pos[1]], [100, 200], 'a cached position is kept');
  assert.deepStrictEqual([pos[60], pos[61]], [900, 950], 'a pinned node stays where it was pinned');
  assert.ok(Math.hypot(pos[62] - 900, pos[63] - 950) < 15, 'a node linked to a placed one is placed beside it');
  assert.ok(pos.every(Number.isFinite));
  assert.strictEqual(digest(pos), '9d53a9e05642b046');
});

test('initialPositions without polygons places by links and on the circle', () => {
  const view = makeView({ 'link-length': '10', 'polygons-show': false, 'polygons-foci': 'group' });
  const pos = withRandom(11, () => initialPositions(view));
  assert.ok(pos.every(Number.isFinite));
  assert.strictEqual(digest(pos), '12440c0f45729725');
});
