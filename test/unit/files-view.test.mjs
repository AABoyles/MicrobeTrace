// Unit tests for the pure parts of the Files view's modules (components/files/, #614, #667): what
// a file's name says it is, its trees and sheets on its row, its columns, the files' order, the
// loading settings' help and the API's description of a file.
// Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { isSession, isGzipSession } from '../../components/files/read-file.js';
import { fitTrees, treeChoices } from '../../components/files/trees.js';
import { sheetNote, sheetColumns, isTabular } from '../../components/files/sheets.js';
import { orderFirst } from '../../components/files/order.js';
import { AMBIGUITY_HELP, alsoChosen, metricHelpText } from '../../components/files/load-settings.js';
import { referenceSourceOf, ALIGNER_INPUTS } from '../../components/files/sequence-controls.js';
import { describeFile } from '../../components/files/api.js';

test('sessions, compressed sessions and zips replace the session; other files do not (#483)', () => {
  for (const name of ['a.microbetrace', 'a.HIVTRACE', 'a.zip', 'a.microbetrace.gz', 'b.hivtrace.GZ']) {
    assert.ok(isSession({ name }), name);
  }
  for (const name of ['a.csv', 'a.fasta', 'a.vcf.gz', 'a.gz', 'microbetrace.csv']) {
    assert.ok(!isSession({ name }), name);
  }
  assert.ok(isGzipSession({ name: 'x.microbetrace.gz' }));
  assert.ok(!isGzipSession({ name: 'x.microbetrace' }));
});

test('a file of fewer than two trees offers no choice, and drops a saved one (#316)', () => {
  const file = { tree: 3 };
  assert.strictEqual(fitTrees(file, null), null);
  assert.ok(!('tree' in file));
  const one = { tree: 0 };
  assert.strictEqual(fitTrees(one, { count: 1, shown: [] }), null);
  assert.ok(!('tree' in one));
});

test('a saved tree the file no longer has is dropped, and one it has is kept (#316)', () => {
  const trees = { count: 3, shown: [{ index: 0, name: 'a' }, { index: 1, name: 'b' }, { index: 2, name: 'c' }] };
  for (const tree of [3, -1, 1.5, '1']) {
    const file = { tree };
    assert.strictEqual(fitTrees(file, trees), trees);
    assert.ok(!('tree' in file), String(tree));
  }
  const file = { tree: 2 };
  fitTrees(file, trees);
  assert.strictEqual(file.tree, 2);
});

test('the Tree menu numbers trees from 1, in order, and adds the one read when it is not listed (#310)', () => {
  const trees = { count: 5000, shown: [{ index: 0, name: 'first' }, { index: 4999, name: '' }] };
  assert.deepStrictEqual(treeChoices(trees, 0).map(c => c.value), ['0', '4999']);
  const choices = treeChoices(trees, 41);
  assert.deepStrictEqual(choices.map(c => c.value), ['0', '41', '4999']);
  assert.strictEqual(choices[0].text, '1. first');
  assert.strictEqual(choices[1].text, '42');
  assert.match(choices[2].text, /^5.?000$/);
  // The listed trees are not changed
  assert.strictEqual(trees.shown.length, 2);
});

test('the sheet note names the sheet read and the sheets skipped (#307)', () => {
  assert.strictEqual(sheetNote({ usable: ['A'], hidden: [], empty: [] }, 'A'), '');
  assert.strictEqual(sheetNote({ usable: ['A', 'B'], hidden: [], empty: [] }, 'B'), 'Reading the sheet “B”.');
  assert.strictEqual(sheetNote({ usable: ['A'], hidden: ['H'], empty: [] }, 'A'),
    'Reading the sheet “A”. Skipped 1 hidden (“H”) sheet.');
  assert.strictEqual(sheetNote({ usable: ['A'], hidden: ['H'], empty: ['E', 'F'] }, 'A'),
    'Reading the sheet “A”. Skipped 1 hidden (“H”) and 2 empty (“E”, “F”) sheets.');
});

