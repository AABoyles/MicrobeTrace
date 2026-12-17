// The files in workers/ are ES modules (#334): none loads anything with importScripts,
// each (bar the helper modules) exports handle(message, post), and importing one
// starts nothing, so a test can call its functions. Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { replies } = require('../golden/harness.js');

const dir = path.join(__dirname, '../../workers');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
const helpers = ['flat-tree.js', 'serve.js', 'cells.js', 'messages.js'];

test('no worker is a classic script', () => {
  for (const file of files) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.ok(!/importScripts/.test(source.replace(/\/\/.*$/gm, '')), file + ' uses importScripts');
  }
});

test('every worker exports handle and importing it sets no onmessage', async () => {
  for (const file of files.filter(f => !helpers.includes(f))) {
    const module = await import(pathToFileURL(path.join(dir, file)).href);
    assert.strictEqual(typeof module.handle, 'function', file);
  }
  assert.strictEqual(globalThis.onmessage, undefined);
});

test('handle replies through post with the buffer it transfers', async () => {
  const [reply] = await replies('workers/compute-ambiguity-counts.js', ['ACGT', 'ACNT']);
  assert.deepStrictEqual(Array.from(new Float32Array(reply.counts)), [0, 0.25]);
});
