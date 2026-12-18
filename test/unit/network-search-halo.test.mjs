// Unit tests for the network's search halo (components/network/search-halo.js, #575): its two
// colours stand out against any node fill and any background, and its pulse runs from still to
// full and back in one period. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import * as d3Color from 'd3-color';

// The module reads d3.rgb from the global, as the page's bundle provides it
globalThis.d3 = { ...d3Color };
const { haloColors, pulse, PULSE_MS } = await import('../../components/network/search-halo.js');

const fill = hex => {
  const c = d3Color.rgb(hex);
  return [c.r / 255, c.g / 255, c.b / 255, 1];
};

test('the ring next to the node is black on a light fill and white on a dark one', () => {
  assert.strictEqual(haloColors(fill('#ffff00'), '#ffffff')[0], '#000000');
  assert.strictEqual(haloColors(fill('#ff8300'), '#ffffff')[0], '#000000');
  assert.strictEqual(haloColors(fill('#1f77b4'), '#ffffff')[0], '#ffffff');
  assert.strictEqual(haloColors(fill('#000000'), '#ffffff')[0], '#ffffff');
});

test('the outer ring stands out against the background', () => {
  assert.strictEqual(haloColors(fill('#1f77b4'), '#ffffff')[1], '#000000');
  assert.strictEqual(haloColors(fill('#1f77b4'), '#212529')[1], '#ffffff');
  // A background that is not a colour d3 reads is taken as light
  assert.strictEqual(haloColors(fill('#1f77b4'), 'not a colour')[1], '#000000');
});

test('the pulse starts still, is full half way through its period, and repeats', () => {
  assert.strictEqual(pulse(0), 0);
  assert.ok(Math.abs(pulse(PULSE_MS / 2) - 1) < 1e-9);
  assert.ok(Math.abs(pulse(PULSE_MS * 3 + 100) - pulse(100)) < 1e-9);
  for (let t = 0; t < PULSE_MS; t += 50) assert.ok(pulse(t) >= 0 && pulse(t) <= 1);
});
