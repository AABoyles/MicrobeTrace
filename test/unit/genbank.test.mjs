// GenBank and EMBL flat files (#308): detection, records, source qualifiers, normalised values,
// records that lack qualifiers, and hostile or malformed input.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as genbank from '../../src/formats/genbank.js';
import { detectFormat, guessByName, isComposite } from '../../src/formats/index.js';
import { readParts } from '../../src/formats/composite.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
const fixture = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');

test('GenBank and EMBL are detected by their first line or their extension', () => {
  assert.strictEqual(detectFormat(fixture('ncbi.gb'), 'x.txt').kind, 'genbank');
  assert.strictEqual(detectFormat(fixture('ena.embl'), 'x.txt').kind, 'genbank');
  assert.strictEqual(detectFormat('﻿\nLOCUS       X  10 bp\n', 'x.dat').kind, 'genbank');
  for (const ext of ['gb', 'gbk', 'gbff', 'embl']) assert.strictEqual(guessByName('f.' + ext), 'genbank');
  assert.ok(isComposite('genbank'));
  // A table that starts with ID is not EMBL
  assert.notStrictEqual(detectFormat('ID,age\n1,2\n', 'x.csv').kind, 'genbank');
  assert.notStrictEqual(detectFormat('ID   x\n', 'x.csv').kind, 'genbank');
});

test('a GenBank file gives a node and a sequence for each record', () => {
  const { nodes, sequences, warnings } = genbank.parse(fixture('ncbi.gb'));
  assert.deepStrictEqual(warnings, []);
  assert.deepStrictEqual(nodes.map(n => n._id), ['MN100001.1', 'MN100002.2', 'MN100003.1']);
  assert.deepStrictEqual(sequences.map(s => s.id), ['MN100001.1', 'MN100002.2', 'MN100003.1']);
  assert.strictEqual(sequences[0].seq, 'ACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT');
  assert.strictEqual(sequences[0].seq.length, 60);
  assert.deepStrictEqual(nodes[0], {
    _id: 'MN100001.1', accession: 'MN100001',
    definition: 'Norovirus GII isolate Hu/US/2019/GII.4/Atlanta1 VP1 gene, partial cds',
    organism: 'Norovirus GII', mol_type: 'genomic RNA', isolate: 'Hu/US/2019/GII.4/Atlanta1',
    host: 'Homo sapiens', country: 'USA', region: 'Georgia, Atlanta', collection_date: '13-Mar-2019',
    lat_lon: '33.75 N 84.39 W', latitude: 33.75, longitude: -84.39, note: 'a long note that wraps over two lines'
  });
  // Only the source feature is read: no gene or translation
  assert.ok(!('gene' in nodes[0]) && !('translation' in nodes[0]));
});

test('records that lack qualifiers have only the fields they hold', () => {
  const { nodes } = genbank.parse(fixture('ncbi.gb'));
  assert.deepStrictEqual(nodes[1].strain, 'Sydney2');
  assert.strictEqual(nodes[1].latitude, -33.87);
  assert.strictEqual(nodes[1].longitude, 151.21);
  assert.strictEqual(nodes[1].region, undefined);
  assert.deepStrictEqual(Object.keys(nodes[2]), ['_id', 'accession', 'definition', 'organism', 'collection_date']);
  assert.strictEqual(nodes[2].collection_date, '2017');
});

test('an EMBL file gives the same, with SV as the version', () => {
  const { nodes, sequences } = genbank.parse(fixture('ena.embl'));
  assert.deepStrictEqual(nodes.map(n => n._id), ['LC100001.1', 'LC100002.2']);
  assert.strictEqual(nodes[0].definition, 'Hepatitis B virus DNA, complete genome, strain: HBV-JP1, isolate: Tokyo7');
  assert.strictEqual(nodes[0].country, 'Japan');
  assert.strictEqual(nodes[0].region, 'Tokyo');
  assert.strictEqual(nodes[0].serotype, 'adw2');
  assert.strictEqual(nodes[0].collection_date, '2012-05-04');
  assert.strictEqual(nodes[0].organism, 'Hepatitis B virus');
  assert.strictEqual(sequences[1].seq.length, 60);
  assert.ok(sequences[1].seq.endsWith('GC'));
  assert.deepStrictEqual(Object.keys(nodes[1]), ['_id', 'accession', 'definition', 'organism']);
});

test('the parts pass the composite checks', () => {
  const parts = readParts(genbank.parse(fixture('ncbi.gb')));
  assert.deepStrictEqual(parts.kinds, ['node', 'fasta']);
  assert.strictEqual(parts.nodes.rows.length, 3);
});

test('without a version the accession is the ID, and without that the LOCUS name', () => {
  const gb = 'LOCUS       ABC1  4 bp\nACCESSION   ABC1\nORIGIN\n        1 acgt\n//\nLOCUS       NOACC  4 bp\nORIGIN\n        1 aaaa\n//\n';
  assert.deepStrictEqual(genbank.parse(gb).nodes.map(n => n._id), ['ABC1', 'NOACC']);
});

test('a second source feature is ignored and said', () => {
  const gb = 'LOCUS       A1  4 bp\nVERSION     A1.1\nFEATURES             Location/Qualifiers\n     source          1..2\n                     /host="first"\n     source          3..4\n                     /host="second"\nORIGIN\n        1 acgt\n//\n';
  const { nodes, warnings } = genbank.parse(gb);
  assert.strictEqual(nodes[0].host, 'first');
  assert.match(warnings[0], /more than one source feature/);
});

test('a record with no sequence is a node with a warning', () => {
  const { nodes, sequences, warnings } = genbank.parse('LOCUS       A1  0 bp\nVERSION     A1.1\n//\n');
  assert.strictEqual(nodes.length, 1);
  assert.strictEqual(sequences.length, 0);
  assert.match(warnings[0], /no sequence/);
});

test('hostile qualifiers are data: __proto__, markup, a field named seq, and endless fields', () => {
  let gb = 'LOCUS       <img src=x onerror=alert(1)>  4 bp\nFEATURES             Location/Qualifiers\n     source          1..4\n';
  gb += '                     /__proto__="polluted"\n                     /seq="not the sequence"\n                     /_id="spoof"\n                     /host="<script>alert(1)</script>"\n';
  for (let i = 0; i < 200; i++) gb += `                     /q${i}="v"\n`;
  gb += 'ORIGIN\n        1 acgt\n//\n';
  const { nodes, sequences } = genbank.parse(gb);
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(Object.getPrototypeOf(nodes[0]), Object.prototype);
  assert.ok(!Object.hasOwn(nodes[0], '__proto__'));
  assert.strictEqual(nodes[0]._id, '<img');
  assert.strictEqual(nodes[0].source_seq, 'not the sequence');
  assert.strictEqual(nodes[0].source__id, 'spoof');
  assert.strictEqual(nodes[0].host, '<script>alert(1)</script>');
  assert.ok(Object.keys(nodes[0]).length <= 62);
  assert.strictEqual(sequences[0].seq, 'ACGT');
});

test('a malformed or empty file says what is wrong', () => {
  assert.throws(() => genbank.parse('hello\nworld\n'), /no GenBank/);
  assert.throws(() => genbank.parse(''), /no GenBank/);
  // A record cut off before its end is still read; a huge value is cut short
  const { nodes } = genbank.parse('LOCUS       A1  4 bp\nFEATURES             Location/Qualifiers\n     source          1..4\n                     /note="' + 'x'.repeat(100000) + '\n');
  assert.ok(nodes[0].note.length <= 2000);
});
