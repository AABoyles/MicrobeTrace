// Unit tests for workers/cells.js: how the node and link lists type their cells
// (#407, #410). Numbers are read as numbers, as Papa Parse's dynamicTyping reads
// them, except codes that start with a zero, which keep it.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { typeCell, typeRow } from '../../workers/cells.js';

test('numbers, booleans and empty cells are typed as Papa Parse types them', () => {
  assert.strictEqual(typeCell('5'), 5);
  assert.strictEqual(typeCell('-1.5'), -1.5);
  assert.strictEqual(typeCell('0'), 0);
  assert.strictEqual(typeCell('0.25'), 0.25);
  assert.strictEqual(typeCell('.5'), 0.5);
  assert.strictEqual(typeCell('1e3'), 1000);
  assert.strictEqual(typeCell('2020'), 2020);
  assert.strictEqual(typeCell('20200314'), 20200314);
  assert.strictEqual(typeCell('true'), true);
  assert.strictEqual(typeCell('FALSE'), false);
  assert.strictEqual(typeCell(''), null);
  assert.strictEqual(typeCell('abc'), 'abc');
  assert.strictEqual(typeCell('2020-03-14'), '2020-03-14');
  assert.ok(typeCell('2020-03-14T10:00:00Z') instanceof Date);
  // Too big to keep exactly, so kept as text
  assert.strictEqual(typeCell('123456789012345678'), '123456789012345678');
  assert.strictEqual(typeCell(7), 7);
});

test('a code with a leading zero keeps it (#410)', () => {
  for (const code of ['02139', '00501', '007', '06037', '00', '-01']) assert.strictEqual(typeCell(code), code);
});

test('typeRow types every cell but the ID columns', () => {
  const row = typeRow({ id: '007', target: '1E3', zip: '02139', n: '5', note: '' }, ['id', 'target']);
  assert.deepStrictEqual(row, { id: '007', target: '1E3', zip: '02139', n: 5, note: null });
});
