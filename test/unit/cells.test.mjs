// Unit tests for workers/cells.js: how the node and link lists type their cells
// (#407, #410). Numbers are read as numbers, as Papa Parse's dynamicTyping reads
// them, except codes that start with a zero, which keep it.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import Papa from 'papaparse';
import { typeCell, typeRow, unescapeCell } from '../../workers/cells.js';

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

test('a cell escaped by an export comes back as it went out (#180)', () => {
  assert.strictEqual(unescapeCell("'-----ACGT"), '-----ACGT');
  assert.strictEqual(unescapeCell(`'=HYPERLINK("x")`), '=HYPERLINK("x")');
  for (const c of ['+', '@', '\t', '\r']) assert.strictEqual(unescapeCell("'" + c + 'x'), c + 'x');
  // Only the ' an export adds: others are the cell's own
  assert.strictEqual(unescapeCell("'quoted'"), "'quoted'");
  assert.strictEqual(unescapeCell("it's"), "it's");
  assert.strictEqual(unescapeCell(5), 5);
  // Unescaped, a code is typed as it would have been, and an ID column is unescaped but not typed
  const row = typeRow({ id: "'-01", seq: "'--AC", n: "'-5", note: "'@me" }, ['id', 'seq']);
  assert.deepStrictEqual(row, { id: '-01', seq: '--AC', n: -5, note: '@me' });
});

test('every value written by the CSV escape reads back the same (#180)', () => {
  const values = ['-----ACGT', '=1+1', '+44 20', '@home', '\tx', '-01', 'plain', "it's"];
  const csv = Papa.unparse([values], { escapeFormulae: /^[=+\-@\t\r]/ });
  const back = Papa.parse(csv).data[0].map(unescapeCell);
  assert.deepStrictEqual(back, values);
});

// The escape covers leading white space too (#599), so those values must read back the same
test('every value escaped after leading white space reads back the same (#599)', () => {
  const values = [' =1+1', '  -5', '\t@x', '\n=1', 'a =1'];
  const csv = Papa.unparse([values], { escapeFormulae: /^(?:\s*[=+\-@]|[\t\r])/ });
  assert.deepStrictEqual(Papa.parse(csv).data[0].map(unescapeCell), values);
  assert.strictEqual(unescapeCell("' =1"), ' =1');
});
