// Unit tests for what the format modules in src/formats parse (#337): the plain data they
// give for FASTA, link lists, node lists and Newick trees, with no session or page.
// Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import * as fasta from '../../src/formats/fasta.js';
import * as links from '../../src/formats/links.js';
import * as nodes from '../../src/formats/nodes.js';
import * as newick from '../../src/formats/newick.js';
import * as matrix from '../../src/formats/matrix.js';
import { textProblem } from '../../src/formats/shared.js';
import { detectFormat } from '../../src/formats/index.js';
import { cleanID, claimId, NODE_OWN, LINK_OWN, renamedNote } from '../../src/formats/shared.js';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
globalThis.Papa = require('papaparse');
globalThis.patristic = require('patristic');
const XLSX = globalThis.XLSX = require('@e965/xlsx');
const { parseFasta } = require('../../workers/parse-fasta.js');

const origin = ['file.csv'];

test('claimId trims an ID, counts a blank, and counts a repeat while still returning it', () => {
  assert.strictEqual(cleanID('  a '), 'a');
  assert.strictEqual(cleanID(null), '');
  assert.strictEqual(cleanID(7), '7');
  const tally = { blanks: 0, duplicates: 0 }, seen = new Set();
  assert.strictEqual(claimId(' a', seen, tally), 'a');
  assert.strictEqual(claimId('a ', seen, tally), 'a');
  assert.strictEqual(claimId('', seen, tally), null);
  assert.strictEqual(claimId(undefined, seen, tally), null);
  assert.deepStrictEqual(tally, { blanks: 2, duplicates: 1 });
});

test('FASTA gives a node for each sequence, and says when there are none', () => {
  const sequences = parseFasta('>a\nAC\nGT\n>b\nTTTT\n');
  const result = fasta.parse('', { sequences, origin });
  assert.deepStrictEqual(result.nodes, [{ _id: 'a', seq: 'ACGT', origin }, { _id: 'b', seq: 'TTTT', origin }]);
  assert.strictEqual(result.total, 2);
  assert.deepStrictEqual([...result.ids], ['a', 'b']);
  assert.strictEqual(result.problem, undefined);
  const none = fasta.parse('', { sequences: parseFasta('no header here'), origin });
  assert.match(none.problem, /holds no sequences/);
  assert.deepStrictEqual(none.nodes, []);
});

test('FASTA keeps a header\'s description as a node field, and writes it back in the header (#412)', () => {
  const result = fasta.parse('', { sequences: parseFasta('>MN908947.3 SARS-CoV-2 Wuhan-Hu-1\nAC\n>b\nGT\n'), origin });
  assert.deepStrictEqual(result.nodes, [
    { _id: 'MN908947.3', seq: 'AC', origin, description: 'SARS-CoV-2 Wuhan-Hu-1' },
    { _id: 'b', seq: 'GT', origin }
  ]);
  assert.deepStrictEqual(result.fields, ['description']);
  assert.deepStrictEqual(fasta.parse('', { sequences: parseFasta('>a\nAC\n'), origin }).fields, []);
  assert.strictEqual(fasta.header(result.nodes[0]), 'MN908947.3 SARS-CoV-2 Wuhan-Hu-1');
  assert.strictEqual(fasta.header(result.nodes[1]), 'b');
  assert.strictEqual(fasta.header({ _id: 'x', description: 'two\nlines ' }), 'x two lines');
  assert.strictEqual(fasta.header({ _id: 'x', description: null }), 'x');
  // Written and read again, the file is the same
  const written = result.nodes.map(n => '>' + fasta.header(n) + '\n' + n.seq).join('\n');
  assert.deepStrictEqual(fasta.parse('', { sequences: parseFasta(written), origin }).nodes, result.nodes);
});

test('a node list keeps ZIP codes\' leading zeros, and reads years and yyyymmdd days as numbers (#407, #410)', () => {
  const r = nodes.parse('id,zip,year,day,n\na,02139,2020,20200314,0.5\n', { field1: 'id', field2: 'None', origin });
  assert.deepStrictEqual(r.nodes[0], { _id: 'a', seq: '', origin, zip: '02139', year: 2020, day: 20200314, n: 0.5 });
  const l = links.parse('s,t,zip\na,b,02139\n', { field1: 's', field2: 't', field3: 'None', metric: 'd', origin });
  assert.strictEqual(l.links[0].zip, '02139');
});