test('a sheet\'s columns are its rows\' keys, in the order first seen', () => {
  assert.deepStrictEqual(sheetColumns([{ id: 1, a: 2 }, { b: 3, id: 4 }, {}]), ['id', 'a', 'b']);
  assert.deepStrictEqual(sheetColumns([]), []);
});

test('a text file is a table when its rows have as many columns as its header', () => {
  assert.ok(isTabular([['a', 'b'], ['1', '2'], ['3', '4']]));
  // Prose: the commas fall anywhere
  assert.ok(!isTabular([['Some notes', ' with commas'], ['more'], ['and', 'more', 'here'], ['x']]));
  // A file cut off mid-row ends in a short row, which doesn't make it prose
  assert.ok(isTabular([['a', 'b', 'c'], ['1', '2', '3'], ['4']]));
  // A header alone is no table
  assert.ok(!isTabular([['a', 'b']]));
  assert.ok(!isTabular([]));
});

test('reordering puts the named files first, in the order named, and keeps the rest as they were', () => {
  const files = [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }];
  const named = name => files.find(f => f.name === name);
  assert.deepStrictEqual(orderFirst(files, ['c', 'missing', 'a'], named).map(f => f.name), ['c', 'a', 'b', 'd']);
  assert.deepStrictEqual(orderFirst(files, [], named), files);
});

test('the other metrics to compute leave out the distance metric and unknown names (#386)', () => {
  const metrics = { tn93: {}, snps: {}, hamming: {} };
  assert.deepStrictEqual(alsoChosen(['tn93', 'snps', 'constructor', 'nope'], 'tn93', metrics), ['snps']);
  assert.deepStrictEqual(alsoChosen(null, 'tn93', metrics), []);
});

test('a metric\'s help says its unit, and an unknown metric has none (#272, #386)', () => {
  const help = { tn93: ['Tamura-Nei.', 'substitutions per site'] };
  assert.deepStrictEqual(metricHelpText(help, 'tn93'), {
    help: 'Tamura-Nei.',
    unit: 'In substitutions per site. Same setting as Link Threshold in Settings.'
  });
  assert.deepStrictEqual(metricHelpText(help, 'constructor'), { help: '', unit: '' });
  assert.ok(Object.keys(AMBIGUITY_HELP).includes('HIVTRACE-G'));
});

test('the reference comes from the first source that is on, or a consensus', () => {
  const from = on => key => key === 'reference-source-' + on;
  assert.strictEqual(referenceSourceOf(from('file')), 'file');
  assert.strictEqual(referenceSourceOf(from('first')), 'first');
  assert.strictEqual(referenceSourceOf(() => false), 'consensus');
  assert.deepStrictEqual(Object.keys(ALIGNER_INPUTS), ['match', 'mismatch', 'gapOpen', 'gapExtend', 'band']);
});

test('a file is described by how it is read, its columns, its trees and its problem', () => {
  const file = { name: 'a.nex', extension: 'nex', format: 'newick', field1: 'None', tree: 2 };
  const headers = ['x'];
  const described = describeFile(file, {
    problem: '', headers, sheets: [],
    trees: { count: 4, shown: [{ index: 0, name: 'one' }, { index: 3, name: '' }] }
  });
  assert.strictEqual(described.problem, null);
  assert.deepStrictEqual(described.headers, ['x']);
  assert.notStrictEqual(described.headers, headers);
  assert.strictEqual(described.treeCount, 4);
  assert.strictEqual(described.tree, 3);
  assert.deepStrictEqual(described.trees, [{ number: 1, name: 'one' }, { number: 4, name: '' }]);
  const plain = describeFile({ name: 'b.csv' }, { problem: 'No ID column', headers: undefined, sheets: [], trees: null });
  assert.strictEqual(plain.problem, 'No ID column');
  assert.deepStrictEqual(plain.headers, []);
  assert.ok(!('treeCount' in plain));
});
