// GrapeTree files (#312): an MSTree written as Newick is a network whose branch lengths are
// distances between adjacent isolates, so it is read as links, not as a tree with patristic distances.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as mstree from '../../src/formats/mstree.js';
import { readTable } from '../../src/formats/profile.js';
import { readParts } from '../../src/formats/composite.js';
import { detectFormat, guessByName } from '../../src/formats/index.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
const fixture = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');

test('an MSTree is taken for one by its name, an ordinary tree is not', () => {
  const text = fixture('grapetree-mstree.nwk');
  assert.strictEqual(detectFormat(text, 'grapetree-mstree.nwk').kind, 'mstree');
  assert.strictEqual(detectFormat(text, 'ms_tree.nwk').kind, 'mstree');
  assert.strictEqual(guessByName('x.mstree'), 'mstree');
  assert.strictEqual(detectFormat(text, 'tree.nwk').kind, 'newick');
  assert.strictEqual(guessByName('tree.nwk'), 'newick');
});

test('branches become links with their own lengths, internal named nodes are nodes', () => {
  const r = readParts(mstree.parse(fixture('grapetree-mstree.nwk')));
  assert.deepStrictEqual(r.kinds, ['link', 'node']);
  assert.strictEqual(r.nodes.rows.length, 9);
  const key = l => [l.source, l.target].sort().join('-');
  const links = Object.fromEntries(r.links.rows.map(l => [key(l), l.distance]));
  assert.strictEqual(Object.keys(links).length, 8);
  // S3 is an internal node, and S4's distance to it is its branch (2), not a path through the tree
  assert.strictEqual(links['S3-S4'], 2);
  assert.strictEqual(links['S3-S5'], 0);
  assert.strictEqual(links['S2-S3'], 3);
  assert.strictEqual(links['S1-S2'], 4);
  assert.strictEqual(links['S1-S9'], 2);
  assert.strictEqual(links['S4-S5'], undefined);
  assert.strictEqual(links['S1-S4'], undefined);
});

test('unnamed internal nodes are skipped over with their lengths summed, and a warning', () => {
  const r = mstree.parse('((A:1,B:2):3,C:4)R:0;');
  const d = Object.fromEntries(r.links.map(l => [[l.source, l.target].sort().join('-'), l.distance]));
  assert.deepStrictEqual(d, { 'A-B': 3, 'A-R': 4, 'B-R': 5, 'C-R': 4 });
  assert.ok(r.warnings.some(w => /unnamed/.test(w)));
});

test('quotes and comments are handled; bad trees throw plainly', () => {
  const r = mstree.parse("('a b':2,[c]B:1)'R''x':3;");
  assert.deepStrictEqual(r.nodes.map(n => n._id).sort(), ["R'x", 'B', 'a b'].sort());
  assert.throws(() => mstree.parse('(A,B)C;'), /no branch lengths/);
  assert.throws(() => mstree.parse('(A:1,A:2)R;'), /more than one/);
  assert.throws(() => mstree.parse('(A:1,B:2;'), /unbalanced/);
  assert.throws(() => mstree.parse('A:1);'), /unmatched/);
  assert.doesNotThrow(() => { try { mstree.parse(']]]:1(;'); } catch { /* an Error is fine; a hang is not */ } });
  const deep = '('.repeat(20000) + 'A:1' + ')B:1'.repeat(1) + ')'.repeat(19999) + ';';
  assert.ok(mstree.parse(deep).nodes.length >= 1);
});

test("GrapeTree's profile (header starting with #, comment columns) and metadata (ID) read", () => {
  const rows = fixture('grapetree-profile.tsv').trim().split('\n').map(l => l.split('\t'));
  const p = readTable(rows);
  assert.deepStrictEqual(p.loci, ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8']);
  assert.deepStrictEqual(p.nodes.map(n => n._id), ['S1', 'S2', 'S3', 'S4']);
  assert.ok(!p.fields.includes('#note'));
  assert.strictEqual(detectFormat(fixture('grapetree-profile.tsv'), 'p.tsv').kind, 'profile');
  assert.strictEqual(detectFormat(fixture('grapetree-metadata.tsv'), 'm.tsv').kind, 'node');
});
