// Unit tests for the size limits on workbooks (#596): a .xlsx is a zip, so its declared sizes
// are checked, as a .zip's are (#404), before SheetJS inflates it. The crafted workbook in
// test/security declares 1 GB for each of its parts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { workbookProblem, readWorkbook, sheetRows } from '../../src/formats/shared.js';
import * as profile from '../../src/formats/profile.js';

const require = createRequire(import.meta.url);
globalThis.Papa = require('papaparse');
const XLSX = globalThis.XLSX = require('@e965/xlsx');

const security = path.join(path.dirname(fileURLToPath(import.meta.url)), '../security');
const bomb = () => {
  const buffer = fs.readFileSync(path.join(security, 'bombWorkbook.xlsx'));
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice().buffer;
};

// A small workbook's bytes, as SheetJS writes them
const workbook = () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['id', 'name'], ['a', 'Ann']]), 'Cases');
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
  return bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer;
};

test('a workbook that declares a huge unzipped size is refused, with the message a .zip gets', () => {
  const message = workbookProblem(bomb(), 'bomb.xlsx');
  assert.match(message, /^"bomb\.xlsx" was not opened: a file inside it would be 1024 MB unzipped, and the limit is 256 MB\.$/);
});

test('the refusal comes before SheetJS reads the workbook', () => {
  assert.throws(() => readWorkbook(bomb(), 'bomb.xlsx'), error => error.forUser === true && /was not opened/.test(error.message));
  assert.throws(() => sheetRows(bomb()), /was not opened/);
  assert.throws(() => profile.parse(bomb(), { sheet: true }), /was not opened/);
});

test('an ordinary workbook is read as before', () => {
  const bytes = workbook();
  assert.strictEqual(workbookProblem(bytes), null);
  assert.deepStrictEqual(readWorkbook(bytes).SheetNames, ['Cases']);
  assert.deepStrictEqual(sheetRows(bytes).map(row => row.name), ['Ann']);
});

test('a view of a larger buffer is checked over the bytes it shows', () => {
  const bytes = new Uint8Array(workbook());
  const padded = new Uint8Array(bytes.length + 16);
  padded.set(bytes, 8);
  assert.strictEqual(workbookProblem(padded.subarray(8, 8 + bytes.length)), null);
  assert.match(workbookProblem(new Uint8Array(bomb()).subarray(0)), /was not opened/);
});

test('bytes that are not a zip are left to SheetJS, as an old .xls is', () => {
  const text = new TextEncoder().encode('id,name\na,Ann\n').buffer;
  assert.strictEqual(workbookProblem(text, 'cases.xls'), null);
});

test('a workbook whose zip cannot be read is refused, as its sizes cannot be checked', () => {
  const damaged = new Uint8Array(64);
  damaged.set([0x50, 0x4b, 0x03, 0x04]);
  assert.match(workbookProblem(damaged.buffer, 'cut.xlsx'), /^"cut\.xlsx" could not be opened: .+\.$/);
});
