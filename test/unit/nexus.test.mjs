// Nexus files (#316, #315): src/formats/nexus.js. Detection, the blocks it reads (TAXA, DATA and
// CHARACTERS, DISTANCES, TREES), BEAST- and MrBayes-shaped trees, malformed and hostile files,
// and the round trip of the exports through the reader.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as nexus from '../../src/formats/nexus.js';
import { readParts } from '../../src/formats/composite.js';
import { detectFormat, guessByName, loadRank } from '../../src/formats/index.js';

const require = createRequire(import.meta.url);
globalThis.Papa = require('papaparse');
const patristic = require('patristic');
const fixture = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');

// The distances between a Newick tree's tips, as "a|b" -> distance with a before b
function distances(newick) {
  const { matrix, ids } = patristic.parseNewick(newick).toMatrix();
  const out = {};
  ids.forEach((a, i) => ids.forEach((b, j) => { if (a < b) out[a + '|' + b] = Math.round(matrix[i][j] * 1e9) / 1e9; }));
  return out;
}
// A matrix part's CSV as rows of cells
const csvRows = csv => globalThis.Papa.parse(csv.trim()).data;

test('a file is Nexus by its #NEXUS line, in any case and after blank lines, whatever its name', () => {
  assert.deepStrictEqual(detectFormat('#NEXUS\nbegin taxa;\nend;\n', 'x.txt'), { kind: 'nexus', delimiter: ',' });
  assert.strictEqual(detectFormat('﻿\n\n  #nexus\n', 'x.csv').kind, 'nexus');
  assert.strictEqual(detectFormat('#Nexus[comment]\n', 'x').kind, 'nexus');
  // MEGA also starts with "#"
  assert.strictEqual(detectFormat('#mega\n#a\nACGT\n', 'x.txt').kind, 'mega');
  assert.notStrictEqual(detectFormat('#nexusish,x\n1,2\n', 'x.csv').kind, 'nexus');
  for (const ext of ['nex', 'nexus', 'nxs']) assert.strictEqual(guessByName('f.' + ext), 'nexus');
  // It loads with the trees, the first kind it carries
  assert.strictEqual(loadRank('nexus'), loadRank('newick'));
});

test('a BEAST-shaped file: the TRANSLATE table, quoted names, tip values as fields, and only the first tree', () => {
  const parts = nexus.parse(fixture('beast.trees.nex'));
  assert.strictEqual(parts.tree, "((A_2019:0.01,B_2020:0.02):0.03,('C [ward 3]':0.04,'D''s case':0.05):0.06);");
  assert.deepStrictEqual(distances(parts.tree), {
    'A_2019|B_2020': 0.03, 'A_2019|C [ward 3]': 0.14, 'A_2019|D\'s case': 0.15,
    'B_2020|C [ward 3]': 0.15, 'B_2020|D\'s case': 0.16, 'C [ward 3]|D\'s case': 0.09
  });
  const checked = readParts(parts);
  assert.deepStrictEqual(checked.kinds, ['newick', 'node']);
  assert.deepStrictEqual(checked.nodes.rows[0], { height: 0, rate: 1.2, 'height_95%_HPD': '0; 0.1', _id: 'A_2019' });
  assert.deepStrictEqual(checked.nodes.rows[3], { height: 0, location: 'north', _id: 'D\'s case' });
  assert.deepStrictEqual(parts.warnings, ['It holds 3 trees; only the first, "STATE_0", was read.']);
});

test('a MrBayes consensus tree: [&U], annotations after the lengths, and its MRBAYES block skipped', () => {
  const parts = nexus.parse(fixture('mrbayes.con.tre'));
  assert.deepStrictEqual(distances(parts.tree), {
    'Alpha|Beta': 0.3, 'Alpha|Delta': 0.55, 'Alpha|Gamma': 0.45, 'Beta|Delta': 0.65, 'Beta|Gamma': 0.55, 'Delta|Gamma': 0.7
  });
  assert.deepStrictEqual(parts.nodes.find(n => n._id === 'Alpha')['length_95%HPD'], [0.05, 0.15]);
  assert.deepStrictEqual(parts.warnings, ['Skipped the block it holds that MicrobeTrace does not read: MRBAYES.']);
});

