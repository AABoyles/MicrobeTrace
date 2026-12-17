// Unit tests for src/color-order.js (#623): the order every color table gives its values, by name
// then by count (the count decides when both are set). Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { sortColorValues } from '../../src/color-order.js';

test('the count decides the order when both name and count are sorted (#623)', () => {
  const aggregates = { a: 1, b: 5, c: 3 };
  assert.deepStrictEqual(sortColorValues(['a', 'b', 'c'], aggregates, 'ASC', 'DESC'), ['b', 'c', 'a']);
  assert.deepStrictEqual(sortColorValues(['a', 'b', 'c'], aggregates, 'DESC', 'ASC'), ['a', 'c', 'b']);
});

test('ties in count keep their name order', () => {
  const aggregates = { x: 2, y: 2, z: 1 };
  assert.deepStrictEqual(sortColorValues(['z', 'y', 'x'], aggregates, 'ASC', 'DESC'), ['x', 'y', 'z']);
});

test('names alone sort as text, or in reverse', () => {
  const aggregates = { b: 1, a: 1, c: 1 };
  assert.deepStrictEqual(sortColorValues(['b', 'c', 'a'], aggregates, 'ASC', ''), ['a', 'b', 'c']);
  assert.deepStrictEqual(sortColorValues(['b', 'c', 'a'], aggregates, 'DESC', ''), ['c', 'b', 'a']);
});

test('names made of digits sort as numbers (#433)', () => {
  const aggregates = { 10: 1, 9: 1, 100: 1 };
  assert.deepStrictEqual(sortColorValues(['10', '100', '9'], aggregates, 'ASC', ''), ['9', '10', '100']);
});

test('a mix of numbers and text sorts as text, whatever comes first', () => {
  const aggregates = { 10: 1, 9: 1, 'a': 1 };
  const asText = ['10', '9', 'a'].sort();
  assert.deepStrictEqual(sortColorValues(['9', '10', 'a'], aggregates, 'ASC', ''), asText);
  assert.deepStrictEqual(sortColorValues(['a', '10', '9'], aggregates, 'ASC', ''), asText);
});

test('no sort leaves the order alone, and the values are sorted in place', () => {
  const values = ['b', 'a'];
  assert.strictEqual(sortColorValues(values, { a: 1, b: 1 }, '', ''), values);
  assert.deepStrictEqual(values, ['b', 'a']);
});
