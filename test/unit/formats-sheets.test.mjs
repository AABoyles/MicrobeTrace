// Unit tests for a workbook's sheets (#307) and the Files view's preview of a file's first rows
// (#292): which sheet is read, which are skipped, and what the preview shows.
// Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import * as links from '../../src/formats/links.js';
import * as nodes from '../../src/formats/nodes.js';
import * as matrix from '../../src/formats/matrix.js';
import { sheetChoices, pickSheet, sheetRows, previewRows } from '../../src/formats/shared.js';
import { detectFormat } from '../../src/formats/index.js';

const require = createRequire(import.meta.url);
globalThis.Papa = require('papaparse');
const XLSX = globalThis.XLSX = require('@e965/xlsx');

// A workbook's bytes, from [name, rows, hidden?] for each sheet
const workbook = sheets => {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of sheets) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  book.Workbook = { Sheets: sheets.map(([name, , hidden]) => ({ name, Hidden: hidden ? 1 : 0 })) };
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
  return bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer;
};

const cover = ['Cover', [['Outbreak line list'], ['Prepared 2026-11-01']]];
const lineList = ['Cases', [['id', 'county'], ['a', 'X'], ['b', 'Y']]];
const distances = ['Distances', [['', 'a', 'b', 'c'], ['a', 0, 1, 2], ['b', 1, 0, 3], ['c', 2, 3, 0]]];
const secret = ['Secret', [['id', 'name'], ['a', 'Ann']], true];
const blank = ['Blank', []];

test('a workbook offers its shown sheets that hold something, and says which it skipped', () => {
  const bytes = workbook([secret, blank, cover, lineList, distances]);
  assert.deepStrictEqual(sheetChoices(bytes), { usable: ['Cover', 'Cases', 'Distances'], hidden: ['Secret'], empty: ['Blank'] });
});

test('the named sheet is read, or else the first shown one with something in it', () => {
  const bytes = workbook([secret, blank, lineList, distances]);
  const book = XLSX.read(bytes, { type: 'array' });
  assert.strictEqual(pickSheet(book, 'Distances'), book.Sheets.Distances);
  // Not a hidden or empty sheet, and never another property of the workbook
  assert.strictEqual(pickSheet(book, undefined), book.Sheets.Cases);
  assert.strictEqual(pickSheet(book, 'constructor'), book.Sheets.Cases);
  assert.strictEqual(pickSheet(book, '__proto__'), book.Sheets.Cases);
  assert.deepStrictEqual(sheetRows(bytes).map(r => r.id), ['a', 'b']);
  assert.deepStrictEqual(sheetRows(bytes, 'Secret').map(r => r.name), ['Ann']);
});

test('a matrix on the second sheet, behind a cover page, is detected and read from it', () => {
  const bytes = workbook([cover, distances]);
  assert.notStrictEqual(detectFormat(bytes, 'w.xlsx').kind, 'matrix', 'the cover page is read first');
  assert.strictEqual(detectFormat(bytes, 'w.xlsx', { sheet: 'Distances' }).kind, 'matrix');
  assert.strictEqual(matrix.toText(bytes, 'Distances').trim().split(/\r?\n/)[1], 'a,0,1,2');
});

test('link and node lists read the sheet they are given', () => {
  const bytes = workbook([cover, ['Links', [['s', 't', 'd'], ['a', 'b', 1]]], lineList]);
  const l = links.parse(bytes, { field1: 's', field2: 't', field3: 'd', metric: 'd', origin: ['w'], sheet: true, sheetName: 'Links' });
  assert.deepStrictEqual(l.links.map(x => [x.source, x.target, x.d]), [['a', 'b', 1]]);
  const n = nodes.parse(bytes, { field1: 'id', field2: 'None', origin: ['w'], sheet: true, sheetName: 'Cases' });
  assert.deepStrictEqual(n.nodes.map(x => [x._id, x.county]), [['a', 'X'], ['b', 'Y']]);
});

test('a preview shows a table\'s first rows as text, and only the start of a long file', () => {
  const text = 'id;age\n' + Array.from({ length: 1000 }, (_, i) => `n${i};${i}`).join('\n');
  const { rows } = previewRows(text, { delimiter: ';' });
  assert.strictEqual(rows.length, 6);
  assert.deepStrictEqual(rows[0], ['id', 'age']);
  assert.deepStrictEqual(rows[5], ['n4', '4']);
  // Long cells and wide rows are cut
  const wide = previewRows('x'.repeat(500) + ',' + Array.from({ length: 40 }, (_, i) => 'c' + i).join(',') + '\n1,2\n').rows;
  assert.strictEqual(wide[0].length, 12);
  assert.ok(wide[0][0].length <= 40 && wide[0][0].endsWith('…'));
  // Not a table: its first lines
  const { lines } = previewRows('>a desc\n' + 'ACGT'.repeat(100) + '\n>b\nAC\n', { table: false });
  assert.strictEqual(lines[0], '>a desc');
  assert.ok(lines[1].length <= 120);
  assert.deepStrictEqual(previewRows('', {}).rows, []);
});

test('a preview of a workbook shows the chosen sheet\'s first rows', () => {
  const bytes = workbook([cover, distances]);
  assert.deepStrictEqual(previewRows(bytes, { sheet: 'Distances', count: 2 }).rows, [['', 'a', 'b', 'c'], ['a', '0', '1', '2']]);
  assert.deepStrictEqual(previewRows(bytes, {}).rows[0], ['Outbreak line list']);
});