test('a PAUP*-shaped file: an interleaved alignment with MATCHCHAR, sets of bases and its distances', () => {
  const parts = nexus.parse(fixture('paup.nex'));
  assert.deepStrictEqual(parts.sequences, [
    { id: 'P1', seq: 'ACGTACGTACGT' },
    { id: 'P 2', seq: 'ACTTACGTACGT' },
    { id: 'P\'3', seq: 'A-GTRYATACGT' },
    { id: 'P4_x', seq: 'ACGNACGTAC??' }
  ]);
  assert.deepStrictEqual(csvRows(parts.matrix), [
    ['', 'P1', 'P 2', 'P\'3', 'P4_x'],
    ['P1', '0', '0.1', '0.2', '0.3'],
    ['P 2', '0.1', '0', '0.4', ''],
    ['P\'3', '0.2', '0.4', '0', '0.6'],
    ['P4_x', '0.3', '', '0.6', '0']
  ]);
  assert.deepStrictEqual(readParts(parts).kinds, ['matrix', 'fasta']);
  assert.deepStrictEqual(parts.warnings, ['Skipped the block it holds that MicrobeTrace does not read: ASSUMPTIONS.']);
});

test('a sequential alignment may wrap over lines, and CHARACTERS reads as DATA does', () => {
  const parts = nexus.parse(`#NEXUS
    BEGIN CHARACTERS; DIMENSIONS NTAX=2 NCHAR=8; FORMAT DATATYPE=Protein;
    MATRIX a MKLV
      MKLV
    b MKLVMKL? ; END;`);
  assert.deepStrictEqual(parts.sequences, [{ id: 'a', seq: 'MKLVMKLV' }, { id: 'b', seq: 'MKLVMKLX' }]);
});