test('FASTA counts repeated and blank IDs, keeping the repeats for the caller to merge', () => {
  const result = fasta.parse('', { sequences: parseFasta('>a\nAC\n>a\nGT\n>\nTT\n> b \nCC\n'), origin });
  assert.deepStrictEqual(result.nodes.map(n => n._id), ['a', 'a', 'b']);
  assert.strictEqual(result.duplicates, 1);
  assert.strictEqual(result.blanks, 1);
  assert.strictEqual(result.total, 4);
});

test('a link list gives its links with distances, and its nodes once each', () => {
  const text = 'source,target,distance,note\na,b,0.5,x\nb,c,0.25,y\n';
  const r = links.parse(text, { field1: 'source', field2: 'target', field3: 'distance', metric: 'tn93', origin });
  assert.strictEqual(r.total, 2);
  assert.deepStrictEqual(r.links.map(l => [l.source, l.target, l.tn93, l.note, l.visible]), [['a', 'b', 0.5, 'x', true], ['b', 'c', 0.25, 'y', true]]);
  assert.deepStrictEqual(r.nodes, [{ _id: 'a', origin }, { _id: 'b', origin }, { _id: 'c', origin }]);
  assert.deepStrictEqual(r.fields, ['source', 'target', 'distance', 'note']);
  assert.deepStrictEqual([r.noColumn, r.missing, r.bad, r.blanks], [0, 0, 0, 0]);
  assert.strictEqual(r.links[0].origin, origin);
});

test('a link list with no distance column marks its links unmeasured', () => {
  const r = links.parse('s,t\na,b\nb,c\n', { field1: 's', field2: 't', field3: 'None', metric: 'tn93', origin });
  assert.strictEqual(r.noColumn, 2);
  assert.ok(r.links.every(l => l.unmeasured === true && !('tn93' in l)));
});

test('empty and unreadable distances are counted and left off, not read as 0 or NaN', () => {
  const text = 's,t,d\na,b,\nb,c,far\nc,d,"0,5"\nd,e,1e-3\ne,f,Infinity\n';
  const r = links.parse(text, { field1: 's', field2: 't', field3: 'd', metric: 'd', origin });
  assert.strictEqual(r.missing, 1);
  assert.strictEqual(r.bad, 1);
  assert.strictEqual(r.badExample, 'far');
  assert.deepStrictEqual(r.links.map(l => l.d), [undefined, undefined, 0.5, 0.001, Infinity], 'Infinity is a saturated distance (#422)');
  // A distance column that is not the metric's is copied under the metric
  const other = links.parse('s,t,len\na,b,3\nb,c,\n', { field1: 's', field2: 't', field3: 'len', metric: 'tn93', origin });
  assert.deepStrictEqual(other.links.map(l => l.tn93), [3, undefined]);
  assert.strictEqual(other.links[0].len, 3);
  assert.strictEqual(other.missing, 1);
});

test('links with a blank end are skipped and counted, and IDs are cleaned and kept as text', () => {
  const text = 's,t\n 007 , 1E3 \n,b\na,\nx,y\n';
  const r = links.parse(text, { field1: 's', field2: 't', field3: 'None', metric: 'tn93', origin });
  assert.strictEqual(r.blanks, 2);
  assert.deepStrictEqual(r.links.map(l => [l.source, l.target]), [['007', '1E3'], ['x', 'y']]);
  // The lone endpoints are still nodes, as the load has always made them
  assert.deepStrictEqual(r.nodes.map(n => n._id), ['007', '1E3', 'b', 'a', 'x', 'y']);
  assert.strictEqual(r.total, 4);
});

