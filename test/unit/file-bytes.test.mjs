// A spreadsheet's bytes survive a session save, stash or autostash: JSON wrote
// {} for an ArrayBuffer, and reopening the Files view threw "Invalid array length"
import test from 'node:test';
import assert from 'node:assert/strict';
import { isBytes, bytesToBase64, base64ToBuffer, encodeFiles, decodeFiles } from '../../src/file-bytes.js';
import { MTSessionFormat } from '../../src/session-format.js';

const bytes = Uint8Array.from({ length: 70000 }, (_, i) => (i * 37) & 255);

test('bytes go to base64 and back unchanged, past one btoa chunk', () => {
  const text = bytesToBase64(bytes.buffer);
  assert.equal(text, Buffer.from(bytes).toString('base64'));
  assert.deepEqual(new Uint8Array(base64ToBuffer(text)), bytes);
  assert.equal(bytesToBase64(bytes.subarray(1, 4)), Buffer.from(bytes.subarray(1, 4)).toString('base64'));
});

test('a session with a spreadsheet saves its bytes and opens with them again', () => {
  const files = [
    { name: 'cases.xlsx', extension: 'xlsx', contents: bytes.buffer },
    { name: 'links.csv', extension: 'csv', contents: 'a,b\n' }
  ];
  const saved = encodeFiles(files);
  assert.notEqual(saved, files);
  assert.equal(files[0].contents, bytes.buffer, 'the live files are left alone');
  assert.equal(saved[0].contents, undefined);
  assert.equal(typeof saved[0].contentsBase64, 'string');
  assert.equal(saved[1], files[1]);
  const json = JSON.parse(JSON.stringify({ data: { nodes: [], links: [] }, files: saved }));
  assert.equal(MTSessionFormat.validate(json).ok, true);
  const opened = decodeFiles(json.files);
  assert.ok(isBytes(opened[0].contents));
  assert.deepEqual(new Uint8Array(opened[0].contents), bytes);
  assert.equal('contentsBase64' in opened[0], false);
  assert.deepEqual(opened[1], files[1]);
});

test('files without bytes are not copied, and older sessions open as they are', () => {
  const files = [{ name: 'a.csv', contents: 'x' }];
  assert.equal(encodeFiles(files), files);
  // (a session saved before this fix: the spreadsheet's contents are {})
  const old = [{ name: 'cases.xlsx', contents: {} }];
  assert.deepEqual(decodeFiles(old), old);
  assert.deepEqual(decodeFiles(undefined), []);
});

test('saved contents that are not base64 make the session invalid', () => {
  const session = contentsBase64 => ({ data: { nodes: [], links: [] }, files: [{ name: 'a.xlsx', contentsBase64 }] });
  assert.equal(MTSessionFormat.validate(session(42)).ok, false);
  assert.equal(MTSessionFormat.validate(session('<script>')).ok, false);
  assert.match(MTSessionFormat.validate(session('%%')).error, /spreadsheet/);
});
