// Unit tests for composite formats: one file that holds several kinds of data (#308, #309,
// #310, #316). readParts checks what such a format's parse gives and puts each part in the
// shape its kind's reader takes; this runs a part through those readers, as the Files view does.
// Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readParts } from '../../src/formats/composite.js';
import { formats, loadRank, isComposite, detectFormat } from '../../src/formats/index.js';
import * as links from '../../src/formats/links.js';
import * as nodes from '../../src/formats/nodes.js';
import * as fasta from '../../src/formats/fasta.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');

// A format for these tests only, never listed in the app: a "#MIX" line, then a tree, nodes and
// sequences
const mix = {
  name: 'test-mix', label: 'a test mix', button: 'Mix', extensions: ['mix'],
  carries: ['node', 'newick', 'fasta'],
  matchName: extension => extension === 'mix',
  detect: text => text.startsWith('#MIX'),
  parse: async () => ({
    tree: '(A:1,B:2);',
    nodes: [{ _id: 'A', county: 'X', tags: ['p', 'q'] }, { _id: 'B', county: 'Y', seq: 'ACGT' }],
    sequences: [{ id: 'C', seq: 'ACGA', description: 'third' }],
    warnings: ['one tip had no date']
  })
};

test('a composite format is told by its carries, and loads at the first kind it carries', () => {
  formats.unshift(mix);
  try {
    assert.ok(isComposite('test-mix'));
    assert.ok(!isComposite('node') && !isComposite('fasta') && !isComposite('nope'));
    assert.strictEqual(loadRank('test-mix'), loadRank('newick'));
    assert.deepStrictEqual(['profile', 'fasta', 'node', 'link', 'matrix', 'newick', undefined].map(loadRank), [5, 4, 3, 2, 1, 0, 6]);
    // Detected from its contents, with no delimiter of its own
    assert.deepStrictEqual(detectFormat('#MIX\n(A:1,B:2);\n', 'x.txt'), { kind: 'test-mix', delimiter: ',' });
  } finally {
    formats.shift();
  }
});

test('the parts come out in the load order, each in its reader\'s shape', async () => {
  const parts = readParts(await mix.parse());
  assert.deepStrictEqual(parts.kinds, ['newick', 'node', 'fasta']);
  assert.strictEqual(parts.tree, '(A:1,B:2);');
  assert.deepStrictEqual(parts.warnings, ['one tip had no date']);
  assert.strictEqual(parts.nodes.seq, true);
  // As the Files view reads them: the nodes as a node list's rows, the sequences as FASTA's
  const origin = ['m.mix'];
  const n = nodes.parse(null, { field1: '_id', field2: 'seq', origin, rows: parts.nodes.rows });
  assert.deepStrictEqual(n.nodes, [
    { _id: 'A', seq: undefined, origin, county: 'X', tags: 'p; q' },
    { _id: 'B', seq: 'ACGT', origin, county: 'Y' }
  ]);
  assert.deepStrictEqual(n.fields, ['county', 'tags']);
  const f = fasta.parse(null, { sequences: parts.sequences, origin });
  assert.deepStrictEqual(f.nodes, [{ _id: 'C', seq: 'ACGA', origin, description: 'third' }]);
});

test('links are read as a link list\'s rows, with a distance when any has one', () => {
  const parts = readParts({ links: [{ source: 'a', target: 'b', distance: 0.1, kind: 'x' }, { source: 'b', target: '' }] });
  assert.deepStrictEqual(parts.kinds, ['link']);
  assert.strictEqual(parts.links.distance, true);
  const l = links.parse(null, { field1: 'source', field2: 'target', field3: 'distance', metric: 'tn93', origin: ['f'], rows: parts.links.rows });
  assert.deepStrictEqual(l.links.map(x => [x.source, x.target, x.tn93, x.kind]), [['a', 'b', 0.1, 'x']]);
  assert.strictEqual(l.blanks, 1);
  assert.strictEqual(readParts({ links: [{ source: 'a', target: 'b' }] }).links.distance, false);
});

test('parts that are the wrong shape, or none at all, are refused with a reason', () => {
  assert.throws(() => readParts(null), /read as nothing/);
  assert.throws(() => readParts({}), /holds no tree, distances, links, nodes, sequences or allele profiles/);
  assert.throws(() => readParts({ tree: 5 }), /tree is not text/);
  assert.throws(() => readParts({ nodes: 'a,b' }), /nodes are not a list/);
  assert.throws(() => readParts({ nodes: [{ _id: 'a' }, 'b'] }), /Node 2 is not a record/);
  assert.throws(() => readParts({ sequences: [null] }), /Sequence 1 is not a record/);
});

test('a field from the file is never the prototype, and objects are dropped', () => {
  const hostile = JSON.parse('{"nodes": [{"_id": "a", "__proto__": {"polluted": 1}, "constructor": "c", "nested": {"x": 1}}]}');
  const row = readParts(hostile).nodes.rows[0];
  assert.deepStrictEqual(Object.keys(row), ['_id', 'constructor']);
  assert.strictEqual(Object.getPrototypeOf(row), Object.prototype);
  assert.strictEqual(/** @type {any} */ ({}).polluted, undefined);
});
