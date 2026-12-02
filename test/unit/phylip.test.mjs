// Unit tests for PHYLIP alignments and distance matrices (#304, #313): src/formats/phylip.js.
// Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { read, sniff, asFasta, asMatrixCsv } from '../../src/formats/phylip.js';
import { safeNames, writeMatrix, writeAlignment } from '../../src/formats/phylip-write.js';
import { detectFormat } from '../../src/formats/index.js';

const require = createRequire(import.meta.url);
globalThis.Papa = require('papaparse');
const { parseFasta } = require('../../workers/parse-fasta.js');
const { parseCsvMatrix } = require('../../workers/parse-csv-matrix.js');

const fixture = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');
const kind = text => detectFormat(text, 'x.phy').kind;

// The pairs a matrix text gives, as { 'A|B': distance }, read as the Files view reads it
const pairs = text => {
  const { data } = parseCsvMatrix(asMatrixCsv(text));
  return Object.fromEntries(data.links.map(l => [[l.source, l.target].sort().join('|'), l.distance]));
};
const SQUARE = { 'A|B': 0.1, 'A|C': 0.3, 'A|D': 0.4, 'B|C': 0.2, 'B|D': 0.5, 'C|D': 0.6 };

test('a strict-name alignment, with the sequence in blocks of ten', () => {
  const found = read(fixture('aln-strict.phy'));
  assert.strictEqual(found.kind, 'alignment');
  assert.deepStrictEqual(found.records.map(r => r.id), ['Alpha', 'Beta', 'Gamma', 'Delta']);
  assert.strictEqual(found.records[0].seq, 'ACGTACGTACGT');
});

test('an interleaved alignment is joined up', () => {
  const found = read(fixture('aln-interleaved.phy'));
  assert.deepStrictEqual(found.records.map(r => r.seq), ['ACGTACGTACGTACGTACGT', 'ACGTACCTACGTACGTAAGT', 'ACGAACGTACGTACGTACGA']);
});

test('a sequential alignment may wrap its lines, and strict names may hold spaces or touch the sequence', () => {
  const wrapped = read('2 8\nA  ACGT\nACGT\nB  TTTT\nGGGG\n');
  assert.deepStrictEqual(wrapped.records, [{ id: 'A', seq: 'ACGTACGT' }, { id: 'B', seq: 'TTTTGGGG' }]);
  const spaced = read('2 4\nHomo sapieACGT\nPan paniscACGA\n');
  assert.deepStrictEqual(spaced.records.map(r => r.id), ['Homo sapie', 'Pan panisc']); // 10 characters
  const spaces = read('2 4\nHomo sap  ACGT\nPan pan    ACGA\n');
  assert.deepStrictEqual(spaces.records.map(r => [r.id, r.seq]), [['Homo sap', 'ACGT'], ['Pan pan', 'ACGA']]);
});

test('an alignment becomes FASTA text, which the FASTA reader reads', () => {
  const fasta = parseFasta(asFasta(fixture('aln-strict.phy')));
  assert.deepStrictEqual(fasta.map(r => r.id), ['Alpha', 'Beta', 'Gamma', 'Delta']);
  assert.strictEqual(fasta[1].seq, 'ACGTACGAACGT');
  assert.strictEqual(asFasta('>a\nACGT\n'), '>a\nACGT\n');
});

test('an alignment whose counts are wrong is said to be', () => {
  assert.throws(() => asFasta('2 9\nA ACGT\nB ACGT\n'), /header says 2 sequences of 9 sites/);
  // (It is still recognised as one, so it is read as PHYLIP and refused, not read as a link list)
  assert.strictEqual(sniff('2 9\nA ACGT\nB ACGT\n'), 'alignment');
});

test('square and lower-triangular matrices, relaxed and strict, give the same pairs', () => {
  assert.deepStrictEqual(pairs(fixture('dist-square.phy')), SQUARE);
  assert.deepStrictEqual(pairs(fixture('dist-lower.phy')), SQUARE);
  assert.deepStrictEqual(pairs('4\nA 0 0.1 0.3 0.4\nB 0.1 0 0.2 0.5\nC 0.3 0.2 0 0.6\nD 0.4 0.5 0.6 0\n'), SQUARE);
  // lower triangle with its diagonal
  assert.deepStrictEqual(pairs('4\nA 0\nB 0.1 0\nC 0.3 0.2 0\nD 0.4 0.5 0.6 0\n'), SQUARE);
  // strict names with spaces
  const strict = pairs('3\nHomo sap  0 1 2\nPan pan    1 0 3\nGorilla    2 3 0\n');
  assert.deepStrictEqual(strict, { 'Homo sap|Pan pan': 1, 'Gorilla|Homo sap': 2, 'Gorilla|Pan pan': 3 });
});

test('a distance of nan is no distance, and inf is a saturated one', () => {
  assert.deepStrictEqual(pairs('3\nA 0 nan inf\nB nan 0 2\nC inf 2 0\n'), { 'A|C': Infinity, 'B|C': 2 });
});

test('a matrix with the wrong number of rows or cells is said to be', () => {
  assert.throws(() => asMatrixCsv('3\nA 0 1 2\nB 1 0 3\n'), /header says 3 taxa but it has 2 rows/);
  assert.throws(() => asMatrixCsv('3\nA 0 1 2\nB 1 0\nC 2 3 0\n'), /not a square or lower-triangular/);
});

