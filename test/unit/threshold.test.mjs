// Unit tests for src/threshold.js (#227, #623): the one rule for "within the threshold", and its
// uses in the sparse worker (workers/compute-links.js), the stored-distance scan and the allele
// distances. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { thresholdCut, withinCut, widenedCut } from '../../src/threshold.js';
import { withinThreshold } from '../../workers/compute-links.js';
import { scanChunk } from '../../src/distance-store.js';

// 0.015 as Float32 is a little above 0.015, so a double just above 0.015 can round to the same
// Float32 as it: the case that dense storage (Float32) and the sparse worker (doubles) disagreed on
const T = 0.015;
const JUST_ABOVE = T + 1e-12;

test('a distance is within a threshold at or under it, both as Float32 (#623)', () => {
  const cut = thresholdCut(T);
  assert.ok(Math.fround(0.016) > 0.016, 'fixture: 0.016 rounds up in Float32');
  assert.strictEqual(withinCut(T, cut), true, 'exactly at the threshold');
  assert.strictEqual(withinCut(JUST_ABOVE, cut), true, 'above it, but the same Float32');
  assert.strictEqual(withinCut(0.0151, cut), false, 'clearly above');
  assert.strictEqual(withinCut(0.014, cut), true, 'clearly under');
  assert.strictEqual(withinCut(NaN, cut), false, 'no distance is not within');
  assert.strictEqual(withinCut(Infinity, thresholdCut(Infinity)), true, 'an infinite threshold admits saturated distances');
  assert.strictEqual(withinCut(Infinity, thresholdCut(1)), false, 'saturated distances are above any finite threshold');
});

test('widenedCut admits every distance that is within the cut, as a double', () => {
  for (const t of [T, 0.1, 0.5, 1e-30, 0, 3, 1e6]) {
    const cut = thresholdCut(t);
    const wide = widenedCut(cut);
    assert.ok(wide > cut || cut === 0 && wide > 0, 'wider than the cut ' + t);
    // The largest double that rounds to cut is at most half a Float32 step above it
    const ulp = cut === 0 ? 2 ** -149 : (new Float32Array([cut]).length && 2 ** (Math.floor(Math.log2(Math.abs(cut))) - 23));
    const top = cut + ulp / 2;
    assert.ok(wide >= top, 'covers the rounding of ' + t);
    assert.ok(withinCut(top, cut) === (Math.fround(top) <= cut));
  }
});

test('the sparse worker keeps the pairs within the threshold as the graph does (#623)', () => {
  const links = {
    source: Uint32Array.from([0, 1, 2, 3]),
    target: Uint32Array.from([4, 5, 6, 7]),
    // at the threshold, just above it (same Float32), clearly above, clearly under
    distance: Float64Array.from([T, JUST_ABOVE, 0.0151, 0.001]),
  };
  const part = withinThreshold(links, T);
  assert.deepStrictEqual(Array.from(part.source), [0, 1, 3]);
  assert.deepStrictEqual(Array.from(part.target), [4, 5, 7]);
  assert.deepStrictEqual(Array.from(part.distance), [T, JUST_ABOVE, 0.001]);
});

test('a stored Float32 distance at the threshold is read back in the scan (#623)', () => {
  // A Float32 distance equal to the threshold's Float32 value is at the threshold, as dense storage judges it
  const values = Float32Array.from([Math.fround(T), Math.fround(0.0151)]);
  const out = { source: [], target: [], distance: [] };
  scanChunk(values, { i: 0, j: 1 }, 3, 0, T, out);
  assert.deepStrictEqual(out.distance, [Math.fround(T)]);
});
