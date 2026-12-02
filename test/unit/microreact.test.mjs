// Microreact projects (#310): detection (and that other JSON is not taken for one), the
// embedded tables and trees, URL-only files, and malformed input.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as microreact from '../../src/formats/microreact.js';
import { detectFormat, guessByName, isComposite, loadRank } from '../../src/formats/index.js';
import { readParts } from '../../src/formats/composite.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
const project = fs.readFileSync(new URL('../e2e/fixtures/outbreak.microreact', import.meta.url), 'utf8');

test('a project is detected from its contents, and by its extension', () => {
  assert.deepStrictEqual(detectFormat(project, 'x.json'), { kind: 'microreact', delimiter: ',' });
  assert.strictEqual(detectFormat(project, 'x.microreact').kind, 'microreact');
  assert.strictEqual(guessByName('x.microreact'), 'microreact');
  assert.ok(isComposite('microreact'));
  assert.strictEqual(loadRank('microreact'), loadRank('newick'));
});

test('other JSON is not a Microreact project', () => {
  const session = JSON.stringify({ meta: {}, data: { nodes: [], links: [] }, files: [], style: {} });
  const hivtrace = JSON.stringify({ trace_results: { 'Network Summary': {}, Nodes: [], Edges: [] } });
  const auspice = JSON.stringify({ version: 'v2', meta: { title: 'x' }, tree: { name: 'root', children: [] } });
  for (const text of [session, hivtrace, auspice, '{"datasets": 3}', '[{"datasets": {}}]', '{"a":1}', '{"datasets":{}, broken']) {
    assert.notStrictEqual(detectFormat(text, 'x.json').kind, 'microreact', text);
  }
});

test('its table gives nodes, with coordinates from the map, and its tree the Newick tree', () => {
  const parts = readParts(microreact.parse(project, { fileName: 'o.microreact' }));
  assert.deepStrictEqual(parts.kinds, ['newick', 'node']);
  assert.strictEqual(parts.tree, '((S1:0.01,S2:0.02):0.03,(S3:0.01,S4:0.02):0.04);');
  assert.deepStrictEqual(parts.nodes.rows.map(r => r._id), ['S1', 'S2', 'S3', 'S4']);
  assert.strictEqual(parts.nodes.rows[2].city, 'Boston');
  assert.strictEqual(parts.nodes.rows[2].latitude, '42.36');
  assert.strictEqual(parts.nodes.rows[2].longitude, '-71.06');
});

test('a table kept at a URL is skipped, and named in a warning', () => {
  const warnings = microreact.parse(project).warnings;
  assert.ok(warnings.some(w => /URL/.test(w) && /dataset-2/.test(w)), warnings.join('|'));
  assert.ok(warnings.some(w => /colours and styling/.test(w)));
});

test('a project with only URLs, or nothing, cannot be read', () => {
  const only = { datasets: { a: { id: 'a', file: 'f' } }, files: { f: { url: 'https://example.org/a.csv' } } };
  assert.throws(() => microreact.parse(JSON.stringify(only)), /no data table or tree.*URL/);
  assert.throws(() => microreact.parse('{"datasets": {}, "files": {}}'), /no data table or tree/);
  assert.throws(() => microreact.parse('not json'), /not JSON/);
  assert.throws(() => microreact.parse('{"a": 1}'), /not a Microreact project/);
});

test('a tree with no lengths is left out with a warning, and the table still loads', () => {
  const p = JSON.parse(project);
  p.files['file-2'].blob = '((S1,S2),(S3,S4));';
  const parts = microreact.parse(JSON.stringify(p));
  assert.strictEqual(parts.tree, undefined);
  assert.ok(parts.warnings.some(w => /no branch lengths/.test(w)));
  assert.strictEqual(parts.nodes.length, 4);
});

test('a hostile project: __proto__ keys, reserved columns, a missing ID column, inline rows', () => {
  const p = `{
    "datasets": {
      "a": { "file": "f", "idFieldName": "id" },
      "b": { "file": "g", "idFieldName": "nope" },
      "c": { "data": [{ "id": " X ", "origin": "evil", "seq": "ACGT", "__proto__": { "polluted": 1 }, "n": 3 }] }
    },
    "files": { "f": { "blob": "id,seq,origin\\n__proto__,A,B\\n\\n" }, "g": { "blob": "name\\nz\\n" } }
  }`;
  const parts = microreact.parse(p);
  assert.deepStrictEqual(parts.nodes.map(n => n._id), ['__proto__', 'X']);
  assert.strictEqual(Object.getPrototypeOf(parts.nodes[0]), Object.prototype);
  assert.strictEqual(parts.nodes[1].origin, undefined);
  assert.strictEqual(parts.nodes[1].seq, undefined);
  assert.strictEqual(parts.nodes[1].n, 3);
  assert.ok(parts.warnings.some(w => /no ID column/.test(w)));
  assert.ok(parts.warnings.some(w => /keeps for itself/.test(w)));
  assert.strictEqual(({}).polluted, undefined);
  readParts(parts);
});

test('a base64 data URL file is decoded', () => {
  const blob = 'data:text/csv;base64,' + Buffer.from('id,x\nA,1\n').toString('base64');
  const parts = microreact.parse(JSON.stringify({ datasets: { a: { file: 'f' } }, files: { f: { blob } } }));
  assert.deepStrictEqual(parts.nodes, [{ _id: 'A', x: '1' }]);
});