test('morphological characters are not sequences, and are skipped', () => {
  const parts = nexus.parse('#NEXUS\nbegin data; dimensions ntax=2 nchar=2; format datatype=standard; matrix a 01 b 10; end;\nbegin taxa; taxlabels a b; end;');
  assert.deepStrictEqual(parts.nodes, [{ _id: 'a' }, { _id: 'b' }]);
  assert.match(parts.warnings.join(' '), /DATA \(its characters are STANDARD/);
});

test('distances as an upper triangle, with no diagonal, or in full, named by the TAXA block', () => {
  const square = [['', 'a', 'b', 'c'], ['a', '0', '1', '2'], ['b', '1', '0', '3'], ['c', '2', '3', '0']];
  const taxa = 'begin taxa; dimensions ntax=3; taxlabels a b c; end;';
  assert.deepStrictEqual(csvRows(nexus.parse(`#NEXUS ${taxa} begin distances; format triangle=upper nodiagonal; matrix a 1 2 b 3 c; end;`).matrix), square);
  assert.deepStrictEqual(csvRows(nexus.parse(`#NEXUS ${taxa} begin distances; format triangle=both nolabels; matrix 0 1 2 1 0 3 2 3 0; end;`).matrix), square);
  assert.deepStrictEqual(csvRows(nexus.parse('#NEXUS begin distances; dimensions ntax=3; format triangle=lower nodiagonal; matrix a b 1 c 2 3; end;').matrix), square);
});

test('only a TAXA block: its names are nodes', () => {
  const parts = nexus.parse(fixture('taxa-only.nex'));
  assert.deepStrictEqual(parts.nodes, [{ _id: 'one' }, { _id: 'two' }, { _id: 'three four' }]);
  assert.deepStrictEqual(readParts(parts).kinds, ['node']);
});

test('a tree with no branch lengths is left out, with a warning, when the file has sequences; alone it fails', () => {
  const parts = nexus.parse(fixture('cladogram.nex'));
  assert.strictEqual(parts.tree, undefined);
  assert.strictEqual(parts.sequences.length, 3);
  assert.match(parts.warnings[0], /has no branch lengths/);
  assert.throws(() => nexus.parse('#NEXUS\nbegin trees; tree t = ((a,b),c); end;'), /no branch lengths/);
});

test('names that do not match the TAXA block are said', () => {
  const parts = nexus.parse('#NEXUS\nbegin taxa; taxlabels a b; end;\nbegin trees; tree t = (a:1,z:2); end;');
  assert.match(parts.warnings.join(' '), /1 name in its tree is not in its TAXA block, such as "z"/);
});

test('without a TRANSLATE table, numbers in a tree name the TAXA block\'s taxa', () => {
  const parts = nexus.parse('#NEXUS\nbegin taxa; taxlabels x y; end;\nbegin trees; tree t = (1:1,2:2); end;');
  assert.strictEqual(parts.tree, '(x:1,y:2);');
});

test('nested comments, brackets and semicolons in quoted names, and case do not confuse it', () => {
  const parts = nexus.parse(`#nexus [a [nested] comment; with a ';' in it]
    BeGiN TrEeS; [ another ]
      TrAnSlAtE 1 'a;[b]', 2 'it''s';
      TREE * 'my tree' = [&R] [&lnP=-1] ( 1 : 1.5 , 2:2.5e-1 [&rate=2] ) ;
    eNd;`);
  assert.strictEqual(parts.tree, "('a;[b]':1.5,'it''s':2.5e-1);");
  assert.deepStrictEqual(parts.nodes.map(n => ({ ...n })), [{ rate: 2, _id: "it's" }]);
});

test('malformed files fail with a plain reason', () => {
  const fails = {
    'not Nexus': ['begin taxa; end;', /does not start with #NEXUS/],
    'open comment': ['#NEXUS [never closed\nbegin taxa; taxlabels a; end;', /comment/],
    'open quote': ["#NEXUS\nbegin taxa; taxlabels 'a b; end;", /quoted name/],
    unbalanced: ['#NEXUS\nbegin trees; tree t = ((a:1,b:1); end;', /parentheses/],
    'bad length': ['#NEXUS\nbegin trees; tree t = (a:x,b:1); end;', /not a number/],
    'unended tree': ['#NEXUS\nbegin trees; tree t = (a:1,b:1)', /not ended/],
    'no count': ['#NEXUS\nbegin distances; matrix a 0 b 1 0; end;', /how many taxa/],
    'short matrix': ['#NEXUS\nbegin distances; dimensions ntax=3; matrix a 0 b 1 0; end;', /DISTANCES/],
    'word for a distance': ['#NEXUS\nbegin distances; dimensions ntax=2; matrix a 0 b x 0; end;', /"x", which is not a number/],
    nothing: ['#NEXUS\nbegin sets; end;', /no TREES, DATA/]
  };
  for (const [what, [text, reason]] of Object.entries(fails)) assert.throws(() => nexus.parse(text), reason, what);
});

test('hostile names and annotation keys stay plain values', () => {
  const parts = nexus.parse(`#NEXUS
    begin trees; translate 1 '<img src=x onerror=alert(1)>', 2 __proto__;
    tree t = (1[&__proto__=1,constructor=2,!color=#ff0000]:1,2:1); end;`);
  const checked = readParts(parts);
  assert.deepStrictEqual(checked.nodes.rows, [{ constructor: 2, _id: '<img src=x onerror=alert(1)>' }]);
  assert.strictEqual(Object.getPrototypeOf(checked.nodes.rows[0]), Object.prototype);
  assert.deepStrictEqual(Object.keys(distances(parts.tree)), ['<img src=x onerror=alert(1)>|__proto__']);
});

test('a deep tree and a posterior of many trees are read in bounded time', () => {
  const depth = 50000;
  const deep = '#NEXUS\nbegin trees; tree t = ' + '('.repeat(depth) + 'a:1' + ',b:1)'.repeat(depth) + ';\nend;';
  const parts = nexus.parse(deep);
  assert.strictEqual(parts.tree.length > depth * 4, true);
  const many = ['#NEXUS', 'begin trees;', 'translate 1 a, 2 b, 3 c;']
    .concat(Array.from({ length: 20000 }, (_, i) => `tree STATE_${i} [&lnP=-${i}] = [&R] ((1[&rate=1]:0.${i % 9 + 1},2:0.5):0.5,3:1);`), ['end;']).join('\n');
  const start = performance.now();
  const posterior = nexus.parse(many);
  assert.ok(performance.now() - start < 2000);
  assert.strictEqual(posterior.tree, '((a:0.1,b:0.5):0.5,c:1);');
  assert.match(posterior.warnings[0], /20,000 trees; only the first, "STATE_0"/);
});

test('annotation fields: BEAST ranges, NHX and quoted values', () => {
  assert.deepStrictEqual({ ...nexus.annotationFields('&height=1.5,height_95%_HPD={1.0,2.0},state="a,b"') }, { height: 1.5, 'height_95%_HPD': [1, 2], state: 'a,b' });
  assert.deepStrictEqual({ ...nexus.annotationFields('&&NHX:S=human:E=1.1') }, { S: 'human', E: 1.1 });
});

// ---- writing (#315) ----

test('labels are quoted when Nexus needs it, with quotes doubled', () => {
  assert.strictEqual(nexus.quoteLabel('A1'), 'A1');
  for (const [label, quoted] of [['a b', "'a b'"], ["it's", "'it''s'"], ['x[1]', "'x[1]'"], ['a_b', "'a_b'"], ['a-b', "'a-b'"], ['a;b', "'a;b'"], ['', "''"]]) {
    assert.strictEqual(nexus.quoteLabel(label), quoted);
  }
});

test('names stay unique and in order; line breaks become spaces', () => {
  const { names, changed } = nexus.taxonNames(['a', 'a', 'b\nc', 'a_2']);
  assert.deepStrictEqual(names, ['a', 'a_2', 'b c', 'a_2_2']);
  assert.strictEqual(changed.length, 3);
  assert.match(nexus.describeChanges(changed), /^3 names were changed/);
  assert.strictEqual(nexus.describeChanges([]), '');
});

const awkward = ['Plain', 'with space', "it's", 'x[1];(y)', 'a_b', '<b>bold</b>'];

test('an exported tree reads back as the same tree', () => {
  const newick = '((' + awkward.map((id, i) => `'${id.replace(/'/g, "''")}':0.${i + 1}`).slice(0, 3).join(',') + '):0.2,(' +
    awkward.slice(3).map((id, i) => `'${id.replace(/'/g, "''")}':1.${i}`).join(',') + '):0.4)root;';
  const out = nexus.writeTree(newick);
  assert.match(out.text, /^#NEXUS\n/);
  assert.match(out.text, /TRANSLATE\n {4}1 Plain,\n {4}2 'with space',/);
  assert.match(out.text, /TREE tree1 = \[&R\] \(\(1:0\.1,2:0\.2,3:0\.3\):0\.2,\(4:1\.0,5:1\.1,6:1\.2\):0\.4\)root;/);
  assert.deepStrictEqual(out.changed, []);
  const back = nexus.parse(out.text);
  assert.deepStrictEqual(back.warnings, []);
  assert.deepStrictEqual(distances(back.tree), distances(newick));
});

test('an exported alignment reads back as the same sequences, short ones padded', () => {
  const records = awkward.map((id, i) => ({ id, seq: 'ACGTRYN-?'.slice(0, i === 2 ? 7 : 9) }));
  const out = nexus.writeAlignment(records);
  assert.strictEqual(out.padded, 1);
  assert.match(out.text, /DIMENSIONS NTAX=6 NCHAR=9;\n {2}FORMAT DATATYPE=DNA MISSING=\? GAP=-;/);
  const back = nexus.parse(out.text);
  assert.deepStrictEqual(back.sequences.map(s => s.id), awkward);
  assert.strictEqual(back.sequences[0].seq, 'ACGTRYN-N');
  assert.strictEqual(back.sequences[2].seq, 'ACGTRYN--');
  assert.deepStrictEqual(back.warnings, []);
  assert.match(nexus.writeAlignment([{ id: 'p', seq: 'MKLVEF' }]).text, /DATATYPE=PROTEIN/);
  assert.strictEqual(nexus.writeAlignment([{ id: 'p', seq: 'AC;G' }]).replaced, 1);
});

test('exported distances read back as the same matrix; NaN and Infinity are written as missing', () => {
  const n = 3;
  const matrix = new Float64Array([0, 0.5, NaN, 0.5, 0, Infinity, NaN, Infinity, 0]);
  const out = nexus.writeDistances(['a b', "c'd", 'e'], matrix);
  assert.strictEqual(out.special, 2);
  const back = nexus.parse(out.text);
  assert.deepStrictEqual(csvRows(back.matrix), [['', 'a b', "c'd", 'e'], ['a b', '0', '0.5', ''], ["c'd", '0.5', '0', ''], ['e', '', '', '0']]);
  assert.strictEqual(matrix.length, n * n);
});