test('tables are not taken for PHYLIP', () => {
  assert.strictEqual(sniff('id,age\na,1\nb,2\n'), null);
  assert.strictEqual(sniff('source,target,distance\na,b,1\n'), null);
  assert.strictEqual(sniff('3\n1,2,3\n4,5,6\n'), null);
  assert.strictEqual(sniff('5 3\nA 1 2\nB 3 4\n'), null); // a table of numbers, not sequences
  assert.strictEqual(sniff('2\n3\n4\n'), null);
  assert.strictEqual(sniff(',a,b\na,0,1\nb,1,0\n'), null);
  assert.strictEqual(kind(',a,b,c\na,0,1,2\nb,1,0,3\nc,2,3,0\n'), 'matrix');
  assert.strictEqual(kind('a,b\n1,2\n'), undefined);
});

test('the Files view detects both forms from their contents', () => {
  assert.strictEqual(kind(fixture('aln-strict.phy')), 'fasta');
  assert.strictEqual(kind(fixture('aln-interleaved.phy')), 'fasta');
  assert.strictEqual(kind(fixture('dist-square.phy')), 'matrix');
  assert.strictEqual(kind(fixture('dist-lower.phy')), 'matrix');
});

test('hostile files are read in bounded time and never throw', () => {
  const big = '100000\n' + 'x'.repeat(50000) + '\n';
  assert.strictEqual(sniff(big), null);
  assert.throws(() => asFasta('2 99999999999999999999\nA AC\nB AC\n'));
  assert.strictEqual(sniff('__proto__\n__proto__ 1\n'), null);
  const proto = pairs('2\n__proto__ 0 1\nconstructor 1 0\n');
  assert.strictEqual(Object.keys(proto).length, 1);
});

test('names safe for PHYLIP readers: replaced, cut for strict, and made unique', () => {
  assert.deepStrictEqual(safeNames(['a b', 'c(d)', 'ok']).names, ['a_b', 'c_d_', 'ok']);
  const strict = safeNames(['Sample_long_name_1', 'Sample_long_name_2', 'Sample_long_name_3'], { strict: true });
  assert.deepStrictEqual(strict.names, ['Sample_lon', 'Sample_lo2', 'Sample_lo3']);
  assert.strictEqual(strict.changed.length, 3);
  assert.deepStrictEqual(safeNames(['a b', 'a_b']).names, ['a_b', 'a_b_2']);
  assert.deepStrictEqual(safeNames(['A', 'B'], { strict: true }).changed, []);
});

test('a matrix is written as hand-checked text, square or lower, and reads back the same', () => {
  const labels = ['A', 'B', 'C'];
  const m = Float64Array.from([0, 0.5, 2, 0.5, 0, 1.25, 2, 1.25, 0]);
  assert.strictEqual(writeMatrix(labels, m).text, '3\nA 0 0.5 2\nB 0.5 0 1.25\nC 2 1.25 0\n');
  assert.strictEqual(writeMatrix(labels, m, { layout: 'lower' }).text, '3\nA\nB 0.5\nC 2 1.25\n');
  assert.strictEqual(writeMatrix(labels, m, { strict: true }).text, '3\nA          0 0.5 2\nB          0.5 0 1.25\nC          2 1.25 0\n');
  for (const options of [{}, { layout: 'lower' }, { strict: true }, { layout: 'lower', strict: true }]) {
    assert.deepStrictEqual(pairs(writeMatrix(labels, m, options).text), { 'A|B': 0.5, 'A|C': 2, 'B|C': 1.25 });
  }
});

test('a matrix keeps its names with spaces and long names through a strict export', () => {
  const labels = ['Homo sapiens', 'Pan paniscus', 'Pan troglodytes'];
  const m = Float64Array.from([0, 1, 2, 1, 0, 3, 2, 3, 0]);
  const out = writeMatrix(labels, m, { strict: true });
  assert.deepStrictEqual(out.changed.map(c => c.to), ['Homo_sapie', 'Pan_panisc', 'Pan_troglo']);
  assert.deepStrictEqual(pairs(out.text), { 'Homo_sapie|Pan_panisc': 1, 'Homo_sapie|Pan_troglo': 2, 'Pan_panisc|Pan_troglo': 3 });
});

test('nan and inf distances are written as such, counted, and read back (nan as no distance)', () => {
  const m = Float64Array.from([0, NaN, Infinity, NaN, 0, 2, Infinity, 2, 0]);
  const out = writeMatrix(['A', 'B', 'C'], m);
  assert.strictEqual(out.text, '3\nA 0 nan inf\nB nan 0 2\nC inf 2 0\n');
  assert.strictEqual(out.special, 4);
  assert.deepStrictEqual(pairs(out.text), { 'A|C': Infinity, 'B|C': 2 });
});

test('an alignment makes the round trip, relaxed and strict, padding short sequences', () => {
  const records = [{ id: 'one', seq: 'ACGT-A' }, { id: 'two words', seq: 'ACGTTA' }, { id: 'three', seq: 'AC' }];
  const out = writeAlignment(records);
  assert.strictEqual(out.padded, 1);
  assert.strictEqual(out.text, '3 6\none ACGT-A\ntwo_words ACGTTA\nthree AC----\n');
  assert.deepStrictEqual(read(out.text).records, [{ id: 'one', seq: 'ACGT-A' }, { id: 'two_words', seq: 'ACGTTA' }, { id: 'three', seq: 'AC----' }]);
  const strict = writeAlignment(records, { strict: true });
  assert.deepStrictEqual(read(strict.text).records.map(r => r.seq), ['ACGT-A', 'ACGTTA', 'AC----']);
  assert.deepStrictEqual(read(strict.text).records.map(r => r.id), ['one', 'two_words', 'three']);
});
