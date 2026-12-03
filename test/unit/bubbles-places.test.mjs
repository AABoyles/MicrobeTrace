// Where the Bubbles view puts each group along an axis (#512): room for its size, the rest
// shared out, and squeezed to fit when there isn't enough
import test from 'node:test';
import assert from 'node:assert/strict';
import { placesOf } from '../../components/bubbles.js';

const of = counts => Object.entries(counts).flatMap(([v, k]) => Array(k).fill(v));

test('groups of one size are evenly spaced, in order', () => {
  const place = placesOf(['a', 'b', 'c'], of({ a: 5, b: 5, c: 5 }), 900, 600, 5);
  const [a, b, c] = ['a', 'b', 'c'].map(place);
  assert.ok(a < b && b < c);
  assert.ok(Math.abs((b - a) - (c - b)) < 1e-9);
  assert.ok(Math.abs(b - 450) < 1e-9);
});

test('a big group gets more room, so its neighbours are further from it', () => {
  const values = ['b', 'a', 'c', 'd'];
  const place = placesOf(values, of({ b: 8, a: 200, c: 12, d: 6 }), 1400, 840, 13);
  const [b, a, c, d] = values.map(place);
  assert.ok(b < a && a < c && c < d);
  // The big group's room: about the diameter of 200 packed bubbles of radius 13
  const blob = 2 * Math.sqrt(13 * 13 * 200 / 0.78);
  assert.ok(c - a > blob / 2, `${c - a} vs ${blob / 2}`);
  assert.ok(a - b > blob / 2);
  // Every group starts inside the axis
  for (const v of values) assert.ok(place(v) > 0 && place(v) < 1400, v);
});

test('with too little room, each group gets its share of what there is, and none is outside', () => {
  const values = ['a', 'b', 'c'];
  const place = placesOf(values, of({ a: 300, b: 300, c: 300 }), 600, 400, 10);
  const [a, b, c] = values.map(place);
  assert.ok(Math.abs(a - 100) < 1e-9 && Math.abs(b - 300) < 1e-9 && Math.abs(c - 500) < 1e-9);
});

test('a value it was not given goes in the middle', () => {
  assert.equal(placesOf(['a'], ['a'], 500, 400, 5)('z'), 250);
});

test('groups too big to be round side by side are bands, and say so', () => {
  const values = ['a', 'b'];
  const round = placesOf(values, of({ a: 20, b: 20 }), 1000, 800, 5);
  assert.equal(round.squeezed, false);
  const bands = placesOf(values, of({ a: 600, b: 600 }), 1000, 800, 10);
  assert.equal(bands.squeezed, true);
  // Each band's room is what its bubbles need across the depth: here, half the axis each
  assert.ok(Math.abs(bands('a') - 250) < 30 && Math.abs(bands('b') - 750) < 30, `${bands('a')} ${bands('b')}`);
});
