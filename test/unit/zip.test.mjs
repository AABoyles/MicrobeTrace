// Unit tests for src/zip.js (#564): zips read and written with the browser's own deflate, which
// Node has too. The zips in test/unit/zips/ were made by other tools: Info-ZIP's `zip -9 -r`
// (a folder entry, extra fields), Python's zipfile writing to a stream it cannot seek (data
// descriptors, a UTF-8 name) and Python's zipfile storing (no compression, an archive comment).
// The hostile zips are made here, by patching a good one.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { readZip, makeZip, crc32 } from '../../src/zip.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = name => new Uint8Array(fs.readFileSync(path.join(here, 'zips', name)));
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const forUser = pattern => error => error.forUser === true && pattern.test(error.message);

// Where each record starts, by signature
function offsets(bytes, signature) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = [];
  for (let i = 0; i + 4 <= bytes.length; i++) if (view.getUint32(i, true) === signature) found.push(i);
  return found;
}
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const patch = (bytes, at, value, width = 4) => {
  const copy = bytes.slice();
  const view = new DataView(copy.buffer);
  if (width === 4) view.setUint32(at, value, true); else view.setUint16(at, value, true);
  return copy;
};

test('crc32 agrees with zlib', () => {
  for (const text of ['', 'a', 'The quick brown fox', 'café \u{1F9EC}'.repeat(100)]) {
    const bytes = new TextEncoder().encode(text);
    assert.strictEqual(crc32(bytes), zlib.crc32(bytes));
  }
});

test('zips made by Info-ZIP and Python are read: folders, extra fields, data descriptors, comments, UTF-8 names', async () => {
  const session = fs.readFileSync(path.join(here, 'zips', 'python-stored.zip'));
  const info = await readZip(fixture('infozip.zip'));
  assert.deepStrictEqual(info.entries.map(e => [e.name, e.dir]), [['data/', true], ['data/saved.microbetrace', false], ['notes.txt', false]]);
  const text = await info.entries[1].text();
  assert.strictEqual(JSON.parse(text).data.nodes.length, 50);
  assert.strictEqual(info.entries[1].size, text.length);
  assert.ok(info.entries[1].compressedSize < text.length / 10);
  assert.strictEqual(await info.entries[2].text(), 'hi');

  const streamed = await readZip(new Blob([fixture('python-streamed.zip')]));
  assert.deepStrictEqual(streamed.entries.map(e => e.name), ['saved.microbetrace', 'café-🧬.txt']);
  assert.strictEqual(await streamed.entries[0].text(), text);
  assert.strictEqual(await streamed.entries[1].text(), 'naïve');

  const stored = await readZip(fixture('python-stored.zip').buffer);
  assert.strictEqual(await stored.entries[0].text(), text);
  assert.ok(session.length > text.length, 'a stored entry is not compressed');
});

test('a zip made here round-trips, deflating what gets smaller and storing what does not', async () => {
  const sheet = new Uint8Array([1, 2, 3]);
  const big = 'ACGT'.repeat(10000);
  const blob = await makeZip([['nodes.csv', big], ['café-🧬.xlsx', sheet.buffer], ['empty.txt', ''], ['b.bin', new Blob([sheet])]]);
  assert.strictEqual(blob.type, 'application/zip');
  const bytes = await bytesOf(blob);
  assert.ok(bytes.length < big.length / 20, 'the repetitive text was deflated');
  const { entries } = await readZip(bytes);
  assert.deepStrictEqual(entries.map(e => [e.name, e.size]), [['nodes.csv', big.length], ['café-🧬.xlsx', 3], ['empty.txt', 0], ['b.bin', 3]]);
  assert.strictEqual(await entries[0].text(), big);
  assert.deepStrictEqual(await entries[1].bytes(), sheet);
  assert.strictEqual(await entries[2].text(), '');
  assert.deepStrictEqual(await entries[3].bytes(), sheet);
  // Every entry says its name is UTF-8, so other tools show it right
  for (const at of offsets(bytes, CENTRAL)) assert.ok(new DataView(bytes.buffer).getUint16(at + 8, true) & 0x0800);
});