test('a link list reads tab-separated text, and rows the worker already read', () => {
  const tab = links.parse('s\tt\td\na\tb\t1\n', { field1: 's', field2: 't', field3: 'd', metric: 'd', origin, delimiter: '\t' });
  assert.deepStrictEqual(tab.links.map(l => [l.source, l.target, l.d]), [['a', 'b', 1]]);
  const given = links.parse('', { field1: 's', field2: 't', field3: 'None', metric: 'd', origin, rows: [{ s: 'a', t: 'b', extra: 1 }], fields: ['s', 't', 'extra', 'unused'] });
  assert.deepStrictEqual(given.fields, ['s', 't', 'extra', 'unused']);
  assert.strictEqual(given.links.length, 1);
});

test('a link list that was cut off in a row, or holds no rows, still parses what it has', () => {
  const r = links.parse('s,t,d\na,b,1\nc', { field1: 's', field2: 't', field3: 'd', metric: 'd', origin });
  assert.deepStrictEqual(r.links.map(l => [l.source, l.target]), [['a', 'b']]);
  assert.strictEqual(r.blanks, 1);
  assert.strictEqual(links.parse('', { field1: 's', field2: 't', field3: 'None', metric: 'd', origin }).links.length, 0);
});

test('a node list gives a node per row with its other columns, and keeps IDs and sequences as text', () => {
  const text = 'id,seq,date,n\n007,ACGT,2020-01-02,5\n1E3,,2021,6\n';
  const r = nodes.parse(text, { field1: 'id', field2: 'seq', origin });
  assert.deepStrictEqual(r.nodes, [
    { _id: '007', seq: 'ACGT', origin, date: '2020-01-02', n: 5 },
    { _id: '1E3', seq: '', origin, date: 2021, n: 6 },
  ]);
  assert.deepStrictEqual(r.fields, ['date', 'n']);
  assert.strictEqual(r.total, 2);
  assert.deepStrictEqual([r.blanks, r.duplicates], [0, 0]);
});

test('a node list with no sequence column gives empty sequences', () => {
  const r = nodes.parse('id,group\na,x\n', { field1: 'id', field2: 'None', origin });
  assert.deepStrictEqual(r.nodes, [{ _id: 'a', seq: '', origin, group: 'x' }]);
  assert.deepStrictEqual(r.fields, ['id', 'group'].filter(f => f !== 'id'));
});

test('a node list counts repeated and blank IDs, and a blank row adds no fields', () => {
  const text = 'id,a,b\nx,1,2\nx,3,4\n,5,6\n y ,7,8\n';
  const r = nodes.parse(text, { field1: 'id', field2: 'None', origin });
  assert.deepStrictEqual(r.nodes.map(n => n._id), ['x', 'x', 'y']);
  assert.strictEqual(r.duplicates, 1);
  assert.strictEqual(r.blanks, 1);
  assert.strictEqual(r.total, 4);
  assert.deepStrictEqual([...r.ids], ['x', 'y']);
  const onlyBlank = nodes.parse('id,a\nx,1\n,2\n', { field1: 'id', field2: 'None', origin });
  assert.deepStrictEqual(onlyBlank.fields, ['a']);
  const late = nodes.parse('id,a,b\n,1,2\nx,3,\n', { field1: 'id', field2: 'None', origin });
  assert.deepStrictEqual(late.fields, ['a', 'b']);
});

test('a node list column named _id, origin or seq cannot overwrite the node, and is kept renamed (#581)', () => {
  const text = 'name,_id,origin,seq,group\na,evil,elsewhere,TTTT,x\n';
  const none = nodes.parse(text, { field1: 'name', field2: 'None', origin });
  assert.deepStrictEqual(none.nodes, [{ _id: 'a', seq: '', origin, group: 'x', '_id (file)': 'evil', 'origin (file)': 'elsewhere', 'seq (file)': 'TTTT' }]);
  assert.deepStrictEqual(none.fields, ['_id (file)', 'origin (file)', 'seq (file)', 'group']);
  assert.deepStrictEqual(none.renamed, [['_id', '_id (file)'], ['origin', 'origin (file)'], ['seq', 'seq (file)']]);
  const other = nodes.parse('name,dna,seq\na,ACGT,TTTT\n', { field1: 'name', field2: 'dna', origin });
  assert.deepStrictEqual(other.nodes, [{ _id: 'a', seq: 'ACGT', origin, 'seq (file)': 'TTTT' }]);
  // The chosen ID and sequence columns are what they name, whatever they are called
  const own = nodes.parse('_id,seq,group\na,ACGT,x\n', { field1: '_id', field2: 'seq', origin });
  assert.deepStrictEqual(own.nodes, [{ _id: 'a', seq: 'ACGT', origin, group: 'x' }]);
  assert.deepStrictEqual(own.renamed, []);
});

