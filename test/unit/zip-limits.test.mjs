// Unit tests for src/zip-limits.js (#404): a zip that declares a huge size is refused before
// anything is inflated, using a real zip built here and JSZip's own entries.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { zipProblem, MAX_ZIP_ENTRY_BYTES } from '../../src/zip-limits.js';

const JSZip = createRequire(import.meta.url)('jszip');

// A zip with one stored entry, whose central directory and local header are then patched to
// claim `declared` bytes
async function zipDeclaring(declared) {
  const zip = new JSZip();
  zip.file('bomb.json', '{}', { compression: 'STORE' });
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const view = new DataView(bytes.buffer);
  for (let i = 0; i + 28 < bytes.length; i++) {
    // Central directory header (uncompressed size at +24) and local header (at +22)
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, declared, true);
    if (view.getUint32(i, true) === 0x04034b50) view.setUint32(i + 22, declared, true);
  }
  return JSZip.loadAsync(bytes);
}
const entriesOf = zip => { const e = []; zip.forEach((p, entry) => { if (!entry.dir) e.push(entry); }); return e; };

test('a small zip passes', async () => {
  assert.strictEqual(zipProblem('a.zip', entriesOf(await zipDeclaring(2))), null);
});

test('a zip that declares a huge entry is refused with a plain message, without inflating it', async () => {
  const zip = await zipDeclaring(MAX_ZIP_ENTRY_BYTES + 1);
  const message = zipProblem('bomb.zip', entriesOf(zip));
  assert.match(message, /"bomb\.zip" was not opened: a file inside it would be 256 MB.* the limit is 256 MB/);
});

test('the running total is capped, as are the entry count and unknown sizes', async () => {
  const [entry] = entriesOf(await zipDeclaring(100));
  assert.match(zipProblem('t.zip', [entry, entry, entry], { total: 250 }), /more than/);
  assert.strictEqual(zipProblem('t.zip', [entry, entry], { total: 250 }), null);
  assert.match(zipProblem('t.zip', [entry, entry], { count: 1 }), /too many files/);
  assert.match(zipProblem('t.zip', [{}]), /not known/);
});