test('a zip made here is a standard zip: zlib inflates its entries and the CRCs match', async () => {
  const text = 'hello, '.repeat(500);
  const bytes = await bytesOf(await makeZip([['a.txt', text]]));
  const view = new DataView(bytes.buffer);
  const [local] = offsets(bytes, LOCAL);
  assert.strictEqual(view.getUint16(local + 8, true), 8, 'deflated');
  const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  const data = bytes.subarray(start, start + view.getUint32(local + 18, true));
  const inflated = zlib.inflateRawSync(data);
  assert.strictEqual(inflated.toString(), text);
  assert.strictEqual(view.getUint32(local + 14, true), zlib.crc32(inflated));
});

test('what is not a zip, or is a kind it does not read, is refused in plain words', async () => {
  await assert.rejects(readZip(new TextEncoder().encode('{"data":{}}')), forUser(/not a zip file/));
  await assert.rejects(readZip(new Uint8Array(0)), forUser(/not a zip file/));
  const good = await bytesOf(await makeZip([['a.txt', 'hello'.repeat(100)]]));
  const [end] = offsets(good, END);
  await assert.rejects(readZip(patch(good, end + 10, 0xffff, 2)), forUser(/ZIP64/));
  const [central] = offsets(good, CENTRAL);
  await assert.rejects(readZip(patch(good, central + 24, 0xffffffff)), forUser(/ZIP64/));
  await assert.rejects(readZip(patch(good, end + 4, 1, 2)), forUser(/split into several files/));

  const encrypted = await readZip(patch(good, central + 8, 0x0801, 2));
  await assert.rejects(encrypted.entries[0].text(), forUser(/encrypted/));
  const bzip2 = await readZip(patch(good, central + 10, 12, 2));
  await assert.rejects(bzip2.entries[0].text(), forUser(/compressed in a way MicrobeTrace cannot read/));
});

test('hostile zips are refused: bad offsets, overlapping entries, lying sizes, bad CRCs, cut-off data', async () => {
  const good = await bytesOf(await makeZip([['a.txt', 'hello'.repeat(100)], ['b.txt', 'world'.repeat(100)]]));
  const [end] = offsets(good, END);
  const [first, second] = offsets(good, CENTRAL);
  const damaged = forUser(/not a readable zip file, or it is damaged/);

  // The central directory, or an entry's data, said to be beyond the file
  await assert.rejects(readZip(patch(good, end + 16, good.length)), damaged);
  await assert.rejects(readZip(patch(good, first + 42, good.length - 10)), damaged);
  await assert.rejects(readZip(patch(good, first + 20, good.length)), damaged);
  // More entries than the central directory holds
  await assert.rejects(readZip(patch(patch(good, end + 8, 3, 2), end + 10, 3, 2)), damaged);
  // Both entries pointing at the same data: the overlapping zip bomb
  const local = new DataView(good.buffer).getUint32(first + 42, true);
  await assert.rejects(readZip(patch(good, second + 42, local)), damaged);

  // An entry that inflates to more than it declares is stopped at the declared size
  const lying = await readZip(patch(good, first + 24, 10));
  await assert.rejects(lying.entries[0].text(), damaged);
  // ... and one that inflates to less is refused too
  await assert.rejects((await readZip(patch(good, first + 24, 10000))).entries[0].text(), damaged);
  await assert.rejects((await readZip(patch(good, first + 16, 1234))).entries[0].text(), damaged);
  // Deflated data cut short
  const cut = await readZip(patch(good, first + 20, new DataView(good.buffer).getUint32(first + 20, true) - 3));
  await assert.rejects(cut.entries[0].text(), damaged);
  // The second entry is still readable when only the first is bad
  assert.strictEqual(await lying.entries[1].text(), 'world'.repeat(100));
});

test('a small zip that inflates to a lot is stopped at its declared size, not at the end', async () => {
  // 20 MB of zeros deflates to about 20 KB; the entry says it is 1 KB
  const blob = await makeZip([['bomb.json', new Uint8Array(20 * 1024 * 1024)]]);
  const bytes = await bytesOf(blob);
  assert.ok(bytes.length < 100 * 1024);
  const [central] = offsets(bytes, CENTRAL);
  const { entries } = await readZip(patch(bytes, central + 24, 1024));
  await assert.rejects(entries[0].bytes(), forUser(/damaged/));
});