test('a node list keeps every column named like a node\'s own field, renamed (#581)', () => {
  const text = fs.readFileSync(new URL('../e2e/fixtures/own-names-nodes.csv', import.meta.url), 'utf8');
  const r = nodes.parse(text, { field1: 'id', field2: 'None', origin });
  const own = ['_id', 'index', 'selected', 'cluster', 'visible', 'degree', 'origin', 'seq', '_seq', '_seqInt'];
  assert.deepStrictEqual(r.renamed, own.map(f => [f, f + ' (file)']));
  assert.deepStrictEqual(r.fields, [...own.map(f => f + ' (file)'), 'State']);
  const first = r.nodes[0];
  // The node's own fields are the app's, untouched by the file
  assert.deepStrictEqual([first._id, first.seq, first.origin], ['N1', '', origin]);
  for (const f of ['index', 'selected', 'cluster', 'visible', 'degree', '_seq', '_seqInt']) assert.ok(!(f in first), f);
  // and the file's values are all there
  assert.deepStrictEqual(r.nodes.map(n => n['cluster (file)']), ['ClusterAlpha', 'ClusterAlpha', 'ClusterBeta', 'ClusterBeta']);
  assert.deepStrictEqual(r.nodes.map(n => n['selected (file)']), ['no', 'no', 'no', 'no']);
  assert.deepStrictEqual([first['_id (file)'], first['degree (file)'], first['seq (file)'], first['_seqInt (file)'], first.State], ['x1', 'high', 'ACGT', 1, 'Georgia']);
  // A renamed column that the file has already is not overwritten either
  const twice = nodes.parse('id,cluster,cluster (file)\na,1,2\n', { field1: 'id', field2: 'None', origin });
  assert.deepStrictEqual(twice.nodes[0], { _id: 'a', seq: '', origin, 'cluster (file 2)': 1, 'cluster (file)': 2 });
  assert.match(renamedNote(r.renamed), /^10 columns were renamed, because MicrobeTrace uses their names for its own fields: _id is now _id \(file\), index is now index \(file\)/);
  assert.strictEqual(renamedNote([]), '');
});

test('a link list keeps every column named like a link\'s own field, renamed (#581)', () => {
  const text = fs.readFileSync(new URL('../e2e/fixtures/own-names-links.csv', import.meta.url), 'utf8');
  const r = links.parse(text, { field1: 'from', field2: 'to', field3: 'distance', metric: 'tn93', origin });
  const own = ['source', 'target', 'index', 'visible', 'cluster', 'origin', 'nn', 'unmeasured', 'tn93'];
  assert.deepStrictEqual(r.renamed, own.map(f => [f, f + ' (file)']));
  assert.deepStrictEqual(r.fields, ['from', 'to', 'distance', ...own.map(f => f + ' (file)')]);
  const [link] = r.links;
  assert.deepStrictEqual([link.source, link.target, link.tn93, link.visible, link.origin], ['N1', 'N2', 0.01, true, origin]);
  for (const f of ['index', 'cluster', 'nn', 'unmeasured']) assert.ok(!(f in link), f);
  assert.deepStrictEqual([link['source (file)'], link['target (file)'], link['visible (file)'], link['cluster (file)'], link['tn93 (file)']], ['lab A', 'lab B', 'no', 'C1', 0.5]);
  assert.deepStrictEqual(r.nodes.map(n => n._id), ['N1', 'N2', 'N3', 'N4']);
  // The source, target and metric's own columns are what they name; a directed column is the links' direction
  const plain = links.parse('source,target,tn93,directed\na,b,0.1,true\n', { field1: 'source', field2: 'target', field3: 'tn93', metric: 'tn93', origin });
  assert.deepStrictEqual(plain.renamed, []);
  assert.deepStrictEqual([plain.links[0].tn93, plain.links[0].directed], [0.1, true]);
  // With no distance column, a column named like the metric is no longer dropped
  const none = links.parse('s,t,tn93\na,b,0.1\n', { field1: 's', field2: 't', field3: 'None', metric: 'tn93', origin });
  assert.deepStrictEqual([none.links[0].tn93, none.links[0]['tn93 (file)']], [undefined, 0.1]);
});

