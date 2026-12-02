// Compressed sessions and stashes use the browser's own gzip (#483). Node has the same
// CompressionStream and DecompressionStream, so the real thing runs here.
import test from 'node:test';
import assert from 'node:assert';
import { gzip, gunzip, gunzipText, isGzip } from '../../src/gzip.js';
import { packStash, stashTextOf, storedName } from '../../src/stashes.js';

const session = () => JSON.stringify({
  data: { nodes: Array.from({ length: 200 }, (_, i) => ({ _id: 'n' + i, seq: 'ACGT'.repeat(100) + i, note: 'café \u{1F9EC}' })), links: [] },
  style: { widgets: { 'link-threshold': 0.015 } }
});

test('a session survives gzip and back unchanged, with non-ASCII text', async () => {
  const text = session();
  const bytes = await gzip(text);
  assert.ok(isGzip(bytes));
  assert.ok(bytes.length < text.length / 5, 'repetitive sequences compress well');
  assert.strictEqual(await gunzipText(bytes), text);
  assert.strictEqual(await gunzipText(new Blob([bytes])), text, 'a Blob (a File) reads too');
});

test('isGzip looks at the magic bytes only', () => {
  assert.ok(isGzip(new Uint8Array([0x1f, 0x8b, 8])));
  assert.ok(!isGzip(new Uint8Array([0x50, 0x4b])));
  assert.ok(!isGzip(new Uint8Array([0x1f])));
  assert.ok(!isGzip(null));
});

test('a gzip bomb is stopped at the limit, with a plain message', async () => {
  // 20 MB of zeros is about 20 KB of gzip; the limit here is 1 MB
  const bomb = await gzip(new Uint8Array(20 * 1024 * 1024));
  assert.ok(bomb.length < 100 * 1024);
  await assert.rejects(gunzip(bomb, 1024 * 1024), error => error.forUser === true && /more than 1 MB once unzipped/.test(error.message));
});

test('something that is not gzip is refused in plain words', async () => {
  await assert.rejects(gunzipText(new TextEncoder().encode('{"data":{}}')), error => error.forUser === true && /not a readable gzip/.test(error.message));
});

test('a stash is packed only when it is big enough and gets clearly smaller', async () => {
  assert.strictEqual(await packStash('{"small":1}'), '{"small":1}');
  const text = session();
  const packed = await packStash(text);
  assert.strictEqual(typeof packed, 'object');
  assert.ok(packed.gzip.length < text.length / 5);
  assert.strictEqual(await stashTextOf(packed), text);
  // Random text does not compress, so it is kept as it is
  const noise = Array.from(crypto.getRandomValues(new Uint8Array(20000)), b => b.toString(16).padStart(2, '0')).join('');
  const hex = await packStash(noise);
  // (hex digits halve in gzip, so this is allowed to pack; incompressible bytes as base64-ish would not)
  assert.ok(typeof hex === 'string' || hex.gzip.length <= noise.length * 0.8);
});

test('older stash strings are still read, and a packed one keeps its sequences file name', async () => {
  assert.strictEqual(await stashTextOf('{"a":1}'), '{"a":1}');
  const name = 'sha256-' + 'a'.repeat(64);
  const text = '{"stored":{"sequences":"' + name + '"},"filler":"' + 'x'.repeat(10000) + '"}';
  const packed = await packStash(text);
  assert.strictEqual(typeof packed, 'object');
  assert.strictEqual(storedName(packed), name);
  assert.strictEqual(storedName(text), name);
  await assert.rejects(stashTextOf({ format: 'other' }), error => error.forUser === true);
  await assert.rejects(stashTextOf(42), error => error.forUser === true);
});
