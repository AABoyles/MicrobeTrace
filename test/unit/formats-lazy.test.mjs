// The format readers and writers, the allele distances and the stash store load when they are
// first used, not with the page (Refs #421): the formats list (src/formats/index.js) holds small
// descriptors (NAME-file.js) whose parse loads the reader. These check that each descriptor and
// its reader agree, and that none of the lazy modules is in the app shell. Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { formats } from '../../src/formats/index.js';

const require = createRequire(import.meta.url);
const { shellList, root } = require('../../scripts/build-sw.js');
const skip = fs.existsSync(path.join(root, 'dist', 'versions.json')) ? false : 'dist/ is missing: run `npm run bundle`';

const lazy = formats.filter(format => typeof (/** @type {any} */ (format)).load === 'function');

test('the formats that load a reader are the composite ones and MEGA and the allele profiles', () => {
  assert.deepStrictEqual(lazy.map(f => f.name).sort(), ['auspice', 'genbank', 'mega', 'microreact', 'mstree', 'nexus', 'profile']);
});

test("a descriptor and its reader give the same name, label, detect and kinds", async () => {
  for (const format of /** @type {any[]} */ (lazy)) {
    const reader = await format.load();
    for (const key of ['name', 'label', 'button', 'extensions', 'carries', 'matchName', 'detect']) {
      assert.strictEqual(reader[key], format[key], `${format.name}: ${key}`);
    }
    assert.strictEqual(typeof reader.parse, 'function', format.name);
  }
});

test("a descriptor's parse runs its reader's, and resolves to what it returns", async () => {
  const mega = /** @type {any} */ (formats.find(f => f.name === 'mega'));
  const parsed = await mega.parse('#mega\n!Title t;\n#a\nACGT\n#b\nACGA\n');
  assert.deepStrictEqual(parsed, (await mega.load()).parse('#mega\n!Title t;\n#a\nACGT\n#b\nACGA\n'));
  assert.strictEqual(parsed.kind, 'sequences');
  // A reader's error is the parse's rejection
  await assert.rejects(formats.find(f => f.name === 'auspice').parse('{"version":"v2","meta":{}}'));
});

test('the readers, writers, allele distances and stash store are not in the app shell', { skip }, () => {
  const shell = new Set(shellList());
  for (const file of ['src/formats/index.js', 'src/formats/nexus-file.js', 'src/formats/profile-file.js', 'src/opfs-support.js', 'src/allele-calls.js']) {
    assert.ok(shell.has(file), file + ' should be in the shell');
  }
  const later = ['nexus', 'mega', 'genbank', 'auspice', 'microreact', 'mstree', 'profile', 'composite', 'graph-read', 'graphml', 'phylip-write']
    .map(name => `src/formats/${name}.js`)
    .concat(['src/alleles.js', 'src/stashes.js', 'src/opfs-store.js', 'src/distance-store.js']);
  for (const file of later) {
    assert.ok(fs.existsSync(path.join(root, file)), file + ' exists');
    assert.ok(!shell.has(file), file + ' should load on first use, not with the page');
  }
});