test('the node and link skeletons\' fields are all kept from loaded columns, but a link\'s direction (#581)', () => {
  const nodeFields = ['index', '_id', 'selected', 'cluster', 'visible', 'degree', 'origin'];
  const linkFields = ['index', 'source', 'target', 'visible', 'cluster', 'origin', 'nn', 'directed'];
  const common = fs.readFileSync(new URL('../../src/common.js', import.meta.url), 'utf8');
  // (The skeleton is read from the source, which needs a page to run)
  const listed = name => JSON.parse('[' + new RegExp(name + ': \\[([^\\]]*)\\]').exec(common)[1] + ']');
  assert.deepStrictEqual(listed('nodeFields'), nodeFields);
  assert.deepStrictEqual(listed('linkFields'), linkFields);
  nodeFields.forEach(f => assert.ok(NODE_OWN.has(f), f));
  linkFields.filter(f => f !== 'directed').forEach(f => assert.ok(LINK_OWN.has(f), f));
});

test('a node list reads its delimiter, and a file cut off mid-row', () => {
  const tab = nodes.parse('id\tseq\na\tACGT\nb\tAC', { field1: 'id', field2: 'seq', origin, delimiter: '\t' });
  assert.deepStrictEqual(tab.nodes.map(n => [n._id, n.seq]), [['a', 'ACGT'], ['b', 'AC']]);
  const cut = nodes.parse('id,seq,date\na,ACGT,2020\nb', { field1: 'id', field2: 'seq', origin });
  assert.deepStrictEqual(cut.nodes.map(n => n._id), ['a', 'b']);
  assert.strictEqual(nodes.parse('', { field1: 'id', field2: 'None', origin }).total, 0);
});

test('a Newick tree gives its leaves as nodes and every pair as a link, each node before its links', () => {
  const r = newick.parse('((A:1,B:2):3,C:4);', { origin, metric: 'tn93' });
  assert.deepStrictEqual(r.labels.slice().sort(), ['A', 'B', 'C']);
  assert.strictEqual(r.nodes.length, 3);
  assert.strictEqual(r.linkCount, 3);
  assert.strictEqual(r.links, undefined, 'the links are not built up front');
  const links = r.nodes.flatMap((_, i) => [...r.linksOf(i)]);
  assert.strictEqual(links.length, 3);
  assert.ok(r.nodes.every(n => n.origin === origin));
  const distance = (a, b) => links.find(l => (l.source === a && l.target === b) || (l.source === b && l.target === a)).tn93;
  assert.strictEqual(distance('A', 'B'), 3);
  assert.strictEqual(distance('A', 'C'), 8);
  assert.strictEqual(distance('B', 'C'), 9);
  // The links of node i are those between it and the nodes before it
  r.nodes.forEach((node, i) => {
    const mine = [...r.linksOf(i)];
    assert.strictEqual(mine.length, i);
    mine.forEach(l => assert.strictEqual(l.source, node._id));
  });
  assert.ok(r.tree);
});

// How patristic reads Newick since 0.7 (#360)
test('Newick labels can be quoted, comments are skipped, and a broken tree is refused', () => {
  const labels = text => newick.parse(text, { origin, metric: 'tn93' }).labels;
  assert.deepStrictEqual(labels("('O''Brien, B':1,A[a comment]:2);"), ["O'Brien, B", 'A']);
  assert.throws(() => labels('((A:1,B:2);'), SyntaxError);
  assert.throws(() => labels("('A:1,B:2);"), SyntaxError);
});

