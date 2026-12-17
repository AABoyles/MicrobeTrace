// Unit tests for src/distance-value.js (#616): how one distance is read from text, shared by
// link lists and matrices (#422). A null is no distance, NaN is text that is not one, and
// Infinity is a saturated distance.
import test from 'node:test';
import assert from 'node:assert';
import { parseDistance } from '../../src/distance-value.js';

test('numbers and numeric text are read as numbers', () => {
  assert.strictEqual(parseDistance(0.25), 0.25);
  assert.strictEqual(parseDistance('0.25'), 0.25);
  assert.strictEqual(parseDistance('  .5 '), 0.5);
  assert.strictEqual(parseDistance('3.'), 3);
  assert.strictEqual(parseDistance('1e-3'), 0.001);
  assert.strictEqual(parseDistance('+2E+2'), 200);
  assert.strictEqual(parseDistance('-0'), -0);
});

test('an empty value is no distance, and a missing one too', () => {
  assert.strictEqual(parseDistance(null), null);
  assert.strictEqual(parseDistance(undefined), null);
  assert.strictEqual(parseDistance(''), null);
  assert.strictEqual(parseDistance('   '), null);
});

test('NaN, which is a number, is passed through as the number it is', () => {
  assert.ok(Number.isNaN(parseDistance(NaN)));
});

test('Inf and Infinity, in any case and with a sign, are saturated distances (#422)', () => {
  for (const text of ['Inf', 'inf', 'INFINITY', 'Infinity', '+inf']) assert.strictEqual(parseDistance(text), Infinity, text);
  for (const text of ['-Inf', '-infinity']) assert.strictEqual(parseDistance(text), -Infinity, text);
});

test('a leading-zero-less decimal comma is always read, since it can only be a quoted decimal', () => {
  assert.strictEqual(parseDistance(',015'), 0.015);
  assert.strictEqual(parseDistance('0,015'), 0.015);
  assert.strictEqual(parseDistance('-,5'), -0.5);
});

test('a decimal comma is read only when the caller says the delimiter is not a comma', () => {
  assert.ok(Number.isNaN(parseDistance('1,5')));
  assert.strictEqual(parseDistance('1,5', { decimalComma: true }), 1.5);
  assert.strictEqual(parseDistance('-12,25', { decimalComma: true }), -12.25);
  // In a comma-delimited file "1,234" could be a thousands separator, so it is not guessed at
  assert.ok(Number.isNaN(parseDistance('1,234')));
});

test('text that is not a distance is NaN', () => {
  for (const text of ['abc', '1.2.3', '1 2', 'NaN', '--1', '1e', '0x10']) assert.ok(Number.isNaN(parseDistance(text)), text);
});