test('a Newick tree with no branch lengths is refused, and odd lengths are warned of (#408)', () => {
  assert.throws(() => newick.parse('(A,B,(C,D));', { origin, metric: 'tn93' }), /no branch lengths/);
  assert.throws(() => newick.parse("('A:1',B);", { origin, metric: 'tn93' }), /no branch lengths/, 'a colon in a label is not a length');
  const some = newick.parse('(A:1,B,(C:2,D:3));', { origin, metric: 'tn93' });
  assert.strictEqual(some.warnings.length, 1);
  assert.match(some.warnings[0], /Only 3 of this tree's 5 branches/);
  const negative = newick.parse('(A:-1,B:2);', { origin, metric: 'tn93' });
  assert.match(negative.warnings.join(' '), /negative/);
  assert.deepStrictEqual(newick.parse('((A:1,B:2):3,C:4);', { origin, metric: 'tn93' }).warnings, []);
});

test('an empty or binary text is told from a readable one (#430)', () => {
  assert.strictEqual(textProblem(''), 'The file is empty.');
  assert.strictEqual(textProblem('  \n \n'), 'The file is empty.');
  assert.strictEqual(textProblem('\ufffdPNG\r\n\u001a\n\u0000\u0000'), 'This isn\u2019t a text file.');
  assert.strictEqual(textProblem('a,b\n1,2\n'), '');
  assert.strictEqual(textProblem(new ArrayBuffer(4)), '', 'a spreadsheet is left to its reader');
});

// Nothing in patristic recurses since 0.7, which overflowed on a tree this deep (#360)
test('a deep Newick tree is read', () => {
  const depth = 2000;
  const text = '('.repeat(depth) + 'A:1' + Array.from({ length: depth }, (_, i) => `,L${i}:1):1`).join('') + ';';
  assert.strictEqual(newick.parse(text, { origin, metric: 'tn93' }).labels.length, depth + 1);
});

// A workbook's bytes, as a file read for a spreadsheet gives them
const workbook = (rows, sheets = 1) => {
  const book = XLSX.utils.book_new();
  for (let i = 0; i < sheets; i++) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Sheet' + (i + 1));
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
  return bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer;
};

test('a distance matrix is detected here and read elsewhere; its sheets become CSV text', () => {
  assert.strictEqual(matrix.parse, undefined);
  assert.strictEqual(matrix.label, 'a distance matrix');
  assert.strictEqual(matrix.matchName('csv', 'matrix.csv'), false);
  const bytes = workbook([['', 'a', 'b'], ['a', 0, 1], ['b', 1, 0]]);
  assert.strictEqual(matrix.toText(bytes).trim().split(/\r?\n/)[1], 'a,0,1');
  assert.strictEqual(detectFormat(bytes, 'm.xlsx').kind, 'matrix');
  const three = workbook([['', 'a', 'b', 'c'], ['a', 0, 1, 2], ['b', 1, 0, 3], ['c', 2, 3, 0]]);
  assert.strictEqual(detectFormat(three, 'm.xlsx').kind, 'matrix');
  assert.strictEqual(detectFormat(workbook([['id', 'x'], ['a', 1]]), 'n.xls').kind, 'node');
});

test('link and node lists read the first sheet of a spreadsheet', () => {
  const bytes = workbook([['s', 't', 'd'], ['a', 'b', 1], ['b', 'c', 2]], 2);
  const l = links.parse(bytes, { field1: 's', field2: 't', field3: 'd', metric: 'd', origin, sheet: true });
  assert.deepStrictEqual(l.links.map(x => [x.source, x.target, x.d]), [['a', 'b', 1], ['b', 'c', 2]]);
  assert.strictEqual(l.nodes.length, 3);
  const n = nodes.parse(workbook([['id', 'seq', 'g'], ['a', 'AC', 'x'], ['', 'GT', 'y']]), { field1: 'id', field2: 'seq', origin, sheet: true });
  assert.deepStrictEqual(n.nodes, [{ _id: 'a', seq: 'AC', origin, g: 'x' }]);
  assert.strictEqual(n.blanks, 1);
});
